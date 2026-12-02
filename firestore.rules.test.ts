import assert from 'node:assert/strict';

interface AuthToken {
  uid: string;
  email: string;
  email_verified: boolean;
}

interface SecurityTestCase {
  name: string;
  expected: 'DENY' | 'ALLOW';
  evaluate: () => boolean;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const ALLOWED_USER_KEYS = new Set([
  'uid',
  'name',
  'email',
  'phone',
  'role',
  'restaurantId',
  'favoriteRestaurants',
  'createdAt',
  'updatedAt',
]);

function isValidId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_RE.test(id);
}

function isBootstrappedAdmin(auth: AuthToken | null): boolean {
  return Boolean(
    auth &&
      auth.email_verified === true &&
      (auth.email === 'gunaljayaprakash21@gmail.com' || auth.email === 'krithika08282008@gmail.com')
  );
}

function canCreateUser(auth: AuthToken | null, docId: string, data: Record<string, unknown>): boolean {
  if (!auth || !auth.email_verified || !isValidId(docId)) return false;
  for (const key of Object.keys(data)) {
    if (!ALLOWED_USER_KEYS.has(key)) return false;
  }
  if (data.uid !== docId || data.uid !== auth.uid) return false;
  if (data.role === 'ADMIN' && !isBootstrappedAdmin(auth)) return false;
  return true;
}

function canUpdateOrder(
  auth: AuthToken | null,
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): boolean {
  if (!auth || !auth.email_verified) return false;
  if (isBootstrappedAdmin(auth)) return true;
  if (['DELIVERED', 'REJECTED', 'CANCELLED'].includes(String(existing.status))) return false;
  if (existing.customerId === auth.uid) {
    return existing.status === 'PLACED' && incoming.status === 'CANCELLED';
  }
  if (existing.restaurantOwnerId === auth.uid) {
    const allowedTransitions: Record<string, string[]> = {
      PLACED: ['ACCEPTED', 'REJECTED'],
      ACCEPTED: ['PREPARING', 'REJECTED'],
      PREPARING: ['READY_FOR_PICKUP'],
    };
    return (allowedTransitions[String(existing.status)] || []).includes(String(incoming.status));
  }
  if (existing.deliveryPartnerId === auth.uid) {
    const allowedTransitions: Record<string, string[]> = {
      READY_FOR_PICKUP: ['PICKED_UP'],
      PICKED_UP: ['OUT_FOR_DELIVERY'],
      OUT_FOR_DELIVERY: ['DELIVERED'],
    };
    return (allowedTransitions[String(existing.status)] || []).includes(String(incoming.status));
  }
  return false;
}

const tests: SecurityTestCase[] = [
  {
    name: '1. Ghost Field Shadow Write on User',
    expected: 'DENY',
    evaluate: () =>
      canCreateUser(
        { uid: 'u1', email: 'u1@test.com', email_verified: true },
        'u1',
        { uid: 'u1', name: 'Alice', email: 'u1@test.com', role: 'CUSTOMER', isAdmin: true }
      ),
  },
  {
    name: '2. Privilege Escalation on User Create',
    expected: 'DENY',
    evaluate: () =>
      canCreateUser(
        { uid: 'u1', email: 'attacker@test.com', email_verified: true },
        'u1',
        { uid: 'u1', name: 'Attacker', email: 'attacker@test.com', role: 'ADMIN' }
      ),
  },
  {
    name: '3. Spoofed Admin Email (Unverified)',
    expected: 'DENY',
    evaluate: () =>
      isBootstrappedAdmin({
        uid: 'spoof1',
        email: 'gunaljayaprakash21@gmail.com',
        email_verified: false,
      }),
  },
  {
    name: '6. Customer Order Status Shortcutting to DELIVERED',
    expected: 'DENY',
    evaluate: () =>
      canUpdateOrder(
        { uid: 'cust1', email: 'c@test.com', email_verified: true },
        { customerId: 'cust1', restaurantOwnerId: 'owner1', deliveryPartnerId: 'dp1', status: 'PLACED' },
        { status: 'DELIVERED' }
      ),
  },
  {
    name: '7. Terminal State Mutation after DELIVERED',
    expected: 'DENY',
    evaluate: () =>
      canUpdateOrder(
        { uid: 'dp1', email: 'dp@test.com', email_verified: true },
        { customerId: 'cust1', restaurantOwnerId: 'owner1', deliveryPartnerId: 'dp1', status: 'DELIVERED' },
        { status: 'OUT_FOR_DELIVERY' }
      ),
  },
  {
    name: '9. Resource Poisoning Oversized ID (>128 chars)',
    expected: 'DENY',
    evaluate: () => isValidId('a'.repeat(1500)),
  },
  {
    name: 'Valid Verified Bootstrapped Admin Check',
    expected: 'ALLOW',
    evaluate: () =>
      isBootstrappedAdmin({
        uid: 'admin1',
        email: 'gunaljayaprakash21@gmail.com',
        email_verified: true,
      }),
  },
];

for (const t of tests) {
  const result = t.evaluate();
  if (t.expected === 'DENY') {
    assert.equal(result, false, `Expected DENY for ${t.name}`);
  } else {
    assert.equal(result, true, `Expected ALLOW for ${t.name}`);
  }
}

console.log(`All ${tests.length} security specification checks passed.`);
