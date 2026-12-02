import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Database, MailCheck, ShieldAlert, Tag, Users } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { seedCatalogToFirestore } from '../lib/seedService';
import { transitionOrderStatus } from '../lib/orderService';
import type {
  Category,
  Coupon,
  DeliveryPartner,
  EmailLog,
  Order,
  Restaurant,
  UserProfile,
} from '../types/foodplate';

interface AdminDashboardProps {
  user: UserProfile | null;
  restaurants: Restaurant[];
  categories: Category[];
  coupons: Coupon[];
  onRequireAuth: () => void;
  onToast: (msg: string) => void;
}

export function AdminDashboard({
  user,
  restaurants,
  categories,
  coupons,
  onRequireAuth,
  onToast,
}: AdminDashboardProps) {
  const [tab, setTab] = useState<'overview' | 'orders' | 'restaurants' | 'users' | 'catalog' | 'emails'>('overview');
  const [orders, setOrders] = useState<Order[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [partners, setPartners] = useState<DeliveryPartner[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([]);
  const [seeding, setSeeding] = useState(false);

  // Coupon creation state
  const [couponCode, setCouponCode] = useState('');
  const [couponDesc, setCouponDesc] = useState('');
  const [couponType, setCouponType] = useState<'PERCENT' | 'FLAT'>('PERCENT');
  const [couponVal, setCouponVal] = useState('25');
  const [couponMin, setCouponMin] = useState('299');
  const [couponMax, setCouponMax] = useState('150');

  // Category creation state
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  // Server integration health
  const [healthInfo, setHealthInfo] = useState<{
    emailConfigured: boolean;
    emailProvider: string;
    razorpayConfigured: boolean;
    ownerNotificationEmail: string;
  } | null>(null);

  const isAdmin = user?.role === 'ADMIN';

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealthInfo(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isAdmin) return;

    const u1 = onSnapshot(
      collection(db, 'orders'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        list.sort((a, b) => (b.statusHistory?.[0]?.timestamp || '').localeCompare(a.statusHistory?.[0]?.timestamp || ''));
        setOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const u2 = onSnapshot(
      collection(db, 'users'),
      (snap) => setUsers(snap.docs.map((d) => d.data() as UserProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const u3 = onSnapshot(
      collection(db, 'delivery_partners'),
      (snap) => setPartners(snap.docs.map((d) => d.data() as DeliveryPartner)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'delivery_partners')
    );

    const u4 = onSnapshot(
      collection(db, 'email_logs'),
      (snap) => setEmailLogs(snap.docs.map((d) => d.data() as EmailLog)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'email_logs')
    );

    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [isAdmin]);

  const metrics = useMemo(() => {
    const customers = users.filter((u) => u.role === 'CUSTOMER').length;
    const validOrders = orders.filter((o) => o.status !== 'REJECTED' && o.status !== 'CANCELLED');
    const revenue = validOrders.reduce((sum, o) => sum + o.finalAmount, 0);
    return {
      customers,
      restaurantsCount: restaurants.length,
      partnersCount: partners.length,
      ordersCount: orders.length,
      revenue,
    };
  }, [users, restaurants, partners, orders]);

  if (!user) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center space-y-4">
        <ShieldAlert className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="font-display text-2xl font-bold text-white">FOODPLATE Admin Console</h2>
        <p className="text-sm text-zinc-400">Authorized administrators only. Sign in with your verified owner account.</p>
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

  if (!isAdmin) {
    return (
      <div className="max-w-2xl mx-auto px-6 py-20 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="font-display text-2xl font-bold text-white">Restricted Access</h2>
        <p className="text-sm text-zinc-400">
          Your account ({user.email}) is signed in as <span className="text-white font-semibold">{user.role}</span>.
          Admin privileges require a verified project owner account.
        </p>
      </div>
    );
  }

  async function handleSeedDatabase() {
    if (!user) return;
    setSeeding(true);
    try {
      const res = await seedCatalogToFirestore(user.uid);
      onToast(`Synced ${res.restaurantsSeeded} restaurants & ${res.itemsSeeded} food items to Cloud Firestore!`);
    } finally {
      setSeeding(false);
    }
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    const clean = couponCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (clean.length < 3) return;
    const id = `coupon-${clean.toLowerCase()}`;
    try {
      await setDoc(doc(db, 'coupons', id), {
        id,
        code: clean,
        description: couponDesc.trim() || `${couponVal} discount coupon`,
        discountType: couponType,
        discountValue: Number(couponVal),
        minOrderAmount: Number(couponMin),
        maxDiscount: Number(couponMax),
        isActive: true,
        createdAt: serverTimestamp(),
      });
      setCouponCode('');
      setCouponDesc('');
      onToast(`Coupon ${clean} created.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `coupons/${id}`);
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    const slug = catName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    if (!slug) return;
    const id = `cat-${slug}`;
    try {
      await setDoc(doc(db, 'categories', id), {
        id,
        name: catName.trim(),
        slug,
        description: catDesc.trim(),
        sortOrder: categories.length + 1,
        isActive: true,
      });
      setCatName('');
      setCatDesc('');
      onToast(`Category ${catName.trim()} added.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `categories/${id}`);
    }
  }

  async function handleAssignOrderPartner(order: Order, partnerUid: string) {
    const partner = partners.find((p) => p.uid === partnerUid);
    if (!partner) return;
    await transitionOrderStatus({
      order,
      nextStatus: order.status,
      actorRole: 'ADMIN',
      note: `Admin dispatched partner ${partner.name}`,
      deliveryPartnerId: partner.uid,
      deliveryPartnerName: partner.name,
    });
    onToast(`Partner ${partner.name} assigned to #${order.orderNumber}`);
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-zinc-800">
        <div>
          <div className="text-xs font-medium text-red-400">Platform Governance</div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">FOODPLATE Admin Console</h1>
        </div>

        <button
          type="button"
          disabled={seeding}
          onClick={handleSeedDatabase}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-xl transition-colors disabled:opacity-60"
        >
          <Database className="w-4 h-4" />
          {seeding ? 'Syncing Catalog...' : 'Seed / Sync 20 Restaurants & 160 Dishes'}
        </button>
      </div>

      {/* Live Database KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Registered Customers</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">{metrics.customers}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Restaurants</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">{metrics.restaurantsCount}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Delivery Partners</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">{metrics.partnersCount}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Total Orders</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">{metrics.ordersCount}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Total Revenue</div>
          <div className="font-mono text-2xl font-bold text-red-400 mt-1">₹{metrics.revenue.toFixed(0)}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-3">
        {(
          [
            { id: 'overview', label: 'Overview & Activity' },
            { id: 'orders', label: `All Orders (${orders.length})` },
            { id: 'restaurants', label: `Restaurants (${restaurants.length})` },
            { id: 'users', label: `Users & Fleet (${users.length})` },
            { id: 'catalog', label: 'Categories & Coupons' },
            { id: 'emails', label: `Email Logs (${emailLogs.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              tab === t.id ? 'bg-red-600 text-white' : 'bg-[#141418] text-zinc-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-white">Recent Order Activity</h2>
            {orders.length === 0 ? (
              <p className="text-xs text-zinc-400">No orders placed yet.</p>
            ) : (
              <div className="divide-y divide-zinc-800">
                {orders.slice(0, 8).map((o) => (
                  <div key={o.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-mono text-red-400 font-semibold">#{o.orderNumber}</span>
                      <span className="text-zinc-400"> · {o.restaurantName} · {o.customerName}</span>
                    </div>
                    <div className="flex items-center gap-3 font-mono">
                      <span className="text-zinc-300">{o.status}</span>
                      <span className="text-white font-semibold">₹{o.finalAmount.toFixed(0)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-white">Email & Payment Configuration</h2>
            <div className="space-y-3 text-xs">
              <div className="p-3 bg-[#09090B] border border-zinc-800 rounded-lg space-y-1">
                <div className="text-zinc-400">Transactional Email Provider</div>
                <div className="text-white font-semibold">
                  {healthInfo?.emailConfigured
                    ? `Active (${healthInfo.emailProvider.toUpperCase()})`
                    : 'Not configured (Set RESEND_API_KEY or SENDGRID_API_KEY in Secrets)'}
                </div>
                <div className="text-zinc-500">
                  Owner alerts route to: {healthInfo?.ownerNotificationEmail || 'gunaljayaprakash21@gmail.com'}
                </div>
              </div>
              <div className="p-3 bg-[#09090B] border border-zinc-800 rounded-lg space-y-1">
                <div className="text-zinc-400">Payment Gateway Status</div>
                <div className="text-white font-semibold">
                  {healthInfo?.razorpayConfigured
                    ? 'Razorpay Test Mode + COD + Simulated Online'
                    : 'COD & Simulated Online Active (Set RAZORPAY_KEY_ID & SECRET to enable Razorpay)'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'orders' && (
        <div className="space-y-3">
          {orders.map((o) => (
            <div key={o.id} className="bg-[#141418] border border-zinc-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1 text-xs">
                <div className="font-mono text-red-400 font-semibold">
                  #{o.orderNumber} · {o.status} · ₹{o.finalAmount.toFixed(2)}
                </div>
                <div className="text-white font-medium">
                  {o.restaurantName} → {o.customerName} ({o.customerEmail})
                </div>
                <div className="text-zinc-400">
                  Partner: {o.deliveryPartnerName || 'Unassigned'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={o.deliveryPartnerId || ''}
                  onChange={(e) => handleAssignOrderPartner(o, e.target.value)}
                  className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                >
                  <option value="">Assign Partner...</option>
                  {partners.map((p) => (
                    <option key={p.uid} value={p.uid}>
                      {p.name} ({p.zone})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'restaurants' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {restaurants.map((r) => (
            <div key={r.id} className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-white">{r.name}</h3>
                <button
                  type="button"
                  onClick={() =>
                    updateDoc(doc(db, 'restaurants', r.id), {
                      isOpen: !r.isOpen,
                      updatedAt: serverTimestamp(),
                    })
                  }
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md ${
                    r.isOpen ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-300'
                  }`}
                >
                  {r.isOpen ? 'Open' : 'Closed'}
                </button>
              </div>
              <div className="text-xs text-zinc-400">
                {r.cuisine} · {r.area}, {r.city} · ₹{r.deliveryFee} fee
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'users' && (
        <div className="bg-[#141418] border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center gap-2 text-sm font-semibold text-white">
            <Users className="w-4 h-4 text-red-500" />
            Registered Platform Users ({users.length})
          </div>
          <div className="divide-y divide-zinc-800">
            {users.map((u) => (
              <div key={u.uid} className="px-5 py-3 flex items-center justify-between text-xs">
                <div>
                  <div className="text-white font-medium">{u.name}</div>
                  <div className="text-zinc-400">{u.email}</div>
                </div>
                <span className="font-mono text-zinc-300">{u.role}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <Tag className="w-4 h-4 text-red-500" />
              Manage Promo Coupons ({coupons.length})
            </h3>
            <form onSubmit={handleCreateCoupon} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value)}
                  placeholder="Code (e.g. DIWALI30)"
                  className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white uppercase"
                />
                <select
                  value={couponType}
                  onChange={(e) => setCouponType(e.target.value as 'PERCENT' | 'FLAT')}
                  className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
                >
                  <option value="PERCENT">Percentage (%)</option>
                  <option value="FLAT">Flat INR (₹)</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={couponDesc}
                onChange={(e) => setCouponDesc(e.target.value)}
                placeholder="Description"
                className="w-full px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
              />
              <div className="grid grid-cols-3 gap-2.5">
                <input type="number" required value={couponVal} onChange={(e) => setCouponVal(e.target.value)} placeholder="Value" className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white font-mono" />
                <input type="number" required value={couponMin} onChange={(e) => setCouponMin(e.target.value)} placeholder="Min Order" className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white font-mono" />
                <input type="number" required value={couponMax} onChange={(e) => setCouponMax(e.target.value)} placeholder="Max Disc" className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white font-mono" />
              </div>
              <button type="submit" className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg">
                Create Coupon
              </button>
            </form>
            <div className="divide-y divide-zinc-800">
              {coupons.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono font-bold text-white">{c.code}</span>
                    <span className="text-zinc-400"> · {c.description}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateDoc(doc(db, 'coupons', c.id), { isActive: !c.isActive })}
                    className="text-red-400 hover:underline"
                  >
                    {c.isActive ? 'Disable' : 'Enable'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-white">Manage Categories ({categories.length})</h3>
            <form onSubmit={handleCreateCategory} className="space-y-3">
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Category Name"
                className="w-full px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
              />
              <input
                type="text"
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                placeholder="Short Description"
                className="w-full px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
              />
              <button type="submit" className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg">
                Add Category
              </button>
            </form>
            <div className="divide-y divide-zinc-800">
              {categories.map((cat) => (
                <div key={cat.id} className="py-2 flex items-center justify-between text-xs">
                  <span className="text-white">{cat.name}</span>
                  <span className="text-zinc-500">{cat.isActive ? 'Active' : 'Hidden'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'emails' && (
        <div className="bg-[#141418] border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center gap-2 text-sm font-semibold text-white">
            <MailCheck className="w-4 h-4 text-red-500" />
            Transactional Email Delivery Audit ({emailLogs.length})
          </div>
          {emailLogs.length === 0 ? (
            <div className="p-8 text-xs text-zinc-400">No transactional email logs recorded yet.</div>
          ) : (
            <div className="divide-y divide-zinc-800">
              {emailLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="text-white font-medium">{log.subject}</div>
                    <div className="text-zinc-400">
                      To: {log.recipientEmail} · Provider: {log.provider}
                      {log.errorMessage ? ` · ${log.errorMessage}` : ''}
                    </div>
                  </div>
                  <span
                    className={`font-mono font-semibold ${
                      log.status === 'SENT'
                        ? 'text-emerald-400'
                        : log.status === 'QUEUED_NO_KEY'
                          ? 'text-amber-400'
                          : 'text-red-400'
                    }`}
                  >
                    {log.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
