import { ExpenseCategory, PackageTier, PermissionKey, PipelineStage, RoleKey } from '../types/erp';

export const APP_VERSION = '3.6.0';
export const SCHEMA_VERSION = '2026.2';
export const SUPER_ADMIN_EMAIL = 'awopejumichaelo@gmail.com';
export const DEMO_TENANT_ID = 'demo-retail-01';

export interface CurrencyConfig {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
  rateToUSD: number;
}

export const SUPPORTED_CURRENCIES: CurrencyConfig[] = [
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', decimals: 2, rateToUSD: 1550 },
  { code: 'USD', name: 'US Dollar', symbol: '$', decimals: 2, rateToUSD: 1 },
  { code: 'GBP', name: 'British Pound', symbol: '£', decimals: 2, rateToUSD: 0.79 },
  { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2, rateToUSD: 0.92 },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: '₵', decimals: 2, rateToUSD: 15.2 },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', decimals: 2, rateToUSD: 18.1 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimals: 2, rateToUSD: 1.38 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', decimals: 2, rateToUSD: 1.54 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', decimals: 2, rateToUSD: 84.5 },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', decimals: 2, rateToUSD: 129.0 },
];

export const BUSINESS_CATEGORIES = [
  'Retail',
  'Wholesale',
  'Supermarket',
  'Fashion',
  'Electronics',
  'Restaurant',
  'Food and beverages',
  'Cosmetics',
  'Pharmacy',
  'Manufacturing',
  'Distribution',
  'Education',
  'Services',
  'Construction',
  'Automotive',
  'Hospitality',
  'General trading',
  'Other',
];

export const PIPELINE_STAGES: PipelineStage[] = [
  'New Lead',
  'Contacted',
  'Interested',
  'Qualified',
  'Quotation Sent',
  'Negotiation',
  'Won',
  'Lost',
];

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Rent',
  'Electricity',
  'Water',
  'Transportation',
  'Salaries',
  'Internet',
  'Marketing',
  'Repairs',
  'Maintenance',
  'Utilities',
  'Office supplies',
  'Other',
];

export const ALL_APP_MODULES = [
  'dashboard',
  'pos',
  'sales',
  'storefront',
  'crm',
  'leads',
  'pipeline',
  'loyalty',
  'products',
  'inventory',
  'suppliers',
  'purchases',
  'finance',
  'customer_accounts',
  'payments',
  'reconciliation',
  'accounting',
  'employees',
  'branches',
  'reports',
  'analytics',
  'automations',
  'backup',
  'audit',
  'settings',
  'help',
] as const;

