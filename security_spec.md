# Firestore Security Specification — NetPulse NOC

## 1. Data Invariants
1. **Verified Identity Only**: Every read and write requires `request.auth != null && request.auth.token.email_verified == true`.
2. **No Self-Assigned Admin Roles**: Only the bootstrapped super-admin (`puterapratama11@gmail.com` with verified email) can create, modify, or revoke documents in `/admins/{adminId}`.
3. **Tenant/Owner Isolation & PII Protection**: Customer PII (`phone`, `address`, `pppoeUser`) and billing records are strictly readable and writable only by the verified document owner (`ownerId == request.auth.uid`) or a verified admin (`isAdmin()`). Blanket `isSignedIn()` reads are prohibited.
4. **No `get()` or `exists()` in `allow list`**: Collection queries validate `resource.data.ownerId == request.auth.uid` or `isBootstrappedAdmin()` directly on `resource.data`.
5. **Relational Integrity**:
   - A `customer` cannot be created unless its referenced `service_plans/{planId}` exists (or is created in the same atomic batch via `existsAfter`).
   - An `invoice` cannot be created unless its referenced `customers/{customerId}` exists (or is created in the same atomic batch via `existsAfter`).
   - An `installation` cannot be created unless its referenced `service_plans/{planId}` exists (or is created in the same atomic batch via `existsAfter`).
   - A `wa_log` cannot be created unless its referenced `invoices/{invoiceId}` and `customers/{customerId}` exist (or are created in the same batch).
6. **Temporal & Ownership Immutability**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update; `ownerId` must equal `request.auth.uid` on create and remain immutable on update.
7. **Terminal State Protection**: Once an `invoice` reaches `status == 'paid'`, non-admin updates cannot revert it back to `unpaid` or `overdue`, and once a `customer` is `terminated`, non-admin updates cannot mutate billing cycle fields without admin override.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Email Admin Spoof**: Token claims `email: "puterapratama11@gmail.com"` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Self-Privilege Escalation**: Authenticated non-admin attempts `setDoc('/admins/attackerUid', { uid: 'attackerUid', role: 'super_admin', ... })` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Customer**: `create` on `/customers/cust_1` includes extra ghost field `isVerified: true` -> `PERMISSION_DENIED` (`hasOnly` rejection).
4. **Cross-Tenant PII Read (`get`)**: User B attempts `getDoc('/customers/userA_cust')` where `ownerId == 'userA'` -> `PERMISSION_DENIED`.
5. **Blanket Collection Scrape (`list`)**: User B queries `/customers` without `where('ownerId', '==', userB)` -> `PERMISSION_DENIED`.
6. **ID Poisoning Attack**: Create document at `/customers/` with 200-char ID or invalid characters `cust$../bad` -> `PERMISSION_DENIED` (`isValidId`).
7. **Client Timestamp Forgery**: Create customer with `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
8. **Owner Hijack on Update**: Update `/customers/cust_1` changing `ownerId` from `userA` to `userB` -> `PERMISSION_DENIED`.
9. **Orphaned Invoice Injection**: Create `/invoices/inv_99` referencing nonexistent `customerId: "ghost_customer"` -> `PERMISSION_DENIED`.
10. **Value Type Poisoning on Whitelisted Update**: Update `/invoices/inv_1` setting `status: 12345` or `amount: "free"` -> `PERMISSION_DENIED` (`isValidInvoice`).
11. **1MB Resource Exhaustion String**: Create `/installations/inst_1` with `ontNotes` length > 300 chars -> `PERMISSION_DENIED`.
12. **Audit Log Tampering**: Attempt `update` or `delete` on `/wa_logs/log_1` -> `PERMISSION_DENIED`.
