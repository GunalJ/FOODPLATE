import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

dotenv.config();

const PORT = 3000;
const OWNER_DEFAULT_EMAIL = 'gunaljayaprakash21@gmail.com';

interface FirebaseConfig {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey: string;
}

function loadFirebaseConfig(): FirebaseConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseConfig;
}

const firebaseConfig = loadFirebaseConfig();

// ---------------------------------------------------------------------------
// Firebase ID Token Verification (Google Official x509 Certs, zero IAM needed)
// ---------------------------------------------------------------------------
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getGoogleCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase public certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + maxAgeSec * 1000;
  return cachedCerts;
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf-8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid token algorithm or key id');
  }
  const certs = await getGoogleCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Unknown Firebase signing certificate');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = base64UrlDecode(signatureB64);
  if (!verifier.verify(cert, signature)) {
    throw new Error('Invalid token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < nowSec) {
    throw new Error('Token expired');
  }
  if (payload.aud !== firebaseConfig.projectId) {
    throw new Error('Invalid token audience');
  }
  if (payload.iss !== `https://securetoken.google.com/${firebaseConfig.projectId}`) {
    throw new Error('Invalid token issuer');
  }
  if (!payload.sub) {
    throw new Error('Missing subject');
  }

  return {
    uid: payload.sub,
    email: payload.email || '',
    emailVerified: Boolean(payload.email_verified),
    name: payload.name,
  };
}

interface AuthenticatedRequest extends Request {
  user?: VerifiedUser;
  idToken?: string;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Bearer authentication token' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const user = await verifyFirebaseIdToken(token);
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Email verification is required for this action' });
      return;
    }
    req.user = user;
    req.idToken = token;
    next();
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
  }
}