export const APP_MODULE_DIRECTORY: Array<{
  key: (typeof ALL_APP_MODULES)[number];
  label: string;
  group: string;
  to: string;
  description: string;
}> = [
  { key: 'dashboard', label: 'Dashboard', group: 'Overview', to: '/', description: 'Executive KPIs, revenue charts & quick workspace launch' },
  { key: 'pos', label: 'POS Terminal', group: 'Sales & POS', to: '/pos', description: 'Fast barcode checkout, split payments, customer summary & shifts' },
  { key: 'sales', label: 'Sales & Invoices', group: 'Sales & POS', to: '/sales', description: 'Completed invoices, drafts/quotations, detailed receipts & refunds' },
  { key: 'storefront', label: 'Online Storefront', group: 'Sales & POS', to: '/storefront', description: 'Customer web catalog, promo codes & manual order verification' },
  { key: 'crm', label: 'Customers', group: 'CRM & Growth', to: '/crm', description: 'Customer 360 directory, CSV import, notes & credit profiles' },
  { key: 'leads', label: 'Leads', group: 'CRM & Growth', to: '/leads', description: 'Inbound prospect capture, scoring & pipeline conversion' },
  { key: 'pipeline', label: 'Sales Pipeline', group: 'CRM & Growth', to: '/pipeline', description: 'Drag-and-drop Kanban deal stages & weighted sales forecast' },
  { key: 'loyalty', label: 'Loyalty & Rewards', group: 'CRM & Growth', to: '/loyalty', description: 'Bronze-to-Platinum tiers, points earning & POS redemptions' },
  { key: 'products', label: 'Products & Catalog', group: 'Inventory & Supply', to: '/products', description: 'Multi-tier pricing, variants, expiry & barcode/QR labels' },
  { key: 'inventory', label: 'Inventory & Stock', group: 'Inventory & Supply', to: '/inventory', description: 'Branch stock balances, cycle counts, transfers & alerts' },
  { key: 'suppliers', label: 'Suppliers', group: 'Inventory & Supply', to: '/suppliers', description: 'Vendor directory, payment terms & supplier payables ledger' },
  { key: 'purchases', label: 'Purchasing & GRN', group: 'Inventory & Supply', to: '/purchases', description: 'Purchase orders, Goods Received Notes & supplier returns' },
  { key: 'finance', label: 'Finance & Cashbook', group: 'Finance & Teams', to: '/finance', description: 'Cash/bank balances, operating expenses & AR/AP overview' },
  { key: 'customer_accounts', label: 'Customer Accounts', group: 'Finance & Teams', to: '/customer-accounts', description: 'Statements, multi-invoice debt collection, advances & store credit' },
  { key: 'payments', label: 'Payments & Analytics', group: 'Finance & Teams', to: '/payments', description: '12 payment KPIs, 11 financial reports, custom methods & reversals' },
  { key: 'reconciliation', label: 'Reconciliation', group: 'Finance & Teams', to: '/reconciliation', description: 'Manual bank/card reference verification & shift variance audit' },
  { key: 'accounting', label: 'Accounting & Ledger', group: 'Finance & Teams', to: '/accounting', description: 'Double-entry journals, Chart of Accounts, Trial Balance & P&L' },
  { key: 'employees', label: 'Employees & HR', group: 'Finance & Teams', to: '/employees', description: 'Staff invitations, 15-role RBAC, commissions, leave & payroll' },
  { key: 'branches', label: 'Branches', group: 'Finance & Teams', to: '/branches', description: 'Multi-store locations, warehouses & branch revenue comparison' },
  { key: 'reports', label: 'Reports & Exports', group: 'Intelligence & System', to: '/reports', description: 'Sales, P&L, valuation, AR/AP & staff reports in PDF/Excel/CSV' },
  { key: 'analytics', label: 'Smart Analytics', group: 'Intelligence & System', to: '/analytics', description: 'Local demand forecasting, SKU velocity & anomaly checks' },
  { key: 'automations', label: 'Automations', group: 'Intelligence & System', to: '/automations', description: 'Low-stock & overdue alerts plus WhatsApp/Email outreach' },
  { key: 'backup', label: 'Backup & Restore', group: 'Intelligence & System', to: '/backup', description: 'Portable JSON full snapshots, CSV/Excel exports & restore' },
  { key: 'audit', label: 'Audit & Diagnostics', group: 'Intelligence & System', to: '/audit', description: 'Immutable audit trail, offline sync queue & terminal registry' },
  { key: 'settings', label: 'Settings', group: 'Intelligence & System', to: '/settings', description: 'Branding, overpayment/offline policies, modules, RBAC & GDPR/NDPA' },
  { key: 'help', label: 'Help & Support', group: 'Intelligence & System', to: '/help', description: '28-section manual, downloadable Guide PDF & support tickets' },
];

export const PACKAGE_TIERS: Record<
  PackageTier,
  {
    label: string;
    audience: string;
    modules: string[];
    description: string;
  }
