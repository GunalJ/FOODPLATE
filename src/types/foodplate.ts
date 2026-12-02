export type UserRole = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_PARTNER' | 'ADMIN';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'PICKED_UP'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'REJECTED'
  | 'CANCELLED';

export type PaymentMethod = 'COD' | 'SIMULATED_ONLINE' | 'RAZORPAY_TEST';
export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  restaurantId?: string;
  favoriteRestaurants?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string;
  sortOrder: number;
  isActive: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisine: string;
  categories?: string[];
  description: string;
  imageUrl?: string;
  rating: number;
  reviewCount?: number;
  deliveryTimeMins: number;
  deliveryFee: number;
  minOrderAmount: number;
  isOpen: boolean;
  isVegOnly?: boolean;
  isDemo?: boolean;
  city?: string;
  area?: string;
  ownerId: string;
  promoText?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FoodItem {
  id: string;
  restaurantId: string;
  ownerId: string;
  name: string;
  description: string;
  price: number;
  isVeg: boolean;
  category: string;
  imageUrl?: string;
  isAvailable: boolean;
  isBestseller?: boolean;
  spiceLevel?: 'MILD' | 'MEDIUM' | 'HOT';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CartItem {
  foodItemId: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  price: number;
  quantity: number;
  isVeg: boolean;
  category: string;
  imageUrl?: string;
}

export interface DeliveryAddress {
  id?: string;
  userId?: string;
  label: string;
  fullName: string;
  phone: string;
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
  lat?: number;
  lng?: number;
  isDefault?: boolean;
  createdAt?: unknown;
}

export interface OrderItemSnapshot {
  foodItemId: string;
  name: string;
  price: number;
  quantity: number;
  isVeg: boolean;
  category: string;
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  timestamp: string;
  actorRole: UserRole | 'SYSTEM';
  note?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  restaurantId: string;
  restaurantName: string;
  restaurantOwnerId: string;
  deliveryPartnerId?: string | null;
  deliveryPartnerName?: string | null;
  items: OrderItemSnapshot[];
  subtotal: number;
  deliveryFee: number;
  tax: number;
  discount: number;
  couponCode?: string | null;
  finalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentReference?: string | null;
  status: OrderStatus;
  deliveryAddress: DeliveryAddress;
  estimatedDeliveryMins?: number;
  statusHistory: OrderStatusHistoryEntry[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Coupon {
  id: string;
  code: string;
  description: string;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  minOrderAmount: number;
  maxDiscount: number;
  isActive: boolean;
  createdAt?: unknown;
}

export interface DeliveryPartner {
  id: string;
  uid: string;
  name: string;
  vehicleType: 'BIKE' | 'SCOOTER' | 'EV' | 'BICYCLE';
  zone: string;
  isAvailable: boolean;
  totalDeliveries: number;
  rating: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Review {
  id: string;
  restaurantId: string;
  userId: string;
  userName: string;
  orderId?: string;
  rating: number;
  comment: string;
  createdAt?: unknown;
}

export interface AppNotification {
  id: string;
  userId: string;
  orderId?: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt?: unknown;
}

export interface EmailLog {
  id: string;
  eventKey: string;
  recipientEmail: string;
  recipientUserId?: string | null;
  orderId?: string | null;
  eventType: string;
  provider: string;
  status: 'SENT' | 'FAILED' | 'QUEUED_NO_KEY';
  subject: string;
  errorMessage?: string | null;
  createdAt?: unknown;
}
