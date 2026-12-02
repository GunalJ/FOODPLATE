import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut } from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Heart,
  LogOut,
  MapPin,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  User as UserIcon,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthModal } from './components/AuthModal';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer';
import { DeliveryPartnerDashboard } from './components/DeliveryPartnerDashboard';
import { DishVisual } from './components/DishVisual';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OrderTrackingView } from './components/OrderTrackingView';
import { RestaurantDetailView } from './components/RestaurantDetailView';
import { RestaurantOwnerDashboard } from './components/RestaurantOwnerDashboard';
import {
  GENERATED_IMAGES,
  SEED_CATEGORIES,
  SEED_COUPONS,
  SEED_RESTAURANTS,
} from './data/seedCatalog';
import { auth, db, handleFirestoreError, OperationType, testConnection } from './lib/firebase';
import { isCatalogSeeded, seedCatalogToFirestore } from './lib/seedService';
import type {
  CartItem,
  Category,
  Coupon,
  FoodItem,
  Restaurant,
  UserProfile,
  UserRole,
} from './types/foodplate';

type ActiveView = 'explore' | 'restaurant' | 'orders' | 'owner' | 'delivery' | 'admin';

const ADMIN_EMAILS = ['gunaljayaprakash21@gmail.com', 'krithika08282008@gmail.com'];
const CITIES = ['All Cities', 'Chennai', 'Bengaluru', 'Mumbai', 'Hyderabad', 'Delhi', 'Pune', 'Kochi'];

function buildLocalFallbackRestaurants(): Restaurant[] {
  return SEED_RESTAURANTS.map((r) => ({
    id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    categories: r.categories,
    description: r.description,
    imageUrl: r.imageUrl,
    rating: r.rating,
    reviewCount: r.reviewCount,
    deliveryTimeMins: r.deliveryTimeMins,
    deliveryFee: r.deliveryFee,
    minOrderAmount: r.minOrderAmount,
    isOpen: true,
    isVegOnly: r.isVegOnly,
    isDemo: true,
    city: r.city,
    area: r.area,
    ownerId: 'demo-seed',
    promoText: r.promoText,
  }));
}

function buildLocalFallbackItems(): FoodItem[] {
  const list: FoodItem[] = [];
  for (const r of SEED_RESTAURANTS) {
    for (const item of r.items) {
      list.push({
        id: item.id,
        restaurantId: r.id,
        ownerId: 'demo-seed',
        name: item.name,
        description: item.description,
        price: item.price,
        isVeg: item.isVeg,
        category: item.category,
        imageUrl: item.imageUrl || r.imageUrl,
        isAvailable: true,
        isBestseller: item.isBestseller,
        spiceLevel: item.spiceLevel,
      });
    }
  }
  return list;
}

