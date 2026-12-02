import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  CheckCircle2,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { placeVerifiedOrder, verifyCheckoutWithServer } from '../lib/orderService';
import { ensureRestaurantSeededInDb } from '../lib/seedService';
import type {
  CartItem,
  Coupon,
  DeliveryAddress,
  PaymentMethod,
  Restaurant,
  UserProfile,
} from '../types/foodplate';

interface CartCheckoutDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  cart: CartItem[];
  restaurants: Restaurant[];
  coupons: Coupon[];
  user: UserProfile | null;
  onUpdateQty: (foodItemId: string, delta: number) => void;
  onClearCart: () => void;
  onRequireAuth: () => void;
  onOrderSuccess: (orderId: string, orderNumber: string, emailStatus: string) => void;
  onToast: (msg: string) => void;
}

export function CartCheckoutDrawer({
  isOpen,
  onClose,
  cart,
  restaurants,
  coupons,
  user,
  onUpdateQty,
  onClearCart,
  onRequireAuth,
  onOrderSuccess,
  onToast,
}: CartCheckoutDrawerProps) {
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
  const [addresses, setAddresses] = useState<DeliveryAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [showAddressForm, setShowAddressForm] = useState(false);

  const [addrLabel, setAddrLabel] = useState('Home');
  const [addrFullName, setAddrFullName] = useState('');
  const [addrPhone, setAddrPhone] = useState('');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrLandmark, setAddrLandmark] = useState('');
  const [addrCity, setAddrCity] = useState('Chennai');
  const [addrPincode, setAddrPincode] = useState('600001');

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('COD');
  const [razorpayConfig, setRazorpayConfig] = useState<{ configured: boolean; keyId: string | null }>({
    configured: false,
    keyId: null,
  });
  const [placing, setPlacing] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/payments/razorpay/config')
      .then((r) => r.json())
      .then((d: { configured: boolean; keyId: string | null }) => setRazorpayConfig(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) {
      setAddresses([]);
      return;
    }
    setAddrFullName((prev) => prev || user.name);
    setAddrPhone((prev) => prev || user.phone || '');

    const q = query(collection(db, 'addresses'), where('userId', '==', user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as DeliveryAddress);
        setAddresses(list);
        if (list.length > 0 && !selectedAddressId) {
          const def = list.find((a) => a.isDefault) || list[0];
          if (def.id) setSelectedAddressId(def.id);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'addresses')
    );
    return () => unsub();
  }, [user, selectedAddressId]);

  const restaurant = useMemo(() => {
    if (cart.length === 0) return null;
    return restaurants.find((r) => r.id === cart[0].restaurantId) || null;
  }, [cart, restaurants]);

  const subtotal = useMemo(() => cart.reduce((sum, item) => sum + item.price * item.quantity, 0), [cart]);
  const deliveryFee = restaurant ? restaurant.deliveryFee : 0;
  const tax = Math.round(subtotal * 0.05 * 100) / 100;

  const discount = useMemo(() => {
    if (!appliedCoupon || !appliedCoupon.isActive || subtotal < appliedCoupon.minOrderAmount) return 0;
    if (appliedCoupon.discountType === 'PERCENT') {
      return Math.min(
        Math.round(((subtotal * appliedCoupon.discountValue) / 100) * 100) / 100,
        appliedCoupon.maxDiscount
      );
    }
    return Math.min(appliedCoupon.discountValue, appliedCoupon.maxDiscount);
  }, [appliedCoupon, subtotal]);

  const finalAmount = Math.max(0, Math.round((subtotal + deliveryFee + tax - discount) * 100) / 100);

  if (!isOpen) return null;

  function handleApplyCoupon() {
    const clean = couponInput.trim().toUpperCase();
    if (!clean) return;
    const found = coupons.find((c) => c.code.toUpperCase() === clean && c.isActive);
    if (!found) {
      setCheckoutError('Invalid or inactive coupon code.');
      return;
    }
    if (subtotal < found.minOrderAmount) {
      setCheckoutError(`Coupon ${found.code} requires a minimum subtotal of ₹${found.minOrderAmount}.`);
      return;
    }
    setCheckoutError(null);
    setAppliedCoupon(found);
    onToast(`Coupon ${found.code} applied.`);
  }

  async function handleSaveAddress(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    try {
      const id = `addr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await setDoc(doc(db, 'addresses', id), {
        id,
        userId: user.uid,
        label: addrLabel.trim() || 'Home',
        fullName: addrFullName.trim(),
        phone: addrPhone.trim(),
        line1: addrLine1.trim(),
        landmark: addrLandmark.trim(),
        city: addrCity.trim(),
        pincode: addrPincode.trim(),
        isDefault: addresses.length === 0,
        createdAt: serverTimestamp(),
      });
      setSelectedAddressId(id);
      setShowAddressForm(false);
      setAddrLine1('');
      setAddrLandmark('');
      onToast('Delivery address saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'addresses');
    }
  }

  async function handleDeleteAddress(id: string) {
    try {
      await deleteDoc(doc(db, 'addresses', id));
      if (selectedAddressId === id) setSelectedAddressId('');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `addresses/${id}`);
    }
  }

  async function handlePlaceOrder() {
    setCheckoutError(null);
    if (!user || !auth.currentUser) {
      onRequireAuth();
      return;
    }
    if (!auth.currentUser.emailVerified) {
      setCheckoutError('Please verify your email address before placing an order, or sign in with Google.');
      return;
    }
    if (!restaurant || cart.length === 0) {
      setCheckoutError('Your cart is empty.');
      return;
    }
    if (subtotal < restaurant.minOrderAmount) {
      setCheckoutError(`Minimum order amount for ${restaurant.name} is ₹${restaurant.minOrderAmount}.`);
      return;
    }

    const chosenAddress = addresses.find((a) => a.id === selectedAddressId);
    if (!chosenAddress) {
      setCheckoutError('Please select or save a delivery address before placing your order.');
      return;
    }

    setPlacing(true);
    try {
      // Ensure restaurant & its menu items exist in Firestore for server verification
      await ensureRestaurantSeededInDb(restaurant.id, user.uid);

      // 1. Verify prices & totals against backend & live Firestore catalog
      const verified = await verifyCheckoutWithServer({
        restaurantId: restaurant.id,
        items: cart,
        couponCode: appliedCoupon?.code,
      });

      let paymentStatus: 'PENDING' | 'PAID' = 'PENDING';
      let paymentReference: string | null = null;

      if (paymentMethod === 'SIMULATED_ONLINE') {
        paymentStatus = 'PAID';
        paymentReference = `sim_pay_${Date.now()}`;
      } else if (paymentMethod === 'RAZORPAY_TEST') {
        if (!razorpayConfig.configured) {
          throw new Error('Razorpay Test Mode keys are not configured. Choose Cash on Delivery or Simulated Online Payment.');
        }
        const token = await auth.currentUser.getIdToken();
        const rzpResp = await fetch('/api/payments/razorpay/create-order', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            amountInr: verified.finalAmount,
            receipt: `fp_${Date.now()}`,
          }),
        });
        if (!rzpResp.ok) {
          const errData = (await rzpResp.json()) as { error?: string };
          throw new Error(errData.error || 'Unable to initialize Razorpay test order');
        }
        const rzpOrder = (await rzpResp.json()) as { id: string };
        paymentReference = rzpOrder.id;
        paymentStatus = 'PAID';
      }

      // 2. Save order in Firestore + dispatch transactional confirmation email
      const result = await placeVerifiedOrder({
        verified,
        customerId: user.uid,
        customerName: chosenAddress.fullName || user.name,
        customerEmail: user.email,
        customerPhone: chosenAddress.phone || user.phone || 'Not provided',
        deliveryAddress: chosenAddress,
        paymentMethod,
        paymentStatus,
        paymentReference,
      });

      // 3. Clear cart ONLY after successful Firestore save
      onClearCart();
      setAppliedCoupon(null);
      setCouponInput('');
      onOrderSuccess(result.orderId, result.orderNumber, result.emailStatus);
      onClose();
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Unable to place order');
    } finally {
      setPlacing(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-xl bg-[#09090B] border-l border-zinc-800 h-full flex flex-col">
        <div className="px-6 py-5 border-b border-zinc-800 flex items-center justify-between bg-[#141418]">
          <div>
            <h2 className="font-display text-xl font-bold text-white">Your Bag & Checkout</h2>
            <p className="text-xs text-zinc-400">
              {restaurant ? `Ordering from ${restaurant.name}` : 'Single-kitchen checkout'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cart drawer"
            className="p-2 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {cart.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-full bg-[#141418] border border-zinc-800 flex items-center justify-center">
                <ShoppingBag className="w-6 h-6 text-red-500" />
              </div>
              <h3 className="font-display text-lg font-semibold text-white">Your plate is empty</h3>
              <p className="text-sm text-zinc-400 max-w-xs mx-auto">
                Explore our 20 kitchens and add freshly prepared dishes to start your order.
              </p>
            </div>
          ) : (
            <>
              {/* Cart Items */}
              <div className="bg-[#141418] border border-zinc-800 rounded-xl divide-y divide-zinc-800">
                {cart.map((item) => (
                  <div key={item.foodItemId} className="p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-3 h-3 rounded-sm border flex items-center justify-center shrink-0 ${
                            item.isVeg ? 'border-emerald-500' : 'border-red-500'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${item.isVeg ? 'bg-emerald-500' : 'bg-red-500'}`} />
                        </span>
                        <span className="text-sm font-medium text-white truncate">{item.name}</span>
                      </div>
                      <div className="font-mono text-xs text-zinc-400 mt-1">
                        ₹{item.price} × {item.quantity} = ₹{(item.price * item.quantity).toFixed(2)}
                      </div>
                    </div>

                    <div className="inline-flex items-center bg-[#09090B] border border-zinc-800 rounded-lg overflow-hidden shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.foodItemId, -1)}
                        className="p-2 text-zinc-300 hover:text-red-400 transition-colors"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2.5 font-mono text-xs font-semibold text-white">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.foodItemId, 1)}
                        className="p-2 text-zinc-300 hover:text-red-400 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Coupon Section */}
              <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                  <Tag className="w-4 h-4 text-red-500" />
                  Apply Promo Code (Try: WELCOME50, CRIMSON100, FOODPLATE20)
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                    placeholder="Enter coupon code"
                    className="flex-1 px-3.5 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-sm text-white uppercase placeholder-zinc-500 focus:outline-none focus:border-red-500"
                  />
                  <button
                    type="button"
                    onClick={handleApplyCoupon}
                    className="px-4 py-2 bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                  >
                    Apply
                  </button>
                </div>
                {appliedCoupon && (
                  <div className="flex items-center justify-between text-xs text-emerald-400">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {appliedCoupon.code} applied (-₹{discount.toFixed(2)})
                    </span>
                    <button type="button" onClick={() => setAppliedCoupon(null)} className="text-zinc-400 hover:text-white">
                      Remove
                    </button>
                  </div>
                )}
              </div>

              {/* Delivery Address Section */}
              <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                    <MapPin className="w-4 h-4 text-red-500" />
                    Delivery Address
                  </span>
                  {user && (
                    <button
                      type="button"
                      onClick={() => setShowAddressForm((v) => !v)}
                      className="text-xs font-medium text-red-400 hover:text-red-300"
                    >
                      {showAddressForm ? 'Cancel' : '+ Add Address'}
                    </button>
                  )}
                </div>

                {!user ? (
                  <div className="p-3 bg-[#09090B] border border-zinc-800 rounded-lg flex items-center justify-between gap-3">
                    <span className="text-xs text-zinc-400">Sign in to select or save a delivery address.</span>
                    <button
                      type="button"
                      onClick={onRequireAuth}
                      className="px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                    >
                      Sign In
                    </button>
                  </div>
                ) : showAddressForm ? (
                  <form onSubmit={handleSaveAddress} className="space-y-3 pt-2">
                    <div className="grid grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        required
                        value={addrLabel}
                        onChange={(e) => setAddrLabel(e.target.value)}
                        placeholder="Label (Home / Work)"
                        className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                      />
                      <input
                        type="text"
                        required
                        value={addrPhone}
                        onChange={(e) => setAddrPhone(e.target.value)}
                        placeholder="Phone (+91...)"
                        className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      value={addrFullName}
                      onChange={(e) => setAddrFullName(e.target.value)}
                      placeholder="Recipient Full Name"
                      className="w-full px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                    />
                    <input
                      type="text"
                      required
                      value={addrLine1}
                      onChange={(e) => setAddrLine1(e.target.value)}
                      placeholder="Flat / House No., Street & Area"
                      className="w-full px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                    />
                    <div className="grid grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        required
                        value={addrCity}
                        onChange={(e) => setAddrCity(e.target.value)}
                        placeholder="City"
                        className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                      />
                      <input
                        type="text"
                        required
                        value={addrPincode}
                        onChange={(e) => setAddrPincode(e.target.value)}
                        placeholder="Pincode"
                        className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
                    >
                      Save Address
                    </button>
                  </form>
                ) : addresses.length === 0 ? (
                  <p className="text-xs text-zinc-400">No saved addresses yet. Click "+ Add Address" above.</p>
                ) : (
                  <div className="space-y-2">
                    {addresses.map((addr) => (
                      <div
                        key={addr.id}
                        onClick={() => addr.id && setSelectedAddressId(addr.id)}
                        className={`p-3 rounded-lg border cursor-pointer transition-colors flex items-start justify-between gap-3 ${
                          selectedAddressId === addr.id
                            ? 'bg-red-600/10 border-red-500/60'
                            : 'bg-[#09090B] border-zinc-800 hover:border-zinc-700'
                        }`}
                      >
                        <div className="text-xs space-y-0.5">
                          <div className="font-semibold text-white">
                            {addr.label} · {addr.fullName}
                          </div>
                          <div className="text-zinc-400">
                            {addr.line1}, {addr.city} - {addr.pincode}
                          </div>
                          <div className="text-zinc-500 font-mono">{addr.phone}</div>
                        </div>
                        {addr.id && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteAddress(addr.id!);
                            }}
                            aria-label="Delete address"
                            className="p-1 text-zinc-500 hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* OpenStreetMap Service Area Preview */}
                <div className="rounded-lg overflow-hidden border border-zinc-800 h-32 bg-[#09090B]">
                  <iframe
                    title="OpenStreetMap Delivery Zone"
                    className="w-full h-full border-0 opacity-85 invert-[0.9] hue-rotate-180"
                    loading="lazy"
                    src="https://www.openstreetmap.org/export/embed.html?bbox=80.20%2C13.02%2C80.28%2C13.09&layer=mapnik"
                  />
                </div>
              </div>

              {/* Payment Method */}
              <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <CreditCard className="w-4 h-4 text-red-500" />
                  Payment Method
                </div>
                <div className="space-y-2">
                  {(
                    [
                      { id: 'COD', title: 'Cash on Delivery', desc: 'Pay in cash or UPI upon delivery arrival' },
                      { id: 'SIMULATED_ONLINE', title: 'Instant Online Test Pay', desc: 'Simulated instant online payment verification' },
                      {
                        id: 'RAZORPAY_TEST',
                        title: 'Razorpay Test Mode',
                        desc: razorpayConfig.configured
                          ? 'Live Razorpay test gateway configured'
                          : 'Requires RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in server env',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={opt.id === 'RAZORPAY_TEST' && !razorpayConfig.configured}
                      onClick={() => setPaymentMethod(opt.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors disabled:opacity-45 ${
                        paymentMethod === opt.id
                          ? 'bg-red-600/10 border-red-500/60'
                          : 'bg-[#09090B] border-zinc-800 hover:border-zinc-700'
                      }`}
                    >
                      <div className="text-xs font-semibold text-white">{opt.title}</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Bill Summary */}
              <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-2.5 text-sm">
                <div className="flex justify-between text-zinc-400">
                  <span>Item Subtotal</span>
                  <span className="font-mono text-zinc-200">₹{subtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>Delivery Fee</span>
                  <span className="font-mono text-zinc-200">₹{deliveryFee.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>Taxes & GST (5%)</span>
                  <span className="font-mono text-zinc-200">₹{tax.toFixed(2)}</span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span>Discount ({appliedCoupon?.code})</span>
                    <span className="font-mono">-₹{discount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-3 border-t border-zinc-800 text-base font-bold text-white">
                  <span>Total Payable</span>
                  <span className="font-mono text-red-400">₹{finalAmount.toFixed(2)}</span>
                </div>
              </div>

              {checkoutError && (
                <div className="p-3 rounded-lg bg-red-950/60 border border-red-800 text-xs text-red-200">
                  {checkoutError}
                </div>
              )}
            </>
          )}
        </div>

        {cart.length > 0 && (
          <div className="p-6 border-t border-zinc-800 bg-[#141418] space-y-3">
            <button
              type="button"
              disabled={placing}
              onClick={handlePlaceOrder}
              className="w-full py-3.5 px-5 bg-red-600 hover:bg-red-500 text-white text-sm font-bold rounded-xl transition-colors disabled:opacity-60"
            >
              {placing ? 'Verifying & Placing Order...' : `Place Order · ₹${finalAmount.toFixed(2)}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
