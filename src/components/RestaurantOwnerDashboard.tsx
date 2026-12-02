import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Check,
  ChefHat,
  Edit3,
  Plus,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { GENERATED_IMAGES } from '../data/seedCatalog';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { transitionOrderStatus } from '../lib/orderService';
import type {
  DeliveryPartner,
  FoodItem,
  Order,
  Restaurant,
  UserProfile,
} from '../types/foodplate';

interface RestaurantOwnerDashboardProps {
  user: UserProfile | null;
  restaurants: Restaurant[];
  foodItems: FoodItem[];
  onRequireAuth: () => void;
  onToast: (msg: string) => void;
}

const IMAGE_CHOICES = [
  { label: 'Royal Feast', url: GENERATED_IMAGES.HERO },
  { label: 'Biryani Handi', url: GENERATED_IMAGES.BIRYANI },
  { label: 'South Indian Dosa', url: GENERATED_IMAGES.DOSA },
  { label: 'Artisan Pizza', url: GENERATED_IMAGES.PIZZA },
  { label: 'Smash Burger', url: GENERATED_IMAGES.BURGER },
  { label: 'Chocolate Dessert', url: GENERATED_IMAGES.DESSERT },
];

export function RestaurantOwnerDashboard({
  user,
  restaurants,
  foodItems,
  onRequireAuth,
  onToast,
}: RestaurantOwnerDashboardProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [partners, setPartners] = useState<DeliveryPartner[]>([]);
  const [selectedRestaurantId, setSelectedRestaurantId] = useState<string>('');
  const [tab, setTab] = useState<'orders' | 'menu' | 'profile'>('orders');

  // Create restaurant form (when owner has 0 restaurants yet)
  const [newRestName, setNewRestName] = useState('');
  const [newRestCuisine, setNewRestCuisine] = useState('South Indian');
  const [newRestArea, setNewRestArea] = useState('Indiranagar');
  const [newRestCity, setNewRestCity] = useState('Bengaluru');
  const [newRestDesc, setNewRestDesc] = useState('');
  const [newRestImage, setNewRestImage] = useState<string>(GENERATED_IMAGES.HERO);

  // Dish CRUD form
  const [editingDishId, setEditingDishId] = useState<string | null>(null);
  const [dishName, setDishName] = useState('');
  const [dishDesc, setDishDesc] = useState('');
  const [dishPrice, setDishPrice] = useState('249');
  const [dishCategory, setDishCategory] = useState('South Indian');
  const [dishIsVeg, setDishIsVeg] = useState(true);
  const [dishSpice, setDishSpice] = useState<'MILD' | 'MEDIUM' | 'HOT'>('MEDIUM');
  const [dishImage, setDishImage] = useState<string>(GENERATED_IMAGES.DOSA);
  const [dishAvailable, setDishAvailable] = useState(true);
  const [savingDish, setSavingDish] = useState(false);

  const ownedRestaurants = useMemo(() => {
    if (!user) return [];
    if (user.role === 'ADMIN') return restaurants;
    return restaurants.filter((r) => r.ownerId === user.uid);
  }, [restaurants, user]);

  const activeRestaurant = useMemo(() => {
    if (ownedRestaurants.length === 0) return null;
    return ownedRestaurants.find((r) => r.id === selectedRestaurantId) || ownedRestaurants[0];
  }, [ownedRestaurants, selectedRestaurantId]);

  useEffect(() => {
    if (activeRestaurant && !selectedRestaurantId) {
      setSelectedRestaurantId(activeRestaurant.id);
    }
  }, [activeRestaurant, selectedRestaurantId]);

  useEffect(() => {
    if (!user) {
      setOrders([]);
      return;
    }
    const q =
      user.role === 'ADMIN'
        ? collection(db, 'orders')
        : query(collection(db, 'orders'), where('restaurantOwnerId', '==', user.uid));

    const unsubOrders = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        list.sort((a, b) => {
          const tA = a.statusHistory?.[0]?.timestamp || '';
          const tB = b.statusHistory?.[0]?.timestamp || '';
          return tB.localeCompare(tA);
        });
        setOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubPartners = onSnapshot(
      collection(db, 'delivery_partners'),
      (snap) => setPartners(snap.docs.map((d) => d.data() as DeliveryPartner)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'delivery_partners')
    );

    return () => {
      unsubOrders();
      unsubPartners();
    };
  }, [user]);

  const activeOrders = useMemo(() => {
    if (!activeRestaurant) return [];
    return orders.filter((o) => o.restaurantId === activeRestaurant.id);
  }, [orders, activeRestaurant]);

  const restaurantMenu = useMemo(() => {
    if (!activeRestaurant) return [];
    return foodItems.filter((f) => f.restaurantId === activeRestaurant.id);
  }, [foodItems, activeRestaurant]);

  const stats = useMemo(() => {
    const completed = activeOrders.filter((o) => o.status === 'DELIVERED');
    const revenue = activeOrders
      .filter((o) => o.status !== 'REJECTED' && o.status !== 'CANCELLED')
      .reduce((sum, o) => sum + o.finalAmount, 0);
    const pendingCount = activeOrders.filter((o) =>
      ['PLACED', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(o.status)
    ).length;
    return {
      totalOrders: activeOrders.length,
      pendingCount,
      completedCount: completed.length,
      revenue,
    };
  }, [activeOrders]);

  if (!user) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center space-y-4">
        <ChefHat className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="font-display text-2xl font-bold text-white">Restaurant Partner Portal</h2>
        <p className="text-sm text-zinc-400">Sign in to receive live customer orders, update kitchen statuses, and manage your menu.</p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-xl"
        >
          Sign In as Restaurant Owner
        </button>
      </div>
    );
  }

  async function handleCreateRestaurant(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    const slug = newRestName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const id = `${slug || 'kitchen'}-${Date.now().toString().slice(-4)}`;
    try {
      await setDoc(doc(db, 'restaurants', id), {
        id,
        name: newRestName.trim(),
        cuisine: newRestCuisine,
        categories: [newRestCuisine],
        description: newRestDesc.trim() || 'Freshly prepared artisan dishes delivered hot.',
        imageUrl: newRestImage,
        rating: 4.5,
        reviewCount: 0,
        deliveryTimeMins: 28,
        deliveryFee: 29,
        minOrderAmount: 149,
        isOpen: true,
        isVegOnly: false,
        isDemo: false,
        city: newRestCity.trim(),
        area: newRestArea.trim(),
        ownerId: user.uid,
        promoText: 'NEW PARTNER KITCHEN',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedRestaurantId(id);
      setNewRestName('');
      setNewRestDesc('');
      onToast('Restaurant created and live on FOODPLATE!');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `restaurants/${id}`);
    }
  }

  async function handleToggleRestaurantOpen() {
    if (!activeRestaurant) return;
    try {
      await updateDoc(doc(db, 'restaurants', activeRestaurant.id), {
        isOpen: !activeRestaurant.isOpen,
        updatedAt: serverTimestamp(),
      });
      onToast(`${activeRestaurant.name} is now ${!activeRestaurant.isOpen ? 'OPEN' : 'CLOSED'}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `restaurants/${activeRestaurant.id}`);
    }
  }

  function startEditDish(dish: FoodItem) {
    setEditingDishId(dish.id);
    setDishName(dish.name);
    setDishDesc(dish.description);
    setDishPrice(String(dish.price));
    setDishCategory(dish.category);
    setDishIsVeg(dish.isVeg);
    setDishSpice(dish.spiceLevel || 'MEDIUM');
    setDishImage(dish.imageUrl || GENERATED_IMAGES.DOSA);
    setDishAvailable(dish.isAvailable);
    setTab('menu');
  }

  function resetDishForm() {
    setEditingDishId(null);
    setDishName('');
    setDishDesc('');
    setDishPrice('249');
    setDishCategory(activeRestaurant?.cuisine || 'South Indian');
    setDishIsVeg(true);
    setDishSpice('MEDIUM');
    setDishImage(GENERATED_IMAGES.DOSA);
    setDishAvailable(true);
  }

  async function handleSaveDish(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !activeRestaurant) return;
    const priceNum = Number(dishPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      onToast('Please enter a valid price in INR.');
      return;
    }
    setSavingDish(true);
    try {
      const id = editingDishId || `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      if (editingDishId) {
        await updateDoc(doc(db, 'food_items', id), {
          name: dishName.trim(),
          description: dishDesc.trim(),
          price: priceNum,
          isVeg: dishIsVeg,
          category: dishCategory,
          imageUrl: dishImage,
          isAvailable: dishAvailable,
          spiceLevel: dishSpice,
          updatedAt: serverTimestamp(),
        });
        onToast('Dish updated.');
      } else {
        await setDoc(doc(db, 'food_items', id), {
          id,
          restaurantId: activeRestaurant.id,
          ownerId: activeRestaurant.ownerId,
          name: dishName.trim(),
          description: dishDesc.trim(),
          price: priceNum,
          isVeg: dishIsVeg,
          category: dishCategory,
          imageUrl: dishImage,
          isAvailable: dishAvailable,
          isBestseller: false,
          spiceLevel: dishSpice,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onToast('New dish added to menu!');
      }
      resetDishForm();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'food_items');
    } finally {
      setSavingDish(false);
    }
  }

  async function handleDeleteDish(dishId: string) {
    try {
      await deleteDoc(doc(db, 'food_items', dishId));
      onToast('Dish removed from menu.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `food_items/${dishId}`);
    }
  }

  async function handleToggleDishAvailability(dish: FoodItem) {
    try {
      await updateDoc(doc(db, 'food_items', dish.id), {
        isAvailable: !dish.isAvailable,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `food_items/${dish.id}`);
    }
  }

  async function handleAssignPartner(order: Order, partnerUid: string) {
    const partner = partners.find((p) => p.uid === partnerUid);
    if (!partner) return;
    await transitionOrderStatus({
      order,
      nextStatus: order.status,
      actorRole: user?.role || 'RESTAURANT_OWNER',
      note: `Assigned delivery partner: ${partner.name}`,
      deliveryPartnerId: partner.uid,
      deliveryPartnerName: partner.name,
    });
    onToast(`Assigned ${partner.name} to Order #${order.orderNumber}`);
  }

  if (ownedRestaurants.length === 0) {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="bg-[#141418] border border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <Store className="w-6 h-6 text-red-500" />
            <div>
              <h1 className="font-display text-2xl font-bold text-white">Register Your Kitchen</h1>
              <p className="text-xs text-zinc-400">Create your restaurant storefront to publish menu items and receive live orders.</p>
            </div>
          </div>
          <form onSubmit={handleCreateRestaurant} className="space-y-4">
            <input
              type="text"
              required
              value={newRestName}
              onChange={(e) => setNewRestName(e.target.value)}
              placeholder="Restaurant Name"
              className="w-full px-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={newRestCuisine}
                onChange={(e) => setNewRestCuisine(e.target.value)}
                placeholder="Primary Cuisine"
                className="px-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white"
              />
              <input
                type="text"
                required
                value={newRestArea}
                onChange={(e) => setNewRestArea(e.target.value)}
                placeholder="Area"
                className="px-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white"
              />
              <input
                type="text"
                required
                value={newRestCity}
                onChange={(e) => setNewRestCity(e.target.value)}
                placeholder="City"
                className="px-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white"
              />
            </div>
            <textarea
              rows={3}
              required
              value={newRestDesc}
              onChange={(e) => setNewRestDesc(e.target.value)}
              placeholder="Kitchen description & signature specialties..."
              className="w-full px-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white"
            />
            <select
              value={newRestImage}
              onChange={(e) => setNewRestImage(e.target.value)}
              className="w-full px-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white"
            >
              {IMAGE_CHOICES.map((c) => (
                <option key={c.url} value={c.url}>
                  Cover Photo: {c.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="w-full py-3 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-xl"
            >
              Launch Restaurant on FOODPLATE
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header & Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-zinc-800">
        <div>
          <div className="text-xs font-medium text-red-400">Restaurant Owner Console</div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
            {activeRestaurant?.name}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {ownedRestaurants.length > 1 && (
            <select
              value={activeRestaurant?.id || ''}
              onChange={(e) => setSelectedRestaurantId(e.target.value)}
              className="px-3.5 py-2 bg-[#141418] border border-zinc-800 rounded-xl text-xs font-medium text-white"
            >
              {ownedRestaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}

          {activeRestaurant && (
            <button
              type="button"
              onClick={handleToggleRestaurantOpen}
              className={`px-4 py-2 text-xs font-semibold rounded-xl border transition-colors ${
                activeRestaurant.isOpen
                  ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                  : 'bg-red-950/50 border-red-700/60 text-red-300'
              }`}
            >
              Status: {activeRestaurant.isOpen ? 'Accepting Orders' : 'Closed'}
            </button>
          )}
        </div>
      </div>

      {/* Real-Time KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Active Kitchen Queue</div>
          <div className="font-mono text-2xl font-bold text-red-400 mt-1">{stats.pendingCount}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Total Orders</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">{stats.totalOrders}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Delivered Orders</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">{stats.completedCount}</div>
        </div>
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-4">
          <div className="text-xs text-zinc-400">Gross Revenue</div>
          <div className="font-mono text-2xl font-bold text-white mt-1">₹{stats.revenue.toFixed(0)}</div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-zinc-800 pb-3">
        {(
          [
            { id: 'orders', label: `Live Orders (${activeOrders.length})` },
            { id: 'menu', label: `Menu Items (${restaurantMenu.length})` },
            { id: 'profile', label: 'Kitchen Profile' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              tab === t.id ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white bg-[#141418]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Live Incoming Orders */}
      {tab === 'orders' && (
        <div className="space-y-4">
          {activeOrders.length === 0 ? (
            <div className="bg-[#141418] border border-zinc-800 rounded-xl p-10 text-center text-sm text-zinc-400">
              No orders received yet for {activeRestaurant?.name}. New customer orders appear here in real time.
            </div>
          ) : (
            activeOrders.map((order) => (
              <div key={order.id} className="bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-mono">
                      <span className="text-red-400 font-bold">#{order.orderNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-zinc-200">{order.status.replace(/_/g, ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-zinc-400">₹{order.finalAmount.toFixed(2)}</span>
                    </div>
                    <div className="text-sm font-semibold text-white mt-1">
                      {order.customerName} · {order.deliveryAddress.city}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {order.status === 'PLACED' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            transitionOrderStatus({
                              order,
                              nextStatus: 'ACCEPTED',
                              actorRole: user.role,
                              note: 'Order accepted by restaurant kitchen',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Accept Order
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            transitionOrderStatus({
                              order,
                              nextStatus: 'REJECTED',
                              actorRole: user.role,
                              note: 'Order rejected by restaurant kitchen',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-950 border border-red-700 text-red-300 hover:bg-red-900 text-xs font-semibold rounded-lg"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </>
                    )}

                    {order.status === 'ACCEPTED' && (
                      <button
                        type="button"
                        onClick={() =>
                          transitionOrderStatus({
                            order,
                            nextStatus: 'PREPARING',
                            actorRole: user.role,
                            note: 'Chefs have started preparing your dishes',
                          })
                        }
                        className="px-3.5 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
                      >
                        Start Preparing
                      </button>
                    )}

                    {order.status === 'PREPARING' && (
                      <button
                        type="button"
                        onClick={() =>
                          transitionOrderStatus({
                            order,
                            nextStatus: 'READY_FOR_PICKUP',
                            actorRole: user.role,
                            note: 'Order packed and ready for delivery pickup',
                          })
                        }
                        className="px-3.5 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
                      >
                        Mark Ready for Pickup
                      </button>
                    )}

                    {['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(order.status) && (
                      <div className="inline-flex items-center gap-2">
                        <Truck className="w-4 h-4 text-zinc-400" />
                        <select
                          value={order.deliveryPartnerId || ''}
                          onChange={(e) => handleAssignPartner(order, e.target.value)}
                          className="px-3 py-2 bg-[#09090B] border border-zinc-700 rounded-lg text-xs text-white"
                        >
                          <option value="">Assign Delivery Partner...</option>
                          {partners.map((p) => (
                            <option key={p.uid} value={p.uid}>
                              {p.name} ({p.zone} · {p.isAvailable ? 'Online' : 'Busy'})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-zinc-300 bg-[#09090B] border border-zinc-800/80 rounded-lg p-3">
                  <div>
                    <span className="text-zinc-500 block mb-1">Items</span>
                    {order.items.map((i, idx) => (
                      <div key={idx}>
                        {i.name} × {i.quantity}
                      </div>
                    ))}
                  </div>
                  <div>
                    <span className="text-zinc-500 block mb-1">Assigned Partner</span>
                    <div>{order.deliveryPartnerName || 'Unassigned'}</div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 2: Menu CRUD */}
      {tab === 'menu' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveDish}
            className="lg:col-span-4 bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-3.5 h-fit"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-white">
                {editingDishId ? 'Edit Dish' : 'Add New Dish'}
              </h3>
              {editingDishId && (
                <button type="button" onClick={resetDishForm} className="text-xs text-zinc-400 hover:text-white">
                  Cancel
                </button>
              )}
            </div>

            <input
              type="text"
              required
              value={dishName}
              onChange={(e) => setDishName(e.target.value)}
              placeholder="Dish Name"
              className="w-full px-3.5 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
            />
            <textarea
              rows={2}
              required
              value={dishDesc}
              onChange={(e) => setDishDesc(e.target.value)}
              placeholder="Short appetizing description..."
              className="w-full px-3.5 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                required
                min={1}
                value={dishPrice}
                onChange={(e) => setDishPrice(e.target.value)}
                placeholder="Price (INR)"
                className="px-3.5 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white font-mono"
              />
              <input
                type="text"
                required
                value={dishCategory}
                onChange={(e) => setDishCategory(e.target.value)}
                placeholder="Category"
                className="px-3.5 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={dishIsVeg ? 'VEG' : 'NON_VEG'}
                onChange={(e) => setDishIsVeg(e.target.value === 'VEG')}
                className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
              >
                <option value="VEG">Vegetarian</option>
                <option value="NON_VEG">Non-Vegetarian</option>
              </select>
              <select
                value={dishSpice}
                onChange={(e) => setDishSpice(e.target.value as 'MILD' | 'MEDIUM' | 'HOT')}
                className="px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
              >
                <option value="MILD">Mild</option>
                <option value="MEDIUM">Medium</option>
                <option value="HOT">Hot</option>
              </select>
            </div>

            <select
              value={dishImage}
              onChange={(e) => setDishImage(e.target.value)}
              className="w-full px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-white"
            >
              {IMAGE_CHOICES.map((c) => (
                <option key={c.url} value={c.url}>
                  Dish Photo: {c.label}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={dishAvailable}
                onChange={(e) => setDishAvailable(e.target.checked)}
                className="accent-red-600"
              />
              Available for ordering
            </label>

            <button
              type="submit"
              disabled={savingDish}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              {savingDish ? 'Saving...' : editingDishId ? 'Update Dish' : 'Add Dish to Menu'}
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {restaurantMenu.map((item) => (
              <div
                key={item.id}
                className="bg-[#141418] border border-zinc-800 rounded-xl p-4 flex items-center justify-between gap-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <span>{item.isVeg ? 'Veg' : 'Non-Veg'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className={item.isAvailable ? 'text-emerald-400' : 'text-red-400'}>
                      {item.isAvailable ? 'In Stock' : 'Out of Stock'}
                    </span>
                  </div>
                  <div className="font-display text-sm font-semibold text-white mt-0.5">{item.name}</div>
                  <div className="font-mono text-xs text-zinc-300 mt-0.5">₹{item.price}</div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleDishAvailability(item)}
                    className="px-2.5 py-1.5 bg-[#09090B] border border-zinc-800 rounded-lg text-xs text-zinc-300 hover:text-white"
                  >
                    {item.isAvailable ? 'Pause' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditDish(item)}
                    aria-label="Edit dish"
                    className="p-2 bg-[#09090B] border border-zinc-800 rounded-lg text-zinc-300 hover:text-white"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDish(item.id)}
                    aria-label="Delete dish"
                    className="p-2 bg-[#09090B] border border-zinc-800 rounded-lg text-zinc-400 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 3: Kitchen Profile */}
      {tab === 'profile' && activeRestaurant && (
        <div className="bg-[#141418] border border-zinc-800 rounded-xl p-6 max-w-2xl space-y-3 text-sm">
          <h3 className="font-display text-lg font-bold text-white">Kitchen Profile</h3>
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <span className="text-zinc-500">Restaurant ID</span>
              <div className="font-mono text-zinc-200 mt-0.5">{activeRestaurant.id}</div>
            </div>
            <div>
              <span className="text-zinc-500">Cuisine</span>
              <div className="text-zinc-200 mt-0.5">{activeRestaurant.cuisine}</div>
            </div>
            <div>
              <span className="text-zinc-500">Location</span>
              <div className="text-zinc-200 mt-0.5">
                {activeRestaurant.area}, {activeRestaurant.city}
              </div>
            </div>
            <div>
              <span className="text-zinc-500">Delivery Fee / Min Order</span>
              <div className="font-mono text-zinc-200 mt-0.5">
                ₹{activeRestaurant.deliveryFee} / ₹{activeRestaurant.minOrderAmount}
              </div>
            </div>
          </div>
          <p className="text-xs text-zinc-400 pt-2">{activeRestaurant.description}</p>
        </div>
      )}
    </div>
  );
}