function FoodplateApp() {
  const [view, setView] = useState<ActiveView>('explore');
  const [selectedRestaurantId, setSelectedRestaurantId] = useState<string | null>(null);

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Live Firestore Collections
  const [dbRestaurants, setDbRestaurants] = useState<Restaurant[]>([]);
  const [dbFoodItems, setDbFoodItems] = useState<FoodItem[]>([]);
  const [dbCategories, setDbCategories] = useState<Category[]>([]);
  const [dbCoupons, setDbCoupons] = useState<Coupon[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [seedingNow, setSeedingNow] = useState(false);

  // Storefront Search & Filters
  const [selectedCity, setSelectedCity] = useState('All Cities');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [vegOnly, setVegOnly] = useState(false);
  const [priceBracket, setPriceBracket] = useState<'ALL' | 'UNDER_200' | '200_400'>('ALL');
  const [minRating45, setMinRating45] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'recommended' | 'rating' | 'deliveryTime' | 'deliveryFee'>('recommended');

  // Persistent Cart & Recently Viewed
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('foodplate_cart');
      return saved ? (JSON.parse(saved) as CartItem[]) : [];
    } catch {
      return [];
    }
  });
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [pendingSwitchItem, setPendingSwitchItem] = useState<{ item: FoodItem; restaurant: Restaurant } | null>(null);

  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('foodplate_recent_restaurants');
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [toast, setToast] = useState<string | null>(null);
  const [orderConfirmation, setOrderConfirmation] = useState<{
    orderId: string;
    orderNumber: string;
    emailStatus: string;
  } | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 4000);
  }

  useEffect(() => {
    localStorage.setItem('foodplate_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    localStorage.setItem('foodplate_recent_restaurants', JSON.stringify(recentIds));
  }, [recentIds]);

  // Initial Firestore connectivity verification + public catalog listeners
  useEffect(() => {
    testConnection();

    const uRest = onSnapshot(
      collection(db, 'restaurants'),
      (snap) => {
        setDbRestaurants(snap.docs.map((d) => d.data() as Restaurant));
        setLoadingCatalog(false);
      },
      () => setLoadingCatalog(false)
    );

    const uItems = onSnapshot(
      collection(db, 'food_items'),
      (snap) => setDbFoodItems(snap.docs.map((d) => d.data() as FoodItem)),
      () => {}
    );

    const uCats = onSnapshot(
      collection(db, 'categories'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Category);
        list.sort((a, b) => a.sortOrder - b.sortOrder);
        setDbCategories(list);
      },
      () => {}
    );

    const uCoupons = onSnapshot(
      collection(db, 'coupons'),
      (snap) => setDbCoupons(snap.docs.map((d) => d.data() as Coupon)),
      () => {}
    );

    return () => {
      uRest();
      uItems();
      uCats();
      uCoupons();
    };
  }, []);

  // Auth State & User Profile Sync + Auto-Seed for Bootstrapped Admin
  useEffect(() => {
    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      if (!fbUser) {
        setUserProfile(null);
        setAuthReady(true);
        return;
      }

      const email = (fbUser.email || '').toLowerCase();
      const isAdminEmail = fbUser.emailVerified && ADMIN_EMAILS.includes(email);

      if (fbUser.emailVerified) {
        const userRef = doc(db, 'users', fbUser.uid);
        try {
          const snap = await getDoc(userRef);
          if (!snap.exists()) {
            const defaultRole: UserRole = isAdminEmail ? 'ADMIN' : 'CUSTOMER';
            await setDoc(userRef, {
              uid: fbUser.uid,
              name: fbUser.displayName || email.split('@')[0] || 'FOODPLATE Member',
              email: fbUser.email || '',
              phone: '',
              role: defaultRole,
              favoriteRestaurants: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else if (isAdminEmail && snap.data()?.role !== 'ADMIN') {
            await updateDoc(userRef, { role: 'ADMIN', updatedAt: serverTimestamp() });
          }

          if (isAdminEmail) {
            const seeded = await isCatalogSeeded();
            if (!seeded) {
              setSeedingNow(true);
              await seedCatalogToFirestore(fbUser.uid);
              setSeedingNow(false);
              showToast('20 demo restaurants & 160 dishes seeded into Cloud Firestore.');
            }
          }
        } catch {
          // handled by snapshot listener or UI banner
        }
      }

      unsubProfile = onSnapshot(
        doc(db, 'users', fbUser.uid),
        (snap) => {
          if (snap.exists()) {
            setUserProfile(snap.data() as UserProfile);
          } else {
            setUserProfile({
              uid: fbUser.uid,
              name: fbUser.displayName || fbUser.email || 'Member',
              email: fbUser.email || '',
              role: isAdminEmail ? 'ADMIN' : 'CUSTOMER',
              favoriteRestaurants: [],
            });
          }
          setAuthReady(true);
        },
        () => setAuthReady(true)
      );
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const isDatabaseSeeded = dbRestaurants.length >= 1;
  const restaurants = useMemo(
    () => (dbRestaurants.length > 0 ? dbRestaurants : buildLocalFallbackRestaurants()),
    [dbRestaurants]
  );
  const foodItems = useMemo(
    () => (dbFoodItems.length > 0 ? dbFoodItems : buildLocalFallbackItems()),
    [dbFoodItems]
  );
  const categories = useMemo(
    () => (dbCategories.length > 0 ? dbCategories : SEED_CATEGORIES),
    [dbCategories]
  );
  const coupons = useMemo(
    () => (dbCoupons.length > 0 ? dbCoupons : (SEED_COUPONS as Coupon[])),
    [dbCoupons]
  );

  const selectedRestaurant = useMemo(
    () => restaurants.find((r) => r.id === selectedRestaurantId) || null,
    [restaurants, selectedRestaurantId]
  );

  const selectedRestaurantMenu = useMemo(
    () => foodItems.filter((f) => f.restaurantId === selectedRestaurantId),
    [foodItems, selectedRestaurantId]
  );

  // Filtered Restaurants & Dishes
  const filteredRestaurants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const favSet = new Set(userProfile?.favoriteRestaurants || []);

    const list = restaurants.filter((r) => {
      if (selectedCity !== 'All Cities' && r.city !== selectedCity) return false;
      if (vegOnly && !r.isVegOnly) {
        // Also check if restaurant has veg dishes when Pure Veg is toggled
        const hasVegDishes = foodItems.some((f) => f.restaurantId === r.id && f.isVeg);
        if (!hasVegDishes) return false;
      }
      if (minRating45 && r.rating < 4.5) return false;
      if (favoritesOnly && !favSet.has(r.id)) return false;

      if (selectedCategory !== 'ALL') {
        const matchesCat =
          r.cuisine === selectedCategory ||
          r.categories?.includes(selectedCategory) ||
          foodItems.some((f) => f.restaurantId === r.id && f.category === selectedCategory);
        if (!matchesCat) return false;
      }

      if (priceBracket !== 'ALL') {
        const rItems = foodItems.filter((f) => f.restaurantId === r.id);
        if (priceBracket === 'UNDER_200' && !rItems.some((i) => i.price <= 200)) return false;
        if (priceBracket === '200_400' && !rItems.some((i) => i.price >= 200 && i.price <= 400)) return false;
      }

      if (q) {
        const nameMatch = r.name.toLowerCase().includes(q);
        const cuisineMatch = r.cuisine.toLowerCase().includes(q) || (r.area || '').toLowerCase().includes(q);
        const dishMatch = foodItems.some(
          (f) => f.restaurantId === r.id && f.name.toLowerCase().includes(q)
        );
        if (!nameMatch && !cuisineMatch && !dishMatch) return false;
      }

      return true;
    });

    if (sortBy === 'rating') list.sort((a, b) => b.rating - a.rating);
    else if (sortBy === 'deliveryTime') list.sort((a, b) => a.deliveryTimeMins - b.deliveryTimeMins);
    else if (sortBy === 'deliveryFee') list.sort((a, b) => a.deliveryFee - b.deliveryFee);

    return list;
  }, [
    restaurants,
    foodItems,
    selectedCity,
    vegOnly,
    minRating45,
    favoritesOnly,
    selectedCategory,
    priceBracket,
    searchQuery,
    sortBy,
    userProfile,
  ]);

  const matchingDishes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q && selectedCategory === 'ALL') return [];
    return foodItems
      .filter((item) => {
        if (vegOnly && !item.isVeg) return false;
        if (selectedCategory !== 'ALL' && item.category !== selectedCategory) return false;
        if (priceBracket === 'UNDER_200' && item.price > 200) return false;
        if (priceBracket === '200_400' && (item.price < 200 || item.price > 400)) return false;
        if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) return false;
        return true;
      })
      .slice(0, 8);
  }, [foodItems, searchQuery, selectedCategory, vegOnly, priceBracket]);

  const recentRestaurants = useMemo(() => {
    return recentIds
      .map((id) => restaurants.find((r) => r.id === id))
      .filter((r): r is Restaurant => Boolean(r))
      .slice(0, 4);
  }, [recentIds, restaurants]);

  function openRestaurant(restaurantId: string) {
    setSelectedRestaurantId(restaurantId);
    setView('restaurant');
    setRecentIds((prev) => [restaurantId, ...prev.filter((id) => id !== restaurantId)].slice(0, 6));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function addItemToCart(item: FoodItem, restaurantObj?: Restaurant) {
    const rest = restaurantObj || restaurants.find((r) => r.id === item.restaurantId);
    if (!rest) return;

    if (cart.length > 0 && cart[0].restaurantId !== item.restaurantId) {
      setPendingSwitchItem({ item, restaurant: rest });
      return;
    }

    setCart((prev) => {
      const existingIdx = prev.findIndex((c) => c.foodItemId === item.id);
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = { ...updated[existingIdx], quantity: updated[existingIdx].quantity + 1 };
        return updated;
      }
      return [
        ...prev,
        {
          foodItemId: item.id,
          restaurantId: rest.id,
          restaurantName: rest.name,
          name: item.name,
          price: item.price,
          quantity: 1,
          isVeg: item.isVeg,
          category: item.category,
          imageUrl: item.imageUrl,
        },
      ];
    });
    showToast(`Added ${item.name} to bag`);
  }

  function updateCartQty(foodItemId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((c) => (c.foodItemId === foodItemId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0)
    );
  }

  async function toggleFavoriteRestaurant(restaurantId: string) {
    if (!userProfile || !firebaseUser) {
      setAuthModalOpen(true);
      return;
    }
    const current = userProfile.favoriteRestaurants || [];
    const next = current.includes(restaurantId)
      ? current.filter((id) => id !== restaurantId)
      : [...current, restaurantId];
    try {
      await updateDoc(doc(db, 'users', userProfile.uid), {
        favoriteRestaurants: next,
        updatedAt: serverTimestamp(),
      });
      showToast(current.includes(restaurantId) ? 'Removed from favorites' : 'Saved to favorite kitchens');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userProfile.uid}`);
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    setView('explore');
    showToast('Signed out of FOODPLATE.');
  }

  const cartItemCount = useMemo(() => cart.reduce((sum, c) => sum + c.quantity, 0), [cart]);

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#09090B]/95 backdrop-blur-md border-b border-zinc-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setView('explore');
              setSelectedRestaurantId(null);
            }}
            className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            FOOD<span className="text-red-500">PLATE</span>
          </button>

          {/* Zone 2: Concise Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <button
              type="button"
              onClick={() => setView('explore')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                view === 'explore' || view === 'restaurant' ? 'text-white underline decoration-red-500 underline-offset-8' : ''
              }`}
            >
              Explore
            </button>
            <button
              type="button"
              onClick={() => setView('orders')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                view === 'orders' ? 'text-white underline decoration-red-500 underline-offset-8' : ''
              }`}
            >
              Orders
            </button>
            <button
              type="button"
              onClick={() => setView('owner')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                view === 'owner' ? 'text-white underline decoration-red-500 underline-offset-8' : ''
              }`}
            >
              Kitchens
            </button>
            <button
              type="button"
              onClick={() => setView('delivery')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                view === 'delivery' ? 'text-white underline decoration-red-500 underline-offset-8' : ''
              }`}
            >
              Delivery
            </button>
            <button
              type="button"
              onClick={() => setView('admin')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                view === 'admin' ? 'text-white underline decoration-red-500 underline-offset-8' : ''
              }`}
            >
              Admin
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            {cartItemCount > 0 || firebaseUser ? (
              <button
                type="button"
                onClick={() => setCartDrawerOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                Bag ({cartItemCount})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Bottom-Compact Workspace Switcher */}
      <div className="md:hidden border-b border-zinc-800 bg-[#141418] px-4 py-2 flex items-center gap-2 overflow-x-auto">
        {(
          [
            { id: 'explore', label: 'Explore' },
            { id: 'orders', label: 'Orders' },
            { id: 'owner', label: 'Kitchens' },
            { id: 'delivery', label: 'Delivery' },
            { id: 'admin', label: 'Admin' },
          ] as const
        ).map((navItem) => (
          <button
            key={navItem.id}
            type="button"
            onClick={() => setView(navItem.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 ${
              view === navItem.id ? 'bg-red-600 text-white' : 'text-zinc-400'
            }`}
          >
            {navItem.label}
          </button>
        ))}
      </div>

      {/* Email Verification Prompt Banner (for Email/Password accounts before clicking email link) */}
      {firebaseUser && !firebaseUser.emailVerified && (
        <div className="bg-red-950/70 border-b border-red-800/70 px-4 py-2.5 text-xs text-red-100">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <span>
              Email verification required for {firebaseUser.email} to place orders and save addresses.
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={async () => {
                  await sendEmailVerification(firebaseUser);
                  showToast('Verification email resent.');
                }}
                className="underline font-semibold hover:text-white"
              >
                Resend Verification
              </button>
              <button
                type="button"
                onClick={async () => {
                  await firebaseUser.reload();
                  if (auth.currentUser?.emailVerified) {
                    window.location.reload();
                  } else {
                    showToast('Still unverified — check your inbox or sign in with Google.');
                  }
                }}
                className="px-2.5 py-1 bg-red-600 rounded text-white font-semibold"
              >
                Refresh Status
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Account Bar on Non-Explore Workspaces */}
      {view !== 'explore' && firebaseUser && (
        <div className="bg-[#141418] border-b border-zinc-800/80 px-4 sm:px-6 py-2">
          <div className="max-w-7xl mx-auto flex items-center justify-between text-xs">
            <span className="text-zinc-400">
              Signed in as <span className="text-white font-medium">{userProfile?.name || firebaseUser.email}</span> ({userProfile?.role || 'CUSTOMER'})
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-red-400 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1">
        {view === 'explore' && (
          <div>
            {/* Editorial Crimson-Obsidian Hero */}
            <section className="relative border-b border-zinc-800/80 overflow-hidden">
              <div className="absolute inset-0">
                <img
                  src={GENERATED_IMAGES.HERO}
                  alt="FOODPLATE culinary feast"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover opacity-55"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#09090B] via-[#09090B]/90 to-[#09090B]/45" />
              </div>

              <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-8">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                  <div className="max-w-2xl space-y-4">
                    <div className="text-xs font-medium text-red-400 tracking-wide">
                      20 Curated Kitchens · 160+ Signature Dishes · Real-Time Tracking
                    </div>
                    <h1 className="font-display text-4xl sm:text-5xl font-extrabold text-white tracking-tight leading-[1.08]">
                      Your Cravings, Delivered Fresh.
                    </h1>
                    <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-xl">
                      Order wood-fired pizzas, charcoal biryanis, crisp South Indian roasts, and molten desserts with live kitchen-to-doorstep tracking.
                    </p>
                  </div>

                  {/* Account Bar inside Hero */}
                  <div className="flex flex-wrap items-center gap-3">
                    {firebaseUser ? (
                      <div className="flex items-center gap-3 bg-[#141418]/90 border border-zinc-800 rounded-xl px-4 py-2.5">
                        <UserIcon className="w-4 h-4 text-red-500" />
                        <div className="text-xs">
                          <div className="font-semibold text-white">{userProfile?.name || firebaseUser.displayName || 'Member'}</div>
                          <div className="text-zinc-400">{userProfile?.role || 'CUSTOMER'}</div>
                        </div>
                        <button
                          type="button"
                          onClick={handleSignOut}
                          aria-label="Sign out"
                          className="ml-2 p-1.5 text-zinc-400 hover:text-red-400 transition-colors"
                        >
                          <LogOut className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAuthModalOpen(true)}
                        className="inline-flex items-center gap-2 px-5 py-3 bg-white hover:bg-zinc-100 text-zinc-950 text-xs font-bold rounded-xl transition-colors"
                      >
                        Sign In / Register
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Location Selector + Unified Search Bar */}
                <div className="bg-[#141418]/95 border border-zinc-800 rounded-2xl p-2 flex flex-col md:flex-row gap-2 max-w-4xl">
                  <div className="flex items-center gap-2 px-3 py-2 bg-[#09090B] border border-zinc-800 rounded-xl md:w-52 shrink-0">
                    <MapPin className="w-4 h-4 text-red-500 shrink-0" />
                    <select
                      value={selectedCity}
                      onChange={(e) => setSelectedCity(e.target.value)}
                      aria-label="Select city"
                      className="w-full bg-transparent text-xs font-medium text-white focus:outline-none"
                    >
                      {CITIES.map((city) => (
                        <option key={city} value={city} className="bg-[#141418]">
                          {city}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search restaurants, biryani, masala dosa, burger, pizza..."
                      className="w-full pl-10 pr-4 py-2.5 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Promo Offer Strip */}
                <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
                  <span className="inline-flex items-center gap-1.5 text-red-400 font-semibold">
                    <Sparkles className="w-3.5 h-3.5" />
                    Active Offers:
                  </span>
                  <span className="font-mono text-zinc-200">WELCOME50 (50% off up to ₹120)</span>
                  <span aria-hidden="true" className="text-zinc-600">·</span>
                  <span className="font-mono text-zinc-200">CRIMSON100 (Flat ₹100 off ₹499+)</span>
                </div>
              </div>
            </section>

            {/* Database Seeding Status Callout (shown only to Admin or while actively seeding) */}
            {authReady && !loadingCatalog && !isDatabaseSeeded && (seedingNow || userProfile?.role === 'ADMIN') && (
              <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-6">
                <div className="bg-[#141418] border border-red-800/60 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <span className="text-zinc-300">
                    {seedingNow
                      ? 'Seeding 20 demo restaurants and 160 food items to Cloud Firestore...'
                      : 'Admin: Click to persist all 20 demo restaurants & 160 dishes to Cloud Firestore.'}
                  </span>
                  {userProfile?.role === 'ADMIN' && (
                    <button
                      type="button"
                      onClick={() => seedCatalogToFirestore(userProfile.uid).then(() => showToast('Seeded Firestore catalog!'))}
                      className="px-3.5 py-2 bg-red-600 text-white font-semibold rounded-lg whitespace-nowrap"
                    >
                      Seed Firestore Now
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-10">
              {/* 12 Food Categories + Filter Controls */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 overflow-x-auto pb-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('ALL')}
                    className={`px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      selectedCategory === 'ALL'
                        ? 'bg-red-600 border-red-500 text-white'
                        : 'bg-[#141418] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    All Cuisines
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.name)}
                      className={`px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        selectedCategory === cat.name
                          ? 'bg-red-600 border-red-500 text-white'
                          : 'bg-[#141418] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>

                {/* Secondary Filter & Sort Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 mr-1">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Filters:
                    </span>
                    <button
                      type="button"
                      onClick={() => setVegOnly((v) => !v)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        vegOnly
                          ? 'bg-emerald-950/60 border-emerald-600 text-emerald-300'
                          : 'bg-[#141418] border-zinc-800 text-zinc-300'
                      }`}
                    >
                      Pure Veg
                    </button>
                    <button
                      type="button"
                      onClick={() => setMinRating45((v) => !v)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        minRating45
                          ? 'bg-red-600/20 border-red-500 text-red-300'
                          : 'bg-[#141418] border-zinc-800 text-zinc-300'
                      }`}
                    >
                      Rating 4.5+
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPriceBracket((p) =>
                          p === 'ALL' ? 'UNDER_200' : p === 'UNDER_200' ? '200_400' : 'ALL'
                        )
                      }
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        priceBracket !== 'ALL'
                          ? 'bg-red-600/20 border-red-500 text-red-300'
                          : 'bg-[#141418] border-zinc-800 text-zinc-300'
                      }`}
                    >
                      {priceBracket === 'ALL'
                        ? 'Any Price'
                        : priceBracket === 'UNDER_200'
                          ? 'Dishes Under ₹200'
                          : 'Dishes ₹200–₹400'}
                    </button>
                    {userProfile && (
                      <button
                        type="button"
                        onClick={() => setFavoritesOnly((v) => !v)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          favoritesOnly
                            ? 'bg-red-600/20 border-red-500 text-red-300'
                            : 'bg-[#141418] border-zinc-800 text-zinc-300'
                        }`}
                      >
                        Favorites Only
                      </button>
                    )}
                  </div>

                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                    aria-label="Sort restaurants"
                    className="px-3 py-1.5 bg-[#141418] border border-zinc-800 rounded-lg text-xs font-medium text-zinc-200"
                  >
                    <option value="recommended">Sort: Recommended</option>
                    <option value="rating">Sort: Highest Rated</option>
                    <option value="deliveryTime">Sort: Fastest Delivery</option>
                    <option value="deliveryFee">Sort: Lowest Delivery Fee</option>
                  </select>
                </div>
              </div>

              {/* Matching Dishes Spotlight when searching/filtering */}
              {matchingDishes.length > 0 && (
                <section className="space-y-4">
                  <h2 className="font-display text-xl font-bold text-white">Matching Dishes</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {matchingDishes.map((dish) => {
                      const rest = restaurants.find((r) => r.id === dish.restaurantId);
                      return (
                        <div
                          key={dish.id}
                          className="bg-[#141418] border border-zinc-800 rounded-xl p-4 flex flex-col justify-between space-y-3"
                        >
                          <div className="space-y-1">
                            <div className="text-[11px] text-red-400 font-medium truncate">
                              {rest?.name || 'Kitchen'} · {dish.isVeg ? 'Veg' : 'Non-Veg'}
                            </div>
                            <h3 className="font-display text-sm font-bold text-white line-clamp-1">{dish.name}</h3>
                            <p className="text-xs text-zinc-400 line-clamp-2">{dish.description}</p>
                          </div>
                          <div className="flex items-center justify-between pt-2 border-t border-zinc-800/80">
                            <span className="font-mono text-sm font-semibold text-white">₹{dish.price}</span>
                            <div className="flex items-center gap-2">
                              {rest && (
                                <button
                                  type="button"
                                  onClick={() => openRestaurant(rest.id)}
                                  className="text-xs text-zinc-400 hover:text-white"
                                >
                                  Menu
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => addItemToCart(dish, rest)}
                                className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
                              >
                                Add
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Recently Viewed Restaurants */}
              {recentRestaurants.length > 0 && !searchQuery && selectedCategory === 'ALL' && (
                <section className="space-y-4">
                  <h2 className="font-display text-xl font-bold text-white">Recently Viewed</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {recentRestaurants.map((r) => (
                      <div
                        key={`recent_${r.id}`}
                        onClick={() => openRestaurant(r.id)}
                        className="bg-[#141418] border border-zinc-800 rounded-xl p-4 cursor-pointer hover:border-red-500/60 transition-colors flex items-center gap-3.5"
                      >
                        <div className="w-14 h-14 rounded-lg overflow-hidden shrink-0 border border-zinc-800">
                          <DishVisual src={r.imageUrl} alt={r.name} className="w-full h-full object-cover" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-sm font-bold text-white truncate">{r.name}</div>
                          <div className="text-xs text-zinc-400 mt-0.5">
                            {r.rating.toFixed(1)} ★ · {r.deliveryTimeMins}m
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* All 20+ Restaurants Directory */}
              <section className="space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-white">
                      {selectedCategory === 'ALL' ? 'Curated Kitchens' : `${selectedCategory} Kitchens`} (
                      {filteredRestaurants.length})
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Sample demo kitchens stored in Cloud Firestore with 8+ unique dishes per restaurant.
                    </p>
                  </div>
                </div>

                {filteredRestaurants.length === 0 ? (
                  <div className="bg-[#141418] border border-zinc-800 rounded-2xl p-12 text-center space-y-3">
                    <p className="text-base font-semibold text-white">No kitchens match your current filters</p>
                    <p className="text-xs text-zinc-400">Try switching city to "All Cities" or clearing your search query.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCity('All Cities');
                        setSelectedCategory('ALL');
                        setSearchQuery('');
                        setVegOnly(false);
                        setPriceBracket('ALL');
                        setMinRating45(false);
                        setFavoritesOnly(false);
                      }}
                      className="px-4 py-2 bg-red-600 text-white text-xs font-semibold rounded-lg"
                    >
                      Reset All Filters
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {filteredRestaurants.map((rest) => {
                      const isFav = Boolean(userProfile?.favoriteRestaurants?.includes(rest.id));
                      return (
                        <article
                          key={rest.id}
                          onClick={() => openRestaurant(rest.id)}
                          className="group bg-[#141418] border border-zinc-800 hover:border-red-600/60 rounded-2xl overflow-hidden cursor-pointer transition-all duration-200 hover:-translate-y-0.5 flex flex-col"
                        >
                          <div className="relative h-48 overflow-hidden">
                            <DishVisual
                              src={rest.imageUrl}
                              alt={rest.name}
                              label={rest.name}
                              className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleFavoriteRestaurant(rest.id);
                              }}
                              aria-label={`Favorite ${rest.name}`}
                              className="absolute top-3 right-3 p-2 rounded-lg bg-black/60 border border-white/10 text-zinc-200 hover:text-red-400 transition-colors"
                            >
                              <Heart className={`w-4 h-4 ${isFav ? 'fill-red-500 text-red-500' : ''}`} />
                            </button>

                            {rest.promoText && (
                              <div className="absolute bottom-3 left-4 text-xs font-semibold text-red-300 tracking-wide">
                                {rest.promoText}
                              </div>
                            )}
                          </div>

                          <div className="p-5 flex-1 flex flex-col justify-between space-y-3">
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <h3 className="font-display text-lg font-bold text-white truncate">{rest.name}</h3>
                                <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-white shrink-0">
                                  <Star className="w-3.5 h-3.5 fill-red-500 text-red-500" />
                                  {rest.rating.toFixed(1)}
                                </span>
                              </div>

                              {/* Clean unboxed metadata with typographic separators */}
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400 mt-1">
                                <span className="text-red-400 font-medium">{rest.cuisine}</span>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <Clock className="w-3 h-3" />
                                  {rest.deliveryTimeMins}m
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">₹{rest.deliveryFee} delivery</span>
                              </div>

                              <p className="text-xs text-zinc-400 mt-2.5 line-clamp-2 leading-relaxed">
                                {rest.description}
                              </p>
                            </div>

                            <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between text-xs text-zinc-500">
                              <span>
                                {rest.area || 'Central'}, {rest.city || 'India'}
                              </span>
                              <span className="text-red-400 font-semibold group-hover:translate-x-0.5 transition-transform">
                                View Menu →
                              </span>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {view === 'restaurant' && selectedRestaurant && (
          <RestaurantDetailView
            restaurant={selectedRestaurant}
            menuItems={selectedRestaurantMenu}
            cart={cart}
            user={userProfile}
            isFavorite={Boolean(userProfile?.favoriteRestaurants?.includes(selectedRestaurant.id))}
            onToggleFavorite={toggleFavoriteRestaurant}
            onBack={() => setView('explore')}
            onAddToCart={(item) => addItemToCart(item, selectedRestaurant)}
            onUpdateQty={updateCartQty}
            onOpenCart={() => setCartDrawerOpen(true)}
            onRequireAuth={() => setAuthModalOpen(true)}
            onToast={showToast}
          />
        )}

        {view === 'orders' && (
          <OrderTrackingView
            user={userProfile}
            onRequireAuth={() => setAuthModalOpen(true)}
            onToast={showToast}
          />
        )}

        {view === 'owner' && (
          <RestaurantOwnerDashboard
            user={userProfile}
            restaurants={restaurants}
            foodItems={foodItems}
            onRequireAuth={() => setAuthModalOpen(true)}
            onToast={showToast}
          />
        )}

        {view === 'delivery' && (
          <DeliveryPartnerDashboard
            user={userProfile}
            onRequireAuth={() => setAuthModalOpen(true)}
            onToast={showToast}
          />
        )}

        {view === 'admin' && (
          <AdminDashboard
            user={userProfile}
            restaurants={restaurants}
            categories={categories}
            coupons={coupons}
            onRequireAuth={() => setAuthModalOpen(true)}
            onToast={showToast}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-zinc-800/80 bg-[#09090B] py-8 px-4 sm:px-6 mt-12">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <div>
            <span className="font-display font-bold text-white">FOOD<span className="text-red-500">PLATE</span></span>
            <span className="mx-2">·</span>
            <span>Your Cravings, Delivered Fresh.</span>
          </div>
          <div>Demo catalog powered by Cloud Firestore &amp; Firebase Auth</div>
        </div>
      </footer>

      {/* Modals & Drawers */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccessToast={showToast}
      />

      <CartCheckoutDrawer
        isOpen={cartDrawerOpen}
        onClose={() => setCartDrawerOpen(false)}
        cart={cart}
        restaurants={restaurants}
        coupons={coupons}
        user={userProfile}
        onUpdateQty={updateCartQty}
        onClearCart={() => setCart([])}
        onRequireAuth={() => setAuthModalOpen(true)}
        onOrderSuccess={(orderId, orderNumber, emailStatus) => {
          setOrderConfirmation({ orderId, orderNumber, emailStatus });
          setView('orders');
        }}
        onToast={showToast}
      />

      {/* Single-Restaurant Cart Conflict Modal */}
      {pendingSwitchItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="max-w-md w-full bg-[#141418] border border-zinc-800 rounded-2xl p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-white">Replace items in your bag?</h3>
            <p className="text-sm text-zinc-400">
              Your bag currently contains dishes from <span className="text-white font-medium">{cart[0]?.restaurantName}</span>.
              Clear your bag to add <span className="text-white font-medium">{pendingSwitchItem.item.name}</span> from{' '}
              <span className="text-white font-medium">{pendingSwitchItem.restaurant.name}</span>?
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPendingSwitchItem(null)}
                className="px-4 py-2 text-xs font-medium text-zinc-300 hover:text-white"
              >
                Keep Current Bag
              </button>
              <button
                type="button"
                onClick={() => {
                  const { item, restaurant } = pendingSwitchItem;
                  setCart([
                    {
                      foodItemId: item.id,
                      restaurantId: restaurant.id,
                      restaurantName: restaurant.name,
                      name: item.name,
                      price: item.price,
                      quantity: 1,
                      isVeg: item.isVeg,
                      category: item.category,
                      imageUrl: item.imageUrl,
                    },
                  ]);
                  setPendingSwitchItem(null);
                  showToast(`Started fresh bag with ${item.name}`);
                }}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg"
              >
                Start Fresh Bag
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Order Confirmation Dialog */}
      {orderConfirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="max-w-md w-full bg-[#141418] border border-zinc-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-emerald-400">
              <CheckCircle2 className="w-7 h-7 shrink-0" />
              <div>
                <div className="font-mono text-xs text-red-400 font-semibold">
                  ORDER #{orderConfirmation.orderNumber}
                </div>
                <h3 className="font-display text-xl font-bold text-white">Order Confirmed!</h3>
              </div>
            </div>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Your order has been saved to Cloud Firestore and sent directly to the kitchen.
            </p>
            <div className="p-3 bg-[#09090B] border border-zinc-800 rounded-xl text-xs text-zinc-400">
              Email Status:{' '}
              <span className="font-mono font-semibold text-white">{orderConfirmation.emailStatus}</span>
              {orderConfirmation.emailStatus === 'QUEUED_NO_KEY' && (
                <p className="mt-1 text-zinc-500">
                  To activate live inbox delivery, configure RESEND_API_KEY or SENDGRID_API_KEY in Settings → Secrets.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOrderConfirmation(null)}
              className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-xl"
            >
              Track Live Order
            </button>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#141418] border border-red-600/60 text-white text-xs font-medium px-4 py-3 rounded-xl shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FoodplateApp />
    </ErrorBoundary>
  );
}
