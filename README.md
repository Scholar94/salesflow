# SALESFLOW 360

**One Platform. Every Sale. Every Customer. Every Business.**

SALESFLOW 360 is an international, multi-tenant, offline-first, PWA-installable SaaS business platform unifying CRM, Point of Sale (POS), Inventory & Warehousing, Purchasing, Double-Entry Accounting, HR & Commissions, Multi-Branch Operations, E-Commerce Storefront, Loyalty, Automations, Backups, and Platform Governance — running on zero-cost open-source infrastructure and Firebase Spark.

## Core Capabilities
- **Multi-Tenant & Multi-Branch**: Isolated business workspaces with 15 RBAC roles, branch/warehouse switching, and email-bound team invitations.
- **Offline-First POS & Sync**: Dexie.js (IndexedDB) local ledger + idempotent Firestore sync queue (`pending`, `syncing`, `synced`, `failed`) with automatic free-tier quota pause protection.
- **Double-Entry Accounting**: System & custom Chart of Accounts, automated journal entries on sales/refunds/GRNs/expenses/debt payments, immutable journal reversals, Trial Balance, P&L, and Balance Sheet.
- **CRM, Leads & Pipeline**: Customer credit limits, accounts receivable, 8-stage Kanban sales pipeline, and lead-to-customer conversion.
- **Documents & Exports**: Print-ready A4 & 80mm thermal PDF invoices with QR verification, Excel (`.xlsx`), CSV, and full JSON workspace backup & validated restore.
- **PWA Installable**: Service Worker offline shell caching via `vite-plugin-pwa` for Windows, macOS, Android, and iOS.

## Quick Start
```bash
npm install
npm run dev
```

## Build & Verification
```bash
npm test
npm run lint
npm run build
```

## Firebase Spark Free-Tier Setup
1. Provision a Firebase project with **Google Sign-In** enabled under Authentication.
2. Deploy `firestore.rules` and `firestore.indexes.json` using the Firebase CLI or AI Studio deployment tools.
3. All collections enforce tenant isolation, verified email checks, and immutable financial audit trails.
4. Super Admin governance console is gated to verified email `awopejumichaelo@gmail.com`.

## Free Static Hosting (GitHub Pages / Cloudflare Pages)
Build static assets with `npm run build` and deploy the `dist/` folder directly to GitHub Pages, Cloudflare Pages, or Firebase Hosting Spark tier with zero backend server cost.
