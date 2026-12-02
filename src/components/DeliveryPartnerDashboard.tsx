import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Bike, CheckCircle2, MapPin, Navigation, Phone } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { transitionOrderStatus } from '../lib/orderService';
import type { DeliveryPartner, Order, UserProfile } from '../types/foodplate';

interface DeliveryPartnerDashboardProps {
  user: UserProfile | null;
  onRequireAuth: () => void;
  onToast: (msg: string) => void;
}

export function DeliveryPartnerDashboard({
  user,
  onRequireAuth,
  onToast,
}: DeliveryPartnerDashboardProps) {
  const [partnerProfile, setPartnerProfile] = useState<DeliveryPartner | null>(null);
  const [assignedOrders, setAssignedOrders] = useState<Order[]>([]);
  const [name, setName] = useState('');
  const [vehicleType, setVehicleType] = useState<'BIKE' | 'SCOOTER' | 'EV' | 'BICYCLE'>('BIKE');
  const [zone, setZone] = useState('Central Chennai');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) {
      setPartnerProfile(null);
      setAssignedOrders([]);
      return;
    }
    setName(user.name);

    const unsubProfile = onSnapshot(
      doc(db, 'delivery_partners', user.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as DeliveryPartner;
          setPartnerProfile(data);
          setName(data.name);
          setVehicleType(data.vehicleType);
          setZone(data.zone);
        } else {
          setPartnerProfile(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `delivery_partners/${user.uid}`)
    );

    const q = query(collection(db, 'orders'), where('deliveryPartnerId', '==', user.uid));
    const unsubOrders = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        list.sort((a, b) => {
          const tA = a.statusHistory?.[0]?.timestamp || '';
          const tB = b.statusHistory?.[0]?.timestamp || '';
          return tB.localeCompare(tA);
        });
        setAssignedOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    return () => {
      unsubProfile();
      unsubOrders();
    };
  }, [user]);

  const stats = useMemo(() => {
    const active = assignedOrders.filter((o) =>
      ['READY_FOR_PICKUP', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(o.status)
    );
    const completed = assignedOrders.filter((o) => o.status === 'DELIVERED');
    return {
      activeCount: active.length,
      completedCount: completed.length,
    };
  }, [assignedOrders]);

  if (!user) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center space-y-4">
        <Bike className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="font-display text-2xl font-bold text-white">Delivery Partner Portal</h2>
        <p className="text-sm text-zinc-400">Sign in to view assigned deliveries, update pickup statuses, and track completed trips.</p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-xl"
        >
          Sign In as Delivery Partner
        </button>
      </div>
    );
  }

  async function handleSavePartnerProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      if (partnerProfile) {
        await updateDoc(doc(db, 'delivery_partners', user.uid), {
          name: name.trim(),
          vehicleType,
          zone: zone.trim(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'delivery_partners', user.uid), {
          id: user.uid,
          uid: user.uid,
          name: name.trim(),
          vehicleType,
          zone: zone.trim(),
          isAvailable: true,
          totalDeliveries: 0,
          rating: 5.0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      onToast('Delivery partner profile updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `delivery_partners/${user.uid}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleAvailability() {
    if (!user || !partnerProfile) return;
    try {
      await updateDoc(doc(db, 'delivery_partners', user.uid), {
        isAvailable: !partnerProfile.isAvailable,
        updatedAt: serverTimestamp(),
      });
      onToast(!partnerProfile.isAvailable ? 'You are now Online for deliveries.' : 'You are now Offline.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `delivery_partners/${user.uid}`);
    }
  }

  async function handleMarkDelivered(order: Order) {
    await transitionOrderStatus({
      order,
      nextStatus: 'DELIVERED',
      actorRole: 'DELIVERY_PARTNER',
      note: 'Order safely delivered to customer doorstep',
      paymentStatus: 'PAID',
    });
    if (partnerProfile && user) {
      await updateDoc(doc(db, 'delivery_partners', user.uid), {
        totalDeliveries: (partnerProfile.totalDeliveries || 0) + 1,
        updatedAt: serverTimestamp(),
      });
    }
    onToast(`Order #${order.orderNumber} marked Delivered!`);
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-zinc-800">
        <div>
          <div className="text-xs font-medium text-red-400">Delivery Fleet Console</div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
            {partnerProfile ? partnerProfile.name : 'Activate Delivery Partner Profile'}
          </h1>
          <p className="text-xs text-zinc-400 mt-1">Partner UID: <span className="font-mono">{user.uid}</span></p>
        </div>

        {partnerProfile && (
          <button
            type="button"
            onClick={handleToggleAvailability}
            className={`px-4 py-2 text-xs font-semibold rounded-xl border transition-colors ${
              partnerProfile.isAvailable
                ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                : 'bg-zinc-900 border-zinc-700 text-zinc-300'
            }`}
          >
            Duty Status: {partnerProfile.isAvailable ? 'Online & Dispatchable' : 'Offline'}
          </button>
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Active Assigned Trips</div>
          <div className="font-mono text-2xl font-bold text-red-400 mt-1">{stats.activeCount}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Completed Deliveries</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">{stats.completedCount}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Fleet Rating</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">
            {partnerProfile ? partnerProfile.rating.toFixed(1) : '5.0'} ★
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Profile Setup Card */}
        <form
          onSubmit={handleSavePartnerProfile}
          className="lg:col-span-4 bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4 h-fit"
        >
          <h2 className="font-display text-base font-bold text-white">
            {partnerProfile ? 'Partner Profile' : 'Register as Delivery Partner'}
          </h2>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full Name"
            className="w-full px-3.5 py-2.5 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
          />
          <select
            value={vehicleType}
            onChange={(e) => setVehicleType(e.target.value as 'BIKE' | 'SCOOTER' | 'EV' | 'BICYCLE')}
            className="w-full px-3.5 py-2.5 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
          >
            <option value="BIKE">Motorcycle</option>
            <option value="SCOOTER">Scooter</option>
            <option value="EV">Electric Two-Wheeler</option>
            <option value="BICYCLE">Bicycle</option>
          </select>
          <input
            type="text"
            required
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            placeholder="Delivery Zone (e.g. T. Nagar)"
            className="w-full px-3.5 py-2.5 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
          />
          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
          >
            {saving ? 'Saving...' : partnerProfile ? 'Update Profile' : 'Activate Partner Account'}
          </button>
        </form>

        {/* Assigned Deliveries */}
        <div className="lg:col-span-8 space-y-4">
          <h2 className="font-display text-lg font-bold text-white">Assigned Deliveries ({assignedOrders.length})</h2>
          {assignedOrders.length === 0 ? (
            <div className="bg-[#141418] border border-zinc-800 rounded-xl p-10 text-center text-sm text-zinc-400">
              No orders assigned to your partner UID yet. Restaurants or Admins can dispatch orders directly to you.
            </div>
          ) : (
            assignedOrders.map((order) => {
              const isActiveDelivery = ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(
                order.status
              );
              return (
                <div key={order.id} className="bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-mono text-xs text-red-400 font-semibold">
                        #{order.orderNumber} · {order.status.replace(/_/g, ' ')}
                      </div>
                      <h3 className="font-display text-lg font-bold text-white mt-0.5">
                        Pickup: {order.restaurantName}
                      </h3>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {order.status === 'READY_FOR_PICKUP' && (
                        <button
                          type="button"
                          onClick={() =>
                            transitionOrderStatus({
                              order,
                              nextStatus: 'PICKED_UP',
                              actorRole: 'DELIVERY_PARTNER',
                              note: 'Order picked up from restaurant kitchen',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          Mark Picked Up
                        </button>
                      )}
                      {order.status === 'PICKED_UP' && (
                        <button
                          type="button"
                          onClick={() =>
                            transitionOrderStatus({
                              order,
                              nextStatus: 'OUT_FOR_DELIVERY',
                              actorRole: 'DELIVERY_PARTNER',
                              note: 'Partner is en route to customer address',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
                        >
                          <Bike className="w-3.5 h-3.5" />
                          Start Delivery
                        </button>
                      )}
                      {order.status === 'OUT_FOR_DELIVERY' && (
                        <button
                          type="button"
                          onClick={() => handleMarkDelivered(order)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Delivered
                        </button>
                      )}
                    </div>
                  </div>

                  {isActiveDelivery && (
                    <div className="bg-[#09090B] border border-zinc-800 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div className="space-y-1">
                        <div className="text-zinc-500 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-red-500" />
                          Dropoff Address
                        </div>
                        <div className="text-white font-medium">{order.customerName}</div>
                        <div className="text-zinc-300">
                          {order.deliveryAddress.line1}, {order.deliveryAddress.city} - {order.deliveryAddress.pincode}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="text-zinc-500 flex items-center gap-1.5">
                          <Phone className="w-3.5 h-3.5 text-red-500" />
                          Authorized Customer Contact & COD
                        </div>
                        <div className="font-mono text-zinc-200">{order.customerPhone || order.deliveryAddress.phone}</div>
                        <div className="text-zinc-400">
                          Payment: {order.paymentMethod} ({order.paymentStatus}) · ₹{order.finalAmount.toFixed(2)}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
