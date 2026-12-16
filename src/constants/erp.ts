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
    modules: ['dashboard', 'pos', 'sales', 'products', 'crm', 'customer_accounts', 'inventory', 'reports', 'settings', 'help'],
    description: 'Core POS, product catalog, customers, customer wallets/balances, basic stock tracking, and sales reports.',
  },
  professional: {
    label: 'Professional',
    audience: 'Growing commercial businesses',
    modules: [
      'dashboard', 'pos', 'sales', 'products', 'crm', 'customer_accounts', 'leads', 'pipeline',
      'inventory', 'suppliers', 'purchases', 'finance', 'payments', 'employees', 'reports', 'settings', 'help',
    ],
    description: 'Adds CRM leads & Kanban pipeline, procurement, split/advance/store-credit payments, finance, and HR.',
  },
  business: {
    label: 'Business',
    audience: 'Multi-branch retail & distribution',
    modules: [
      'dashboard', 'pos', 'sales', 'products', 'crm', 'customer_accounts', 'leads', 'pipeline',
      'inventory', 'suppliers', 'purchases', 'finance', 'payments', 'reconciliation', 'accounting', 'employees',
      'branches', 'loyalty', 'automations', 'storefront', 'reports', 'backup', 'settings', 'help',
    ],
    description: 'Adds multi-branch transfers, accounting statements, payment reconciliation, loyalty, storefront, and automations.',
  },
  enterprise: {
    label: 'Enterprise',
    audience: 'Multi-company & franchised groups',
    modules: [
      'dashboard', 'pos', 'sales', 'products', 'crm', 'customer_accounts', 'leads', 'pipeline',
      'inventory', 'suppliers', 'purchases', 'finance', 'payments', 'reconciliation', 'accounting', 'employees',
      'branches', 'loyalty', 'automations', 'storefront', 'reports', 'analytics',
      'backup', 'audit', 'settings', 'help',
    ],
    description: 'Full suite with consolidated BI, payment reconciliation, audit trails, custom workflows, and white-label controls.',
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
