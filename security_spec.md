# FOODPLATE Security Specification (Payload-First TDD)

## 1. Core Data Invariants

1. **Identity & Privilege Escalation Prevention**: A user creating their own `/users/{userId}` document may register as `CUSTOMER`, `RESTAURANT_OWNER`, or `DELIVERY_PARTNER` via explicit registration workflows, or `ADMIN` only if their verified token email matches a bootstrapped admin email. A non-admin user can NEVER elevate their `role` to `ADMIN` on update.
2. **Restaurant Ownership**: A `food_items` document cannot be created or updated unless `ownerId == request.auth.uid` AND the parent `/restaurants/{restaurantId}` exists and has `ownerId == request.auth.uid` (or the caller is `ADMIN`).
3. **Order Integrity & Status Machine**:
   - An order can only be created by the verified customer (`customerId == request.auth.uid`) with `status == 'PLACED'`, valid positive `finalAmount`, bounded `items` array (`1..50`), and `createdAt == request.time`.
   - Orders cannot be modified after reaching terminal states (`DELIVERED`, `REJECTED`, `CANCELLED`) unless modified by an Admin.
   - Restaurant owners may only transition orders belonging to their restaurant (`restaurantOwnerId == request.auth.uid`) through restaurant states (`ACCEPTED`, `PREPARING`, `READY_FOR_PICKUP`, `REJECTED`) or assign a delivery partner.
   - Delivery partners may only transition orders assigned to them (`deliveryPartnerId == request.auth.uid`) through delivery states (`PICKED_UP`, `OUT_FOR_DELIVERY`, `DELIVERED`).
4. **PII Isolation**: Private user documents (`/users/{uid}`), delivery addresses (`/addresses/{id}`), payments (`/payments/{id}`), and notifications (`/notifications/{id}`) are strictly readable only by the owning user or an Admin.
5. **Query Enforcer**: `allow list` rules on `/orders`, `/addresses`, `/payments`, `/notifications`, and `/email_logs` strictly filter against `resource.data` without `get()` or `exists()` calls.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Ghost Field Shadow Write on User**: Customer creates `/users/u1` with `{ ..., isAdmin: true, shadowFlag: 1 }` -> MUST DENY.
2. **Privilege Escalation Update**: Customer updates `/users/u1` changing `role` from `CUSTOMER` to `ADMIN` -> MUST DENY.
3. **Spoofed Admin Email (Unverified)**: Attacker with `email: "gunaljayaprakash21@gmail.com"` and `email_verified: false` tries to list `/orders` -> MUST DENY.
4. **Cross-Customer Order Read**: User B tries `get(/orders/order_of_user_A)` -> MUST DENY.
5. **Unscoped List Query on Orders**: User A calls `list(/orders)` without matching `customerId`/`restaurantOwnerId`/`deliveryPartnerId` -> MUST DENY.
6. **Order Status Shortcutting / Hijack**: Customer updates `/orders/o1` from `PLACED` directly to `DELIVERED` -> MUST DENY.
7. **Terminal State Mutation**: Delivery partner tries to mutate `/orders/o1` after `status == 'DELIVERED'` -> MUST DENY.
8. **Foreign Restaurant Menu Poisoning**: Restaurant Owner A tries to create `/food_items/f1` for `restaurantId` owned by Owner B -> MUST DENY.
9. **Resource Poisoning / Oversized ID**: Attacker tries to write `/orders/<1500_char_id>` -> MUST DENY via `isValidId()`.
10. **Client Timestamp Forgery**: Customer creates `/orders/o1` with backdated `createdAt` instead of `request.time` -> MUST DENY.
11. **PII Address Scraping**: Authenticated User B tries `get(/addresses/addr_of_user_A)` -> MUST DENY.
12. **Coupon Manipulation**: Non-admin user tries to create or alter `/coupons/FREE100` -> MUST DENY.