// ---------------------------------------------------------------------------
// Firestore REST Helper (Scoped to caller's verified Firebase ID token)
// ---------------------------------------------------------------------------
function decodeFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = val.arrayValue as { values?: Record<string, unknown>[] };
    return (arr.values || []).map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    const map = val.mapValue as { fields?: Record<string, Record<string, unknown>> };
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(map.fields || {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDoc(doc: { fields?: Record<string, Record<string, unknown>> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

async function getFirestoreDoc(collectionPath: string, docId: string, idToken: string): Promise<Record<string, unknown> | null> {
  if (!/^[a-zA-Z0-9_-]+$/.test(docId)) {
    throw new Error('Invalid document identifier');
  }
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${collectionPath}/${encodeURIComponent(docId)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Firestore read failed (${resp.status})`);
  }
  const data = (await resp.json()) as { fields?: Record<string, Record<string, unknown>> };
  return decodeFirestoreDoc(data);
}

// ---------------------------------------------------------------------------
// HTML Escaping & Email Templates
// ---------------------------------------------------------------------------
function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface EmailTemplateInput {
  eventType: string;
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
}

function buildFoodplateEmailHtml(input: EmailTemplateInput): string {
  const itemRows = (input.items || [])
    .map(
      (item) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #27272a;color:#f4f4f5;font-size:14px;">
          ${escapeHtml(item.name)} <span style="color:#a1a1aa;">&times; ${Number(item.quantity)}</span>
        </td>
        <td style="padding:10px 0;border-bottom:1px solid #27272a;color:#fafafa;font-size:14px;text-align:right;font-family:monospace;">
          &#8377;${(Number(item.price) * Number(item.quantity)).toFixed(2)}
        </td>
      </tr>`
    )
    .join('');

  const totalsBlock =
    typeof input.finalAmount === 'number'
      ? `
      <table style="width:100%;border-collapse:collapse;margin-top:16px;">
        ${itemRows}
        <tr>
          <td style="padding:8px 0;color:#a1a1aa;font-size:13px;">Subtotal</td>
          <td style="padding:8px 0;color:#d4d4d8;font-size:13px;text-align:right;font-family:monospace;">&#8377;${Number(input.subtotal || 0).toFixed(2)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#a1a1aa;font-size:13px;">Delivery Fee</td>
          <td style="padding:6px 0;color:#d4d4d8;font-size:13px;text-align:right;font-family:monospace;">&#8377;${Number(input.deliveryFee || 0).toFixed(2)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#a1a1aa;font-size:13px;">GST &amp; Taxes (5%)</td>
          <td style="padding:6px 0;color:#d4d4d8;font-size:13px;text-align:right;font-family:monospace;">&#8377;${Number(input.tax || 0).toFixed(2)}</td>
        </tr>
        ${
          Number(input.discount || 0) > 0
            ? `<tr>
                <td style="padding:6px 0;color:#f87171;font-size:13px;">Coupon Discount</td>
                <td style="padding:6px 0;color:#f87171;font-size:13px;text-align:right;font-family:monospace;">-&#8377;${Number(input.discount || 0).toFixed(2)}</td>
              </tr>`
            : ''
        }
        <tr>
          <td style="padding:14px 0 4px;border-top:1px solid #3f3f46;color:#ffffff;font-size:16px;font-weight:700;">Total Paid / Payable</td>
          <td style="padding:14px 0 4px;border-top:1px solid #3f3f46;color:#ef4444;font-size:18px;font-weight:700;text-align:right;font-family:monospace;">&#8377;${Number(input.finalAmount).toFixed(2)}</td>
        </tr>
      </table>`
      : '';

  return `
  <!doctype html>
  <html>
    <body style="margin:0;padding:24px;background-color:#09090b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f4f4f5;">
      <div style="max-width:600px;margin:0 auto;background-color:#141418;border:1px solid #27272a;border-radius:12px;overflow:hidden;">
        <div style="background:linear-gradient(135deg,#991b1b 0%,#dc2626 100%);padding:24px 28px;">
          <div style="font-size:22px;font-weight:800;letter-spacing:0.06em;color:#ffffff;">FOODPLATE</div>
          <div style="font-size:12px;color:#fecaca;margin-top:4px;">Your Cravings, Delivered Fresh.</div>
        </div>
        <div style="padding:28px;">
          ${
            input.orderNumber
              ? `<div style="font-family:monospace;font-size:12px;color:#f87171;letter-spacing:0.08em;margin-bottom:8px;">ORDER #${escapeHtml(input.orderNumber)}</div>`
              : ''
          }
          <h1 style="margin:0 0 12px;font-size:20px;color:#ffffff;">${escapeHtml(input.status || input.eventType)}</h1>
          ${
            input.customerName
              ? `<p style="margin:0 0 14px;color:#d4d4d8;font-size:14px;line-height:1.6;">Hello ${escapeHtml(input.customerName)},</p>`
              : ''
          }
          <p style="margin:0 0 18px;color:#d4d4d8;font-size:14px;line-height:1.6;">
            ${escapeHtml(input.summaryText || `Update for your order from ${input.restaurantName || 'FOODPLATE'}.`)}
          </p>
          ${
            input.restaurantName
              ? `<div style="padding:12px 16px;background-color:#18181b;border:1px solid #27272a;border-radius:8px;margin-bottom:16px;">
                  <div style="font-size:12px;color:#a1a1aa;">Kitchen</div>
                  <div style="font-size:15px;font-weight:600;color:#ffffff;margin-top:2px;">${escapeHtml(input.restaurantName)}</div>
                  ${
                    input.deliveryAddressText
                      ? `<div style="font-size:12px;color:#a1a1aa;margin-top:10px;">Delivery Address</div>
                         <div style="font-size:13px;color:#e4e4e7;margin-top:2px;">${escapeHtml(input.deliveryAddressText)}</div>`
                      : ''
                  }
                  ${
                    input.paymentMethod
                      ? `<div style="font-size:12px;color:#a1a1aa;margin-top:10px;">Payment Method</div>
                         <div style="font-size:13px;color:#e4e4e7;margin-top:2px;">${escapeHtml(input.paymentMethod)}</div>`
                      : ''
                  }
                </div>`
              : ''
          }
          ${totalsBlock}
          <div style="margin-top:24px;padding-top:16px;border-top:1px solid #27272a;font-size:12px;color:#71717a;">
            Sent by FOODPLATE Transactional Engine &middot; Timestamp: ${escapeHtml(new Date().toISOString())}
          </div>
        </div>
      </div>
    </body>
  </html>`;
}

// Deduplication guard against repeat notifications for identical event keys
const sentEventKeys = new Set<string>();

async function dispatchEmail(params: {
  eventKey: string;
  to: string;
  subject: string;
  html: string;
}): Promise<{ status: 'SENT' | 'FAILED' | 'QUEUED_NO_KEY'; provider: string; errorMessage?: string }> {
  if (sentEventKeys.has(params.eventKey)) {
    return { status: 'SENT', provider: 'deduplicated' };
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const sendgridKey = process.env.SENDGRID_API_KEY?.trim();
  const fromEmail = process.env.EMAIL_FROM?.trim() || 'FOODPLATE <onboarding@resend.dev>';

  if (resendKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [params.to],
          subject: params.subject,
          html: params.html,
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        return { status: 'FAILED', provider: 'resend', errorMessage: `Resend HTTP ${resp.status}: ${txt.slice(0, 240)}` };
      }
      sentEventKeys.add(params.eventKey);
      return { status: 'SENT', provider: 'resend' };
    } catch (err) {
      return {
        status: 'FAILED',
        provider: 'resend',
        errorMessage: err instanceof Error ? err.message : 'Resend request error',
      };
    }
  }

  if (sendgridKey) {
    try {
      const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sendgridKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: params.to }] }],
          from: { email: fromEmail.includes('<') ? fromEmail.split('<')[1].replace('>', '').trim() : fromEmail, name: 'FOODPLATE' },
          subject: params.subject,
          content: [{ type: 'text/html', value: params.html }],
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        return { status: 'FAILED', provider: 'sendgrid', errorMessage: `SendGrid HTTP ${resp.status}: ${txt.slice(0, 240)}` };
      }
      sentEventKeys.add(params.eventKey);
      return { status: 'SENT', provider: 'sendgrid' };
    } catch (err) {
      return {
        status: 'FAILED',
        provider: 'sendgrid',
        errorMessage: err instanceof Error ? err.message : 'SendGrid request error',
      };
    }
  }

  return {
    status: 'QUEUED_NO_KEY',
    provider: 'unconfigured',
    errorMessage: 'Set RESEND_API_KEY or SENDGRID_API_KEY in Secrets to enable live SMTP/API delivery.',
  };
}

// ---------------------------------------------------------------------------
// Express App Setup
// ---------------------------------------------------------------------------
async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health & integration status endpoint (never returns secrets)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'FOODPLATE',
      emailConfigured: Boolean(process.env.RESEND_API_KEY?.trim() || process.env.SENDGRID_API_KEY?.trim()),
      emailProvider: process.env.RESEND_API_KEY?.trim()
        ? 'resend'
        : process.env.SENDGRID_API_KEY?.trim()
          ? 'sendgrid'
          : 'none',
      razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim()),
      ownerNotificationEmail: process.env.OWNER_NOTIFICATION_EMAIL?.trim() || OWNER_DEFAULT_EMAIL,
    });
  });

  // Server-side checkout pricing verification against live Firestore documents
  app.post('/api/checkout/verify', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { restaurantId, items, couponCode } = req.body as {
        restaurantId?: string;
        items?: Array<{ foodItemId?: string; quantity?: number }>;
        couponCode?: string | null;
      };

      if (!restaurantId || !Array.isArray(items) || items.length === 0 || items.length > 50) {
        res.status(400).json({ error: 'Invalid cart payload' });
        return;
      }
      const token = req.idToken!;
      const restaurant = await getFirestoreDoc('restaurants', restaurantId, token);
      if (!restaurant) {
        res.status(404).json({ error: 'Restaurant not found' });
        return;
      }
      if (restaurant.isOpen === false) {
        res.status(400).json({ error: 'This restaurant is currently closed for orders' });
        return;
      }

      const verifiedItems: Array<{
        foodItemId: string;
        name: string;
        price: number;
        quantity: number;
        isVeg: boolean;
        category: string;
      }> = [];

      let subtotal = 0;
      for (const entry of items) {
        const qty = Number(entry.quantity);
        if (!entry.foodItemId || !Number.isInteger(qty) || qty < 1 || qty > 50) {
          res.status(400).json({ error: 'Invalid item quantity' });
          return;
        }
        const dish = await getFirestoreDoc('food_items', entry.foodItemId, token);
        if (!dish || dish.restaurantId !== restaurantId) {
          res.status(400).json({ error: 'Dish does not belong to selected restaurant' });
          return;
        }
        if (dish.isAvailable === false) {
          res.status(400).json({ error: `${String(dish.name)} is currently unavailable` });
          return;
        }
        const unitPrice = Number(dish.price);
        subtotal += unitPrice * qty;
        verifiedItems.push({
          foodItemId: entry.foodItemId,
          name: String(dish.name),
          price: unitPrice,
          quantity: qty,
          isVeg: Boolean(dish.isVeg),
          category: String(dish.category || 'Main'),
        });
      }

      const minOrder = Number(restaurant.minOrderAmount || 0);
      if (subtotal < minOrder) {
        res.status(400).json({ error: `Minimum order amount for this restaurant is ₹${minOrder}` });
        return;
      }

      const deliveryFee = Number(restaurant.deliveryFee || 0);
      const tax = Math.round(subtotal * 0.05 * 100) / 100;
      let discount = 0;
      let appliedCoupon: string | null = null;

      if (couponCode && typeof couponCode === 'string' && couponCode.trim()) {
        const cleanCode = couponCode.trim().toUpperCase();
        const couponDocId = `coupon-${cleanCode.toLowerCase().replace(/[^a-z0-9_-]/g, '')}`;
        let coupon = await getFirestoreDoc('coupons', couponDocId, token);
        if (!coupon) {
          const defaultCoupons: Record<string, Record<string, unknown>> = {
            WELCOME50: { code: 'WELCOME50', discountType: 'PERCENT', discountValue: 50, minOrderAmount: 249, maxDiscount: 120, isActive: true },
            CRIMSON100: { code: 'CRIMSON100', discountType: 'FLAT', discountValue: 100, minOrderAmount: 499, maxDiscount: 100, isActive: true },
            FOODPLATE20: { code: 'FOODPLATE20', discountType: 'PERCENT', discountValue: 20, minOrderAmount: 349, maxDiscount: 150, isActive: true },
          };
          coupon = defaultCoupons[cleanCode] || null;
        }
        if (coupon && coupon.isActive === true) {
          const minOrderCoupon = Number(coupon.minOrderAmount || 0);
          if (subtotal >= minOrderCoupon) {
            if (coupon.discountType === 'PERCENT') {
              discount = Math.min(
                Math.round(((subtotal * Number(coupon.discountValue)) / 100) * 100) / 100,
                Number(coupon.maxDiscount || subtotal)
              );
            } else {
              discount = Math.min(Number(coupon.discountValue || 0), Number(coupon.maxDiscount || subtotal));
            }
            appliedCoupon = String(coupon.code);
          }
        }
      }

      const finalAmount = Math.max(0, Math.round((subtotal + deliveryFee + tax - discount) * 100) / 100);

      res.json({
        verified: true,
        restaurantId,
        restaurantName: String(restaurant.name),
        restaurantOwnerId: String(restaurant.ownerId),
        estimatedDeliveryMins: Number(restaurant.deliveryTimeMins || 30),
        items: verifiedItems,
        subtotal,
        deliveryFee,
        tax,
        discount,
        couponCode: appliedCoupon,
        finalAmount,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Checkout verification failed' });
    }
  });

  // Razorpay Test Mode Config
  app.get('/api/payments/razorpay/config', (_req, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim() || null;
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || null;
    res.json({
      configured: Boolean(keyId && keySecret),
      keyId: keyId && keySecret ? keyId : null,
    });
  });

  // Create Razorpay Test Order
  app.post('/api/payments/razorpay/create-order', requireAuth, async (req: AuthenticatedRequest, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!keyId || !keySecret) {
      res.status(400).json({ error: 'Razorpay credentials not configured on server' });
      return;
    }
    try {
      const { amountInr, receipt } = req.body as { amountInr?: number; receipt?: string };
      const amountPaise = Math.round(Number(amountInr) * 100);
      if (!Number.isFinite(amountPaise) || amountPaise < 100) {
        res.status(400).json({ error: 'Invalid order amount' });
        return;
      }
      const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const resp = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: String(receipt || `fp_${Date.now()}`).slice(0, 40),
        }),
      });
      if (!resp.ok) {
        const text = await resp.text();
        res.status(502).json({ error: `Razorpay API error: ${text.slice(0, 200)}` });
        return;
      }
      const orderData = (await resp.json()) as Record<string, unknown>;
      res.json(orderData);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Razorpay order creation failed' });
    }
  });

  // Verify Razorpay Payment Signature
  app.post('/api/payments/razorpay/verify', requireAuth, (req, res) => {
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!keySecret) {
      res.status(400).json({ error: 'Razorpay credentials not configured' });
      return;
    }
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
    };
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      res.status(400).json({ error: 'Missing Razorpay signature parameters' });
      return;
    }
    const expected = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf-8');
    const actualBuf = Buffer.from(razorpay_signature, 'utf-8');
    const valid = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
    if (!valid) {
      res.status(400).json({ verified: false, error: 'Invalid payment signature' });
      return;
    }
    res.json({ verified: true, paymentId: razorpay_payment_id });
  });

  // Transactional Email Notification Dispatcher (Customer + Project Owner)
  app.post('/api/notifications/email', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        eventKey,
        eventType,
        recipientEmail,
        notifyOwner,
        orderNumber,
        customerName,
        restaurantName,
        status,
        items,
        subtotal,
        deliveryFee,
        tax,
        discount,
        finalAmount,
        paymentMethod,
        deliveryAddressText,
        summaryText,
      } = req.body as EmailTemplateInput & {
        eventKey?: string;
        recipientEmail?: string;
        notifyOwner?: boolean;
      };

      if (!eventKey || !eventType || !recipientEmail) {
        res.status(400).json({ error: 'Missing eventKey, eventType, or recipientEmail' });
        return;
      }

      const subject = orderNumber
        ? `FOODPLATE #${orderNumber} — ${status || eventType}`
        : `FOODPLATE Notification — ${eventType}`;

      const customerHtml = buildFoodplateEmailHtml({
        eventType,
        orderNumber,
        customerName,
        restaurantName,
        status,
        items,
        subtotal,
        deliveryFee,
        tax,
        discount,
        finalAmount,
        paymentMethod,
        deliveryAddressText,
        summaryText,
      });

      const customerResult = await dispatchEmail({
        eventKey,
        to: recipientEmail,
        subject,
        html: customerHtml,
      });

      let ownerResult: { status: string; provider: string; errorMessage?: string } | null = null;
      if (notifyOwner) {
        const ownerEmails = Array.from(
          new Set([
            process.env.OWNER_NOTIFICATION_EMAIL?.trim() || OWNER_DEFAULT_EMAIL,
            'krithika08282008@gmail.com',
          ])
        );
        const ownerSubject = `[FOODPLATE Admin] ${eventType}${orderNumber ? ` #${orderNumber}` : ''}`;
        const ownerHtml = buildFoodplateEmailHtml({
          eventType: `Admin Alert: ${eventType}`,
          orderNumber,
          restaurantName,
          status: status || eventType,
          subtotal,
          deliveryFee,
          tax,
          discount,
          finalAmount,
          paymentMethod,
          summaryText: summaryText || `Operational event ${eventType} triggered on FOODPLATE.`,
        });
        ownerResult = await dispatchEmail({
          eventKey: `${eventKey}__owner`,
          to: ownerEmails[0],
          subject: ownerSubject,
          html: ownerHtml,
        });
      }

      res.json({
        customerResult,
        ownerResult,
        subject,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Email notification failed' });
    }
  });

  // Vite Middleware (dev) vs Static Serve (production)
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FOODPLATE full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FOODPLATE server:', err);
  process.exit(1);
});