> = {
  starter: {
    label: 'Starter',
    audience: 'Single-store shops & micro-retailers',
    modules: [...ALL_APP_MODULES],
    description: 'Full 26-section suite ready out of the box for single-branch retail and rapid POS operations.',
  },
  professional: {
    label: 'Professional',
    audience: 'Growing commercial businesses',
    modules: [...ALL_APP_MODULES],
    description: 'Full 26-section suite with CRM pipeline, procurement, split/advance/store-credit payments, and HR.',
  },
  business: {
    label: 'Business',
    audience: 'Multi-branch retail & distribution',
    modules: [...ALL_APP_MODULES],
    description: 'Full 26-section suite with multi-branch transfers, accounting ledger, reconciliation, loyalty, and storefront.',
  },
  enterprise: {
    label: 'Enterprise',
    audience: 'Multi-company & franchised groups',
    modules: [...ALL_APP_MODULES],
    description: 'Complete 26-section enterprise suite with consolidated BI, reconciliation, audit trails, automations, and white-label controls.',
  },
};

export const ALL_PAYMENT_PERMISSIONS: PermissionKey[] = [
  'view_customer_balances',
  'view_customer_debt',
  'view_advance_payments',
  'view_store_credit',
  'create_credit_sales',
  'approve_credit_sales',
  'override_credit_limits',
  'receive_customer_payments',
  'issue_store_credit',
  'redeem_store_credit',
  'record_advance_payments',
  'refund_customers',
  'reverse_payments',
  'reconcile_payments',
  'export_account_statements',
];

export const ROLE_DEFINITIONS: Record<
  RoleKey,
  { label: string; permissions: PermissionKey[]; branchScoped: boolean }
> = {
  super_admin: {
    label: 'Platform Super Administrator',
    permissions: [
      'view', 'create', 'edit', 'delete', 'approve', 'export', 'print', 'refund', 'discount',
      'finance_access', 'user_management', 'branch_management', 'system_settings',
      ...ALL_PAYMENT_PERMISSIONS,
    ],
    branchScoped: false,
  },
  business_owner: {
    label: 'Business Owner',
    permissions: [
      'view', 'create', 'edit', 'delete', 'approve', 'export', 'print', 'refund', 'discount',
      'finance_access', 'user_management', 'branch_management', 'system_settings',
      ...ALL_PAYMENT_PERMISSIONS,
    ],
    branchScoped: false,
  },
  company_admin: {
    label: 'Company Administrator',
    permissions: [
      'view', 'create', 'edit', 'delete', 'approve', 'export', 'print', 'refund', 'discount',
      'finance_access', 'user_management', 'branch_management', 'system_settings',
      ...ALL_PAYMENT_PERMISSIONS,
    ],
    branchScoped: false,
  },
  general_manager: {
    label: 'General Manager',
    permissions: [
      'view', 'create', 'edit', 'approve', 'export', 'print', 'refund', 'discount',
      'finance_access', 'branch_management',
      ...ALL_PAYMENT_PERMISSIONS,
    ],
    branchScoped: false,
  },
  branch_manager: {
    label: 'Branch Manager',
    permissions: [
      'view', 'create', 'edit', 'approve', 'export', 'print', 'refund', 'discount',
      'view_customer_balances', 'view_customer_debt', 'view_advance_payments', 'view_store_credit',
      'create_credit_sales', 'approve_credit_sales', 'override_credit_limits',
      'receive_customer_payments', 'issue_store_credit', 'redeem_store_credit',
      'record_advance_payments', 'refund_customers', 'reconcile_payments', 'export_account_statements',
    ],
    branchScoped: true,
  },
  accountant: {
    label: 'Accountant',
    permissions: [
      'view', 'create', 'edit', 'approve', 'export', 'print', 'finance_access', 'refund',
      'view_customer_balances', 'view_customer_debt', 'view_advance_payments', 'view_store_credit',
      'approve_credit_sales', 'receive_customer_payments', 'issue_store_credit',
      'record_advance_payments', 'refund_customers', 'reverse_payments',
      'reconcile_payments', 'export_account_statements',
    ],
    branchScoped: false,
  },
  sales_manager: {
    label: 'Sales Manager',
    permissions: [
      'view', 'create', 'edit', 'approve', 'export', 'print', 'discount',
      'view_customer_balances', 'view_customer_debt', 'view_advance_payments', 'view_store_credit',
      'create_credit_sales', 'approve_credit_sales', 'receive_customer_payments',
      'redeem_store_credit', 'record_advance_payments', 'export_account_statements',
    ],
    branchScoped: false,
  },
  sales_rep: {
    label: 'Sales Representative',
    permissions: [
      'view', 'create', 'edit', 'print',
      'view_customer_balances', 'view_customer_debt', 'view_advance_payments', 'view_store_credit',
      'create_credit_sales', 'redeem_store_credit', 'record_advance_payments',
    ],
    branchScoped: true,
  },
  cashier: {
    label: 'Cashier',
    permissions: [
      'view', 'create', 'print',
      'view_customer_balances', 'view_customer_debt', 'view_advance_payments', 'view_store_credit',
      'receive_customer_payments', 'redeem_store_credit', 'record_advance_payments',
    ],
    branchScoped: true,
  },
  inventory_manager: {
    label: 'Inventory Manager',
    permissions: ['view', 'create', 'edit', 'approve', 'export', 'print'],
    branchScoped: false,
  },
  storekeeper: {
    label: 'Storekeeper',
    permissions: ['view', 'create', 'edit', 'print'],
    branchScoped: true,
  },
  procurement_officer: {
    label: 'Procurement Officer',
    permissions: ['view', 'create', 'edit', 'export', 'print'],
    branchScoped: false,
  },
  auditor: {
    label: 'Auditor',
    permissions: [
      'view', 'export', 'print', 'finance_access',
      'view_customer_balances', 'view_customer_debt', 'view_advance_payments', 'view_store_credit',
      'export_account_statements',
    ],
    branchScoped: false,
  },
  customer_support: {
    label: 'Customer Support',
    permissions: [
      'view', 'create', 'edit',
      'view_customer_balances', 'view_customer_debt', 'view_advance_payments', 'view_store_credit',
      'export_account_statements',
    ],
    branchScoped: false,
  },
  read_only: {
    label: 'Read-only User',
    permissions: ['view', 'view_customer_balances'],
    branchScoped: true,
  },
};

