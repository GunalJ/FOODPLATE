import {
  doc,
  serverTimestamp,
  writeBatch,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  CartItem,
  DeliveryAddress,
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  UserRole,
} from '../types/foodplate';

export interface VerifiedCheckoutPayload {
  verified: boolean;
  restaurantId: string;
  restaurantName: string;
  restaurantOwnerId: string;
  estimatedDeliveryMins: number;
  items: Array<{
    foodItemId: string;
    name: string;
    price: number;
    quantity: number;
    isVeg: boolean;
    category: string;
  }>;
  subtotal: number;
  deliveryFee: number;
  tax: number;
  discount: number;
  couponCode: string | null;
  finalAmount: number;
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to continue.');
  return user.getIdToken();
}

export async function verifyCheckoutWithServer(params: {
  restaurantId: string;
  items: CartItem[];
  couponCode?: string;
}): Promise<VerifiedCheckoutPayload> {
  const token = await getBearerToken();
  const resp = await fetch('/api/checkout/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      restaurantId: params.restaurantId,
      items: params.items.map((i) => ({ foodItemId: i.foodItemId, quantity: i.quantity })),
      couponCode: params.couponCode || null,
    }),
  });
  const data = (await resp.json()) as VerifiedCheckoutPayload & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'Unable to verify order pricing');
  }
  return data;
}

export async function triggerTransactionalEmail(params: {
  eventKey: string;
  eventType: string;
  recipientEmail: string;
  recipientUserId?: string | null;
  notifyOwner?: boolean;
  orderId?: string | null;
  orderNumber?: string;
  customerName?: string;
  restaurantName?: string;
  status?: string;
  items?: Array<{ name: string; quantity: number; price: number }>;
  subtotal?: number;
  deliveryFee?: number;
  tax?: number;
  discount?: number;
  finalAmount?: number;
  paymentMethod?: string;
  deliveryAddressText?: string;
  summaryText?: string;
}): Promise<{
  status: 'SENT' | 'FAILED' | 'QUEUED_NO_KEY';
  provider: string;
  errorMessage?: string;
}> {
  try {
    const token = await getBearerToken();
    const resp = await fetch('/api/notifications/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = (await resp.json()) as {
      customerResult?: { status: 'SENT' | 'FAILED' | 'QUEUED_NO_KEY'; provider: string; errorMessage?: string };
      subject?: string;
      error?: string;
    };

    const result = data.customerResult || {
      status: 'FAILED' as const,
      provider: 'server',
      errorMessage: data.error || 'Email dispatch failed',
    };

    // Persist audit record into email_logs collection
    const logId = `elog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await setDoc(doc(db, 'email_logs', logId), {
      id: logId,
      eventKey: params.eventKey,
      recipientEmail: params.recipientEmail,
      recipientUserId: params.recipientUserId || auth.currentUser?.uid || null,
      orderId: params.orderId || null,
      eventType: params.eventType,
      provider: result.provider,
      status: result.status,
      subject: data.subject || `FOODPLATE — ${params.eventType}`,
      errorMessage: result.errorMessage || null,
      createdAt: serverTimestamp(),
    });

    return result;
  } catch (err) {
    return {
      status: 'FAILED',
      provider: 'client',
      errorMessage: err instanceof Error ? err.message : 'Email notification request error',
    };
  }
}

export async function placeVerifiedOrder(params: {
  verified: VerifiedCheckoutPayload;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  deliveryAddress: DeliveryAddress;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentReference?: string | null;
}): Promise<{
  orderId: string;
  orderNumber: string;
  emailStatus: 'SENT' | 'FAILED' | 'QUEUED_NO_KEY';
  emailMessage?: string;
}> {
  const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const orderNumber = `FP${String(Date.now()).slice(-6)}`;
  const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const notifCustomerId = `ntf_${Date.now()}_c`;
  const notifOwnerId = `ntf_${Date.now()}_r`;

  const nowIso = new Date().toISOString();

  const orderDoc = {
    id: orderId,
    orderNumber,
    customerId: params.customerId,
    customerName: params.customerName,
    customerEmail: params.customerEmail,
    customerPhone: params.customerPhone,
    restaurantId: params.verified.restaurantId,
    restaurantName: params.verified.restaurantName,
    restaurantOwnerId: params.verified.restaurantOwnerId,
    deliveryPartnerId: null,
    deliveryPartnerName: null,
    items: params.verified.items,
    subtotal: params.verified.subtotal,
    deliveryFee: params.verified.deliveryFee,
    tax: params.verified.tax,
    discount: params.verified.discount,
    couponCode: params.verified.couponCode,
    finalAmount: params.verified.finalAmount,
    paymentMethod: params.paymentMethod,
    paymentStatus: params.paymentStatus,
    paymentReference: params.paymentReference || null,
    status: 'PLACED' as OrderStatus,
    deliveryAddress: {
      label: params.deliveryAddress.label,
      fullName: params.deliveryAddress.fullName,
      phone: params.deliveryAddress.phone,
      line1: params.deliveryAddress.line1,
      landmark: params.deliveryAddress.landmark || '',
      city: params.deliveryAddress.city,
      pincode: params.deliveryAddress.pincode,
    },
    estimatedDeliveryMins: params.verified.estimatedDeliveryMins,
    statusHistory: [
      {
        status: 'PLACED',
        timestamp: nowIso,
        actorRole: 'CUSTOMER',
        note: 'Order placed and awaiting kitchen confirmation',
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'orders', orderId), orderDoc);
    batch.set(doc(db, 'payments', paymentId), {
      id: paymentId,
      orderId,
      customerId: params.customerId,
      amount: params.verified.finalAmount,
      currency: 'INR',
      method: params.paymentMethod,
      status: params.paymentStatus,
      providerOrderId: params.paymentReference || null,
      providerPaymentId: params.paymentReference || null,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifCustomerId), {
      id: notifCustomerId,
      userId: params.customerId,
      orderId,
      title: `Order #${orderNumber} Placed`,
      message: `Your order from ${params.verified.restaurantName} for ₹${params.verified.finalAmount.toFixed(2)} has been sent to the kitchen.`,
      isRead: false,
      createdAt: serverTimestamp(),
    });
    if (params.verified.restaurantOwnerId !== params.customerId) {
      batch.set(doc(db, 'notifications', notifOwnerId), {
        id: notifOwnerId,
        userId: params.verified.restaurantOwnerId,
        orderId,
        title: `New Incoming Order #${orderNumber}`,
        message: `${params.customerName} placed an order of ₹${params.verified.finalAmount.toFixed(2)}.`,
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `orders/${orderId}`);
  }

  const addressText = `${params.deliveryAddress.line1}${params.deliveryAddress.landmark ? ', ' + params.deliveryAddress.landmark : ''}, ${params.deliveryAddress.city} - ${params.deliveryAddress.pincode}`;

  const emailRes = await triggerTransactionalEmail({
    eventKey: `order_${orderId}_PLACED`,
    eventType: 'ORDER_PLACED',
    recipientEmail: params.customerEmail,
    recipientUserId: params.customerId,
    notifyOwner: true,
    orderId,
    orderNumber,
    customerName: params.customerName,
    restaurantName: params.verified.restaurantName,
    status: 'Order Confirmed (Placed)',
    items: params.verified.items,
    subtotal: params.verified.subtotal,
    deliveryFee: params.verified.deliveryFee,
    tax: params.verified.tax,
    discount: params.verified.discount,
    finalAmount: params.verified.finalAmount,
    paymentMethod: params.paymentMethod,
    deliveryAddressText: addressText,
    summaryText: `Thank you for ordering with FOODPLATE! Your order #${orderNumber} has been received by ${params.verified.restaurantName}.`,
  });

  return {
    orderId,
    orderNumber,
    emailStatus: emailRes.status,
    emailMessage: emailRes.errorMessage,
  };
}

