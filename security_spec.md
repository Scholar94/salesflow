# SALESFLOW 360 — Security Specification & Threat Model

## 1. Data Invariants
1. **Tenant Isolation**: Every business record (`branches`, `customers`, `products`, `sales`, `suppliers`, `accounts`, `journalEntries`, `expenses`, `employees`, `onlineOrders`, `auditLogs`, etc.) lives under `/tenants/{tenantId}/...` and carries an immutable `tenantId` matching the parent `{tenantId}` path.
2. **Membership & Role Gate**: A user can only read or write tenant subcollections if an active membership document exists at `/tenants/{tenantId}/members/{request.auth.uid}` with `status == 'active'`.
3. **Privilege Escalation Prevention**: Users cannot assign themselves `isSuperAdmin: true` on `/platformUsers/{userId}` or elevate their own `role` / `permissions` on `/tenants/{tenantId}/members/{memberId}`.
4. **Immutable Audit Trail & Financial Records**: Records in `/tenants/{tenantId}/auditLogs/{logId}`, `/journalEntries/{entryId}`, `/customerAccountTransactions/{txId}`, `/storeCreditTransactions/{scTxId}`, and `/creditApprovals/{approvalId}` are append-only (`allow update, delete: if false;`). Completed sales cannot be silently overwritten (`existing().status == 'completed'` restricts non-admin updates strictly to authorized refund or debt-settlement fields; `creditApprovals` creation is restricted to finance/credit managers).
5. **Super Admin Privacy Boundary**: The Platform Super Admin (`awopejumichaelo@gmail.com` with `email_verified == true` or verified `/platformUsers/{uid}.isSuperAdmin == true`) can manage tenant lifecycle (`status`, `packageTier`) and support tickets, but CANNOT read tenant customer/financial/employee subcollections unless `tenant.supportAccessEnabled == true`.
6. **ID & Payload Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`size <= 128`). Every string field has strict `.size()` bounds. No shadow/ghost fields allowed (`keys().hasOnly(...)` / `keys().size() <= 55`).

## 2. The "Dirty Dozen" Attack Payloads
1. **Cross-Tenant Read**: User A (member of `tenant-1`) queries `/tenants/tenant-2/sales` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Write Spoofing**: User A tries to create `/tenants/tenant-2/customers/c1` with `tenantId: "tenant-1"` -> `PERMISSION_DENIED`.
3. **Self-Privilege Escalation (Super Admin)**: User creates `/platformUsers/{uid}` with `isSuperAdmin: true` -> `PERMISSION_DENIED`.
4. **Self-Role Elevation (Member)**: Cashier updates `/tenants/{tid}/members/{uid}` changing `role` from `"cashier"` to `"business_owner"` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: User creates a product with an extra undocumented field `backdoorFlag: true` -> `PERMISSION_DENIED`.
6. **Audit Log Tampering**: Owner attempts to `update` or `delete` `/tenants/{tid}/auditLogs/{logId}` -> `PERMISSION_DENIED`.
7. **Completed Sale Overwrite**: Cashier attempts to `update` a completed sale's `total` from `500` to `50` -> `PERMISSION_DENIED`.
8. **Unverified Email Spoof**: Request with `email: "awopejumichaelo@gmail.com"` and `email_verified: false` attempts Super Admin action -> `PERMISSION_DENIED`.
9. **ID Poisoning / DoW**: Write to `/tenants/{tid}/products/{1.5KB_junk_id}` -> `PERMISSION_DENIED`.
10. **PII Leak (Blanket Read)**: Signed-in user reads `/platformUsers/{otherUid}` -> `PERMISSION_DENIED`.
11. **Unscoped List Query**: Signed-in user lists `/tenants` or `/supportTickets` without ownership/admin gate -> `PERMISSION_DENIED`.
12. **Super Admin Unauthorized Tenant Snooping**: Super Admin attempts to read `/tenants/{tid}/customers` when `supportAccessEnabled` is `false` -> `PERMISSION_DENIED`.