export const DEFAULT_CHART_OF_ACCOUNTS = [
  { code: '1000', name: 'Cash on Hand', type: 'asset' as const, isSystem: true },
  { code: '1010', name: 'Bank Accounts', type: 'asset' as const, isSystem: true },
  { code: '1020', name: 'Card & POS Terminal Clearing', type: 'asset' as const, isSystem: true },
  { code: '1100', name: 'Accounts Receivable', type: 'asset' as const, isSystem: true },
  { code: '1200', name: 'Inventory Asset', type: 'asset' as const, isSystem: true },
  { code: '2000', name: 'Accounts Payable', type: 'liability' as const, isSystem: true },
  { code: '2100', name: 'Tax Liabilities', type: 'liability' as const, isSystem: true },
  { code: '2200', name: 'Customer Advances Liability', type: 'liability' as const, isSystem: true },
  { code: '2210', name: 'Store Credit Liability', type: 'liability' as const, isSystem: true },
  { code: '3000', name: 'Owner Capital', type: 'equity' as const, isSystem: true },
  { code: '3100', name: 'Retained Earnings', type: 'equity' as const, isSystem: true },
  { code: '4000', name: 'Sales Revenue', type: 'revenue' as const, isSystem: true },
  { code: '4100', name: 'Sales Returns & Allowances', type: 'revenue' as const, isSystem: true },
  { code: '5000', name: 'Cost of Goods Sold', type: 'expense' as const, isSystem: true },
  { code: '6000', name: 'Operating Expenses', type: 'expense' as const, isSystem: true },
];