export async function transitionOrderStatus(params: {
  order: Order;
  nextStatus: OrderStatus;
  actorRole: UserRole;
  note?: string;
  deliveryPartnerId?: string | null;
  deliveryPartnerName?: string | null;
  paymentStatus?: PaymentStatus;
}): Promise<void> {
  const { order, nextStatus, actorRole, note } = params;
  const nextHistory = [
    ...(order.statusHistory || []),
    {
      status: nextStatus,
      timestamp: new Date().toISOString(),
      actorRole,
      note: note || `Order moved to ${nextStatus.replace(/_/g, ' ')}`,
    },
  ];

  const updatePayload: Record<string, unknown> = {
    status: nextStatus,
    statusHistory: nextHistory,
    updatedAt: serverTimestamp(),
  };

  if (params.deliveryPartnerId !== undefined) {
    updatePayload.deliveryPartnerId = params.deliveryPartnerId;
  }
  if (params.deliveryPartnerName !== undefined) {
    updatePayload.deliveryPartnerName = params.deliveryPartnerName;
  }
  if (params.paymentStatus !== undefined) {
    updatePayload.paymentStatus = params.paymentStatus;
  }

  try {
    await updateDoc(doc(db, 'orders', order.id), updatePayload);

    const ntfId = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await setDoc(doc(db, 'notifications', ntfId), {
      id: ntfId,
      userId: order.customerId,
      orderId: order.id,
      title: `Order #${order.orderNumber}: ${nextStatus.replace(/_/g, ' ')}`,
      message: note || `Your order from ${order.restaurantName} is now ${nextStatus.replace(/_/g, ' ').toLowerCase()}.`,
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
  }

  const emailTriggerStatuses: OrderStatus[] = [
    'ACCEPTED',
    'PREPARING',
    'READY_FOR_PICKUP',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
    'REJECTED',
  ];

  if (emailTriggerStatuses.includes(nextStatus)) {
    await triggerTransactionalEmail({
      eventKey: `order_${order.id}_${nextStatus}`,
      eventType: `ORDER_${nextStatus}`,
      recipientEmail: order.customerEmail,
      recipientUserId: order.customerId,
      notifyOwner: nextStatus === 'DELIVERED' || nextStatus === 'CANCELLED',
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      restaurantName: order.restaurantName,
      status: nextStatus.replace(/_/g, ' '),
      items: order.items,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      tax: order.tax,
      discount: order.discount,
      finalAmount: order.finalAmount,
      paymentMethod: order.paymentMethod,
      summaryText:
        note ||
        `Live update for your FOODPLATE order #${order.orderNumber} from ${order.restaurantName}: status is now ${nextStatus.replace(/_/g, ' ')}.`,
    });
  }
}
