import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { CheckCircle2, Clock, Package, XCircle } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { transitionOrderStatus } from '../lib/orderService';
import type { Order, OrderStatus, UserProfile } from '../types/foodplate';

const WORKFLOW_STEPS: { key: OrderStatus; label: string }[] = [
  { key: 'PLACED', label: 'Order Placed' },
  { key: 'ACCEPTED', label: 'Accepted by Kitchen' },
  { key: 'PREPARING', label: 'Preparing Food' },
  { key: 'READY_FOR_PICKUP', label: 'Ready for Pickup' },
  { key: 'PICKED_UP', label: 'Picked Up' },
  { key: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
  { key: 'DELIVERED', label: 'Delivered' },
];

interface OrderTrackingViewProps {
  user: UserProfile | null;
  onRequireAuth: () => void;
  onToast: (msg: string) => void;
}

export function OrderTrackingView({ user, onRequireAuth, onToast }: OrderTrackingViewProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setOrders([]);
      setLoading(false);
      return;
    }
    const q = query(collection(db, 'orders'), where('customerId', '==', user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        list.sort((a, b) => {
          const tA = a.statusHistory?.[0]?.timestamp || '';
          const tB = b.statusHistory?.[0]?.timestamp || '';
          return tB.localeCompare(tA);
        });
        setOrders(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'orders');
      }
    );
    return () => unsub();
  }, [user]);

  async function handleCancelOrder(order: Order) {
    setCancellingId(order.id);
    try {
      await transitionOrderStatus({
        order,
        nextStatus: 'CANCELLED',
        actorRole: 'CUSTOMER',
        note: 'Cancelled by customer prior to kitchen preparation',
      });
      onToast(`Order #${order.orderNumber} cancelled.`);
    } finally {
      setCancellingId(null);
    }
  }

  if (!user) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center space-y-4">
        <Package className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="font-display text-2xl font-bold text-white">Sign in to track your orders</h2>
        <p className="text-sm text-zinc-400">View real-time kitchen preparation, delivery partner updates, and past receipts.</p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-xl"
        >
          Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">Your Orders & Live Tracking</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Real-time Firestore updates reflect kitchen acceptance, preparation, pickup, and doorstep delivery.
        </p>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((k) => (
            <div key={k} className="h-44 bg-[#141418] border border-zinc-800 rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-[#141418] border border-zinc-800 rounded-2xl p-12 text-center space-y-2">
          <Package className="w-8 h-8 text-zinc-500 mx-auto" />
          <h3 className="font-display text-lg font-semibold text-white">No orders placed yet</h3>
          <p className="text-sm text-zinc-400">Your active orders and order history will appear here automatically.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {orders.map((order) => {
            const isTerminalNegative = order.status === 'REJECTED' || order.status === 'CANCELLED';
            const currentIdx = WORKFLOW_STEPS.findIndex((s) => s.key === order.status);

            return (
              <div key={order.id} className="bg-[#141418] border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-800">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono">
                      <span className="text-red-400 font-semibold">#{order.orderNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>{order.paymentMethod.replace(/_/g, ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{order.paymentStatus}</span>
                    </div>
                    <h2 className="font-display text-xl font-bold text-white mt-1">{order.restaurantName}</h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Deliver to: {order.deliveryAddress.line1}, {order.deliveryAddress.city} - {order.deliveryAddress.pincode}
                    </p>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <div className="text-xs text-zinc-500">Final Amount</div>
                      <div className="font-mono text-lg font-bold text-white">₹{order.finalAmount.toFixed(2)}</div>
                    </div>
                    {order.status === 'PLACED' && (
                      <button
                        type="button"
                        disabled={cancellingId === order.id}
                        onClick={() => handleCancelOrder(order)}
                        className="px-3.5 py-2 border border-red-800 text-red-400 hover:bg-red-950/60 text-xs font-semibold rounded-lg transition-colors"
                      >
                        {cancellingId === order.id ? 'Cancelling...' : 'Cancel Order'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Timeline */}
                {isTerminalNegative ? (
                  <div className="p-4 rounded-xl bg-red-950/40 border border-red-800/60 flex items-center gap-3 text-red-300 text-sm">
                    <XCircle className="w-5 h-5 shrink-0" />
                    <span>Order {order.status.toLowerCase()}</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                    {WORKFLOW_STEPS.map((step, idx) => {
                      const completed = idx <= currentIdx;
                      const isCurrent = idx === currentIdx;
                      const historyEntry = order.statusHistory?.find((h) => h.status === step.key);

                      return (
                        <div
                          key={step.key}
                          className={`p-3 rounded-xl border ${
                            isCurrent
                              ? 'bg-red-600/15 border-red-500 text-white'
                              : completed
                                ? 'bg-[#09090B] border-zinc-700 text-zinc-200'
                                : 'bg-[#09090B]/50 border-zinc-800/70 text-zinc-500'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold">
                            {completed ? (
                              <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isCurrent ? 'text-red-400' : 'text-emerald-400'}`} />
                            ) : (
                              <Clock className="w-3.5 h-3.5 shrink-0 text-zinc-600" />
                            )}
                            <span className="truncate">{step.label}</span>
                          </div>
                          {historyEntry && (
                            <div className="font-mono text-[10px] text-zinc-400 mt-1.5">
                              {new Date(historyEntry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Items & Partner Info */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="bg-[#09090B] border border-zinc-800 rounded-xl p-4 space-y-2">
                    <div className="text-xs font-semibold text-zinc-400">Ordered Items</div>
                    {order.items.map((item, idx) => (
                      <div key={`${item.foodItemId}_${idx}`} className="flex justify-between text-xs text-zinc-200">
                        <span>
                          {item.name} × {item.quantity}
                        </span>
                        <span className="font-mono">₹{(item.price * item.quantity).toFixed(2)}</span>
                      </div>
                    ))}
                  </div>

                  <div className="bg-[#09090B] border border-zinc-800 rounded-xl p-4 space-y-2 text-xs">
                    <div className="font-semibold text-zinc-400">Delivery Assignment & ETA</div>
                    <div className="text-zinc-200">
                      Estimated Time: <span className="font-mono">{order.estimatedDeliveryMins || 30} mins</span>
                    </div>
                    <div className="text-zinc-200">
                      Delivery Partner:{' '}
                      <span className="font-medium text-white">
                        {order.deliveryPartnerName || 'Awaiting dispatch assignment'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
