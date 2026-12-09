# Security Specification — SyncInvoice Multi-Company Accounting

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every `Company`, `Invoice`, and `SyncLog` document belongs to a single `ownerId` (`request.auth.uid`). Accountants can never read, list, update, or delete another firm's client companies or invoices.
2. **Referential Integrity**: An `Invoice` cannot be created unless its `companyId` references an existing document in `/companies/{companyId}` owned by the same authenticated user.
3. **Immutable Audit Trail**: `SyncLog` documents cannot be modified after creation; `createdAt`, `ownerId`, and `companyId` are immutable across all entities.
4. **Temporal Integrity**: `createdAt` on create and `updatedAt` on update must strictly equal Firestore `request.time`.
5. **Privilege Escalation Prevention**: Users cannot assign themselves `role: 'admin'` in `/users/{userId}` and cannot write to `/admins/{adminId}`.
6. **Cancelled Invoice Protection**: Once an invoice's `invoiceStatus` is `cancelled`, financial fields (`subtotal`, `vatAmount`, `totalAmount`) are locked from non-admin edits.
7. **Admin-Only Promo Banner Management**: Only verified admins (`isAdmin()`) may create, update, delete, or read inactive drafts in `/promoBanners/{bannerId}`. Non-admin users and desktop clients can only read banners where `active == true`, and URLs must strictly match safe `http(s)` or `tel:` schemes.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Company Create**: Create `/companies/comp_1` with `ownerId: "victim_uid"`. Expected: `PERMISSION_DENIED`.
2. **Ghost / Shadow Field Injection**: Update `/companies/comp_1` adding `{ isPremium: true }`. Expected: `PERMISSION_DENIED`.
3. **Role Self-Escalation**: Create `/users/{uid}` with `role: "admin"`. Expected: `PERMISSION_DENIED`.
4. **Unverified Email Write**: Authenticated user with `email_verified: false` creating a company. Expected: `PERMISSION_DENIED`.
5. **Orphaned Invoice Creation**: Create `/invoices/inv_1` referencing nonexistent `companyId: "ghost_co"`. Expected: `PERMISSION_DENIED`.
6. **Cross-Tenant Invoice Attachment**: Create `/invoices/inv_2` referencing another user's `companyId`. Expected: `PERMISSION_DENIED`.
7. **ID Poisoning**: Create `/companies/bad$id..123` with invalid characters or >128 chars. Expected: `PERMISSION_DENIED`.
8. **Timestamp Forgery**: Create `/companies/comp_2` with client timestamp `createdAt != request.time`. Expected: `PERMISSION_DENIED`.
9. **Immutable Field Tampering**: Update `/invoices/inv_1` changing `companyId` or `createdAt`. Expected: `PERMISSION_DENIED`.
10. **Array Exhaustion (Denial of Wallet)**: Create `/invoices/inv_3` with `riskFlags` length > 10 or `items` length > 50. Expected: `PERMISSION_DENIED`.
11. **Cancelled Financial Tampering**: Update `totalAmount` on an invoice whose `existing().invoiceStatus == 'cancelled'`. Expected: `PERMISSION_DENIED`.
12. **Cross-User PII Read & Unscoped List**: User B attempting `get` on `/users/{userA}` or unscoped `list` on `/companies`. Expected: `PERMISSION_DENIED`.
13. **Non-Admin Promo Banner Tampering & XSS URL**: Non-admin user creating `/promoBanners/ad_1` or admin submitting `linkUrl: "javascript:alert(1)"`. Expected: `PERMISSION_DENIED`.
14. **Draft Banner Scraping**: Non-admin attempting `get` or unscoped `list` of `/promoBanners` where `active == false`. Expected: `PERMISSION_DENIED`.
15. **Banner Asset Abuse / Oversized Payload**: Non-admin uploading to `/promoBannerAssets/a1`, updating an existing immutable asset, or uploading an SVG/HTML data URL or >260KB payload. Expected: `PERMISSION_DENIED`.
