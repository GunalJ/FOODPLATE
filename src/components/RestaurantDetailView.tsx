import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { ArrowLeft, Clock, Heart, Minus, Plus, Search, Star } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DishVisual } from './DishVisual';
import type { CartItem, FoodItem, Restaurant, Review, UserProfile } from '../types/foodplate';

interface RestaurantDetailViewProps {
  restaurant: Restaurant;
  menuItems: FoodItem[];
  cart: CartItem[];
  user: UserProfile | null;
  isFavorite: boolean;
  onToggleFavorite: (restaurantId: string) => void;
  onBack: () => void;
  onAddToCart: (item: FoodItem) => void;
  onUpdateQty: (foodItemId: string, delta: number) => void;
  onOpenCart: () => void;
  onRequireAuth: () => void;
  onToast: (msg: string) => void;
}

export function RestaurantDetailView({
  restaurant,
  menuItems,
  cart,
  user,
  isFavorite,
  onToggleFavorite,
  onBack,
  onAddToCart,
  onUpdateQty,
  onOpenCart,
  onRequireAuth,
  onToast,
}: RestaurantDetailViewProps) {
  const [menuSearch, setMenuSearch] = useState('');
  const [vegFilter, setVegFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  useEffect(() => {
    const q = query(
      collection(db, 'reviews'),
      where('restaurantId', '==', restaurant.id),
      orderBy('createdAt', 'desc')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setReviews(snap.docs.map((d) => d.data() as Review));
      },
      (err) => {
        // Fallback without index if composite index isn't ready yet
        if (err.message.includes('index')) {
          const fallbackQ = query(collection(db, 'reviews'), where('restaurantId', '==', restaurant.id));
          onSnapshot(fallbackQ, (s) => setReviews(s.docs.map((d) => d.data() as Review)));
        }
      }
    );
    return () => unsub();
  }, [restaurant.id]);

  const categories = useMemo(() => {
    const set = new Set<string>(menuItems.map((m) => m.category));
    return ['ALL', ...Array.from(set)];
  }, [menuItems]);

  const filteredItems = useMemo(() => {
    return menuItems.filter((item) => {
      if (vegFilter === 'VEG' && !item.isVeg) return false;
      if (vegFilter === 'NON_VEG' && item.isVeg) return false;
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) return false;
      if (menuSearch.trim()) {
        const q = menuSearch.toLowerCase();
        if (!item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [menuItems, vegFilter, selectedCategory, menuSearch]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cart) {
      map.set(c.foodItemId, c.quantity);
    }
    return map;
  }, [cart]);

  const restaurantCartSubtotal = useMemo(
    () => cart.filter((c) => c.restaurantId === restaurant.id).reduce((sum, c) => sum + c.price * c.quantity, 0),
    [cart, restaurant.id]
  );

  const restaurantCartCount = useMemo(
    () => cart.filter((c) => c.restaurantId === restaurant.id).reduce((sum, c) => sum + c.quantity, 0),
    [cart, restaurant.id]
  );

  async function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!reviewComment.trim()) return;
    setSubmittingReview(true);
    try {
      const reviewId = `rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await setDoc(doc(db, 'reviews', reviewId), {
        id: reviewId,
        restaurantId: restaurant.id,
        userId: user.uid,
        userName: user.name,
        rating: reviewRating,
        comment: reviewComment.trim().slice(0, 500),
        createdAt: serverTimestamp(),
      });
      setReviewComment('');
      onToast('Review published. Thank you for the feedback!');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'reviews');
    } finally {
      setSubmittingReview(false);
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-zinc-400 hover:text-white transition-colors whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Restaurants
        </button>

        <button
          type="button"
          onClick={() => onToggleFavorite(restaurant.id)}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
            isFavorite
              ? 'bg-red-600/15 border-red-500/40 text-red-400'
              : 'bg-[#141418] border-zinc-800 text-zinc-300 hover:border-zinc-700'
          }`}
        >
          <Heart className={`w-4 h-4 ${isFavorite ? 'fill-red-500 text-red-500' : ''}`} />
          {isFavorite ? 'Saved Favorite' : 'Save Restaurant'}
        </button>
      </div>

      {/* Restaurant Hero Banner */}
      <div className="bg-[#141418] border border-zinc-800 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-5 relative min-h-[240px]">
          <DishVisual
            src={restaurant.imageUrl}
            alt={restaurant.name}
            label={restaurant.name}
            className="w-full h-full min-h-[240px] object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
          {!restaurant.isOpen && (
            <div className="absolute inset-0 bg-black/75 flex items-center justify-center">
              <span className="text-sm font-semibold text-red-400 tracking-wide">CURRENTLY CLOSED</span>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span className="text-red-400 font-medium">{restaurant.cuisine}</span>
              <span aria-hidden="true">·</span>
              <span>{restaurant.area || 'Central'}, {restaurant.city || 'India'}</span>
              {restaurant.isDemo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Demo Kitchen</span>
                </>
              )}
            </div>

            <h1 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight">
              {restaurant.name}
            </h1>
            <p className="text-sm text-zinc-400 leading-relaxed max-w-2xl">{restaurant.description}</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-zinc-800/80">
            <div>
              <div className="text-xs text-zinc-500">Rating</div>
              <div className="mt-1 flex items-center gap-1.5 font-mono text-base font-semibold text-white">
                <Star className="w-4 h-4 fill-red-500 text-red-500" />
                {restaurant.rating.toFixed(1)}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500">Delivery Time</div>
              <div className="mt-1 flex items-center gap-1.5 font-mono text-base font-semibold text-white">
                <Clock className="w-4 h-4 text-zinc-400" />
                {restaurant.deliveryTimeMins}m
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500">Delivery Fee</div>
              <div className="mt-1 font-mono text-base font-semibold text-white">₹{restaurant.deliveryFee}</div>
            </div>
            <div>
              <div className="text-xs text-zinc-500">Min Order</div>
              <div className="mt-1 font-mono text-base font-semibold text-white">₹{restaurant.minOrderAmount}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Menu Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-zinc-800/80">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
          <input
            type="text"
            value={menuSearch}
            onChange={(e) => setMenuSearch(e.target.value)}
            placeholder={`Search dishes in ${restaurant.name}...`}
            className="w-full pl-10 pr-4 py-2.5 bg-[#141418] border border-zinc-800 rounded-xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-red-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 bg-[#141418] border border-zinc-800 rounded-xl">
            {(
              [
                { id: 'ALL', label: 'All' },
                { id: 'VEG', label: 'Veg' },
                { id: 'NON_VEG', label: 'Non-Veg' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setVegFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  vegFilter === opt.id ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  selectedCategory === cat
                    ? 'bg-zinc-100 text-zinc-950 border-white'
                    : 'bg-[#141418] text-zinc-400 border-zinc-800 hover:text-white'
                }`}
              >
                {cat === 'ALL' ? 'All Sections' : cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Menu Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-bold text-white">
            Menu ({filteredItems.length} {filteredItems.length === 1 ? 'dish' : 'dishes'})
          </h2>
        </div>

        {filteredItems.length === 0 ? (
          <div className="bg-[#141418] border border-zinc-800 rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-medium text-white">No dishes match your filter</p>
            <p className="text-xs text-zinc-400">Clear your search or switch dietary filters to view full menu.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredItems.map((item) => {
              const qty = cartQtyMap.get(item.id) || 0;
              return (
                <div
                  key={item.id}
                  className="bg-[#141418] border border-zinc-800 rounded-xl p-4 flex gap-4 justify-between hover:border-zinc-700 transition-colors"
                >
                  <div className="flex-1 flex flex-col justify-between space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-xs text-zinc-400">
                        <span
                          title={item.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
                          className={`w-3.5 h-3.5 rounded-sm border flex items-center justify-center shrink-0 ${
                            item.isVeg ? 'border-emerald-500' : 'border-red-500'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              item.isVeg ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                        </span>
                        <span>{item.category}</span>
                        {item.isBestseller && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-red-400 font-medium">Bestseller</span>
                          </>
                        )}
                        {item.spiceLevel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.spiceLevel.toLowerCase()}</span>
                          </>
                        )}
                      </div>

                      <h3 className="font-display text-base font-semibold text-white">{item.name}</h3>
                      <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">{item.description}</p>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono text-base font-semibold text-white">₹{item.price}</span>

                      {!restaurant.isOpen || !item.isAvailable ? (
                        <span className="text-xs text-zinc-500 font-medium">Unavailable</span>
                      ) : qty === 0 ? (
                        <button
                          type="button"
                          onClick={() => onAddToCart(item)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      ) : (
                        <div className="inline-flex items-center bg-[#09090B] border border-red-600/60 rounded-lg overflow-hidden">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(item.id, -1)}
                            aria-label={`Decrease quantity of ${item.name}`}
                            className="p-2 text-red-400 hover:bg-red-600/20 transition-colors"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-3 font-mono text-xs font-semibold text-white">{qty}</span>
                          <button
                            type="button"
                            onClick={() => onUpdateQty(item.id, 1)}
                            aria-label={`Increase quantity of ${item.name}`}
                            className="p-2 text-red-400 hover:bg-red-600/20 transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="w-28 h-28 rounded-xl overflow-hidden shrink-0 border border-zinc-800/80">
                    <DishVisual
                      src={item.imageUrl || restaurant.imageUrl}
                      alt={item.name}
                      label={item.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Reviews Section */}
      <div className="pt-8 border-t border-zinc-800 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-5 space-y-4">
          <h2 className="font-display text-xl font-bold text-white">Leave a Review</h2>
          <form onSubmit={handleReviewSubmit} className="bg-[#141418] border border-zinc-800 rounded-xl p-5 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Your Rating</label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setReviewRating(num)}
                    className={`p-2 rounded-lg border transition-colors ${
                      reviewRating >= num
                        ? 'bg-red-600/20 border-red-500/50 text-red-400'
                        : 'bg-[#09090B] border-zinc-800 text-zinc-500'
                    }`}
                  >
                    <Star className={`w-4 h-4 ${reviewRating >= num ? 'fill-red-500' : ''}`} />
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={3}
              required
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              placeholder="Share how the food, spice level, and packaging were..."
              className="w-full px-3.5 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-red-500"
            />
            <button
              type="submit"
              disabled={submittingReview}
              className="px-4 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-60"
            >
              {submittingReview ? 'Submitting...' : 'Post Review'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <h2 className="font-display text-xl font-bold text-white">Customer Reviews ({reviews.length})</h2>
          {reviews.length === 0 ? (
            <div className="bg-[#141418] border border-zinc-800 rounded-xl p-6 text-sm text-zinc-400">
              No reviews yet for {restaurant.name}. Be the first to rate this kitchen.
            </div>
          ) : (
            <div className="space-y-3">
              {reviews.map((rev) => (
                <div key={rev.id} className="bg-[#141418] border border-zinc-800 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">{rev.userName}</span>
                    <span className="inline-flex items-center gap-1 font-mono text-red-400">
                      <Star className="w-3.5 h-3.5 fill-red-500" />
                      {rev.rating}.0
                    </span>
                  </div>
                  <p className="text-sm text-zinc-300">{rev.comment}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inline Sticky Bottom Cart Bar when items exist */}
      {restaurantCartCount > 0 && (
        <div className="sticky bottom-4 z-30 flex justify-center">
          <button
            type="button"
            onClick={onOpenCart}
            className="flex items-center justify-between gap-6 px-6 py-3.5 bg-red-600 hover:bg-red-500 text-white rounded-xl shadow-2xl border border-red-400/30 transition-colors"
          >
            <span className="font-mono text-sm font-semibold">
              {restaurantCartCount} {restaurantCartCount === 1 ? 'item' : 'items'} · ₹{restaurantCartSubtotal}
            </span>
            <span className="text-sm font-bold whitespace-nowrap">Proceed to Checkout</span>
          </button>
        </div>
      )}
    </div>
  );
}
