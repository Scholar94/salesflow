import { ROLE_DEFINITIONS, SUPPORTED_CURRENCIES } from '../constants/erp';
import { JournalEntry, PermissionKey, RoleKey, Sale, SaleItem } from '../types/erp';

export function generateId(prefix = 'sf'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function formatCurrency(amount: number, currencyCode = 'NGN'): string {
  const cfg = SUPPORTED_CURRENCIES.find((c) => c.code === currencyCode);
  const symbol = cfg?.symbol ?? `${currencyCode} `;
  const decimals = cfg?.decimals ?? 2;
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${sign}${symbol}${abs}`;
}

export function formatDate(iso: string | undefined, format = 'YYYY-MM-DD'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  if (format === 'DD/MM/YYYY') return `${dd}/${mm}/${yyyy}`;
  if (format === 'MM/DD/YYYY') return `${mm}/${dd}/${yyyy}`;
  return `${yyyy}-${mm}-${dd}`;
}

export function calculateLineTotals(params: {
  quantity: number;
  unitPrice: number;
  discount: number;
  taxRate: number;
  taxInclusive?: boolean;
}): { netSubtotal: number; taxAmount: number; lineTotal: number } {
  const qty = Math.max(0, params.quantity);
  const price = Math.max(0, params.unitPrice);
  const gross = qty * price;
  const discount = Math.min(Math.max(0, params.discount), gross);
  const afterDiscount = gross - discount;
  const rate = Math.max(0, params.taxRate) / 100;

  if (params.taxInclusive && rate > 0) {
    const net = afterDiscount / (1 + rate);
    const tax = afterDiscount - net;
    return {
      netSubtotal: roundMoney(net),
      taxAmount: roundMoney(tax),
      lineTotal: roundMoney(afterDiscount),
    };
  }

  const tax = afterDiscount * rate;
  return {
    netSubtotal: roundMoney(afterDiscount),
    taxAmount: roundMoney(tax),
    lineTotal: roundMoney(afterDiscount + tax),
  };
}

export function calculateSaleSummary(
  items: SaleItem[],
  orderDiscount = 0
): {
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  cogsTotal: number;
} {
  let subtotal = 0;
  let itemDiscounts = 0;
  let taxTotal = 0;
  let cogsTotal = 0;

  for (const item of items) {
    subtotal += item.quantity * item.unitPrice;
    itemDiscounts += item.discount;
    taxTotal += item.taxAmount;
    cogsTotal += item.quantity * item.costPrice;
  }

  const discountTotal = roundMoney(itemDiscounts + Math.max(0, orderDiscount));
  const total = roundMoney(Math.max(0, subtotal - discountTotal + taxTotal));

  return {
    subtotal: roundMoney(subtotal),
    discountTotal,
    taxTotal: roundMoney(taxTotal),
    total,
    cogsTotal: roundMoney(cogsTotal),
  };
}

export function calculateProfitability(params: {
  completedSales: Sale[];
  operatingExpensesTotal: number;
}): {
  grossRevenue: number;
  netSalesRevenue: number;
  cogs: number;
  grossProfit: number;
  operatingExpenses: number;
  netProfit: number;
  grossMarginPct: number;
} {
  let grossRevenue = 0;
  let netSalesRevenue = 0;
  let cogs = 0;

  for (const s of params.completedSales) {
    if (s.status === 'completed' || s.status === 'partially_refunded') {
      const refunded = s.refundedAmount ?? 0;
      const ratio = s.total > 0 ? Math.max(0, (s.total - refunded) / s.total) : 1;
      grossRevenue += s.total;
      netSalesRevenue += (s.total - s.taxTotal - refunded);
      cogs += s.cogsTotal * ratio;
    }
  }

  const grossProfit = roundMoney(netSalesRevenue - cogs);
  const operatingExpenses = roundMoney(params.operatingExpensesTotal);
  const netProfit = roundMoney(grossProfit - operatingExpenses);
  const grossMarginPct = netSalesRevenue > 0 ? roundMoney((grossProfit / netSalesRevenue) * 100) : 0;

  return {
    grossRevenue: roundMoney(grossRevenue),
    netSalesRevenue: roundMoney(netSalesRevenue),
    cogs: roundMoney(cogs),
    grossProfit,
    operatingExpenses,
    netProfit,
    grossMarginPct,
  };
}

export function generateNextInvoiceNumber(
  prefix: string,
  existingNumbers: string[],
  date = new Date()
): string {
  const ym = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;
  const fullPrefix = `${prefix}-${ym}-`;
  let maxSeq = 0;
  for (const num of existingNumbers) {
    if (num.startsWith(fullPrefix)) {
      const seq = Number.parseInt(num.slice(fullPrefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${fullPrefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

export function calculateCommission(salesTotal: number, ratePct: number): number {
  return roundMoney(Math.max(0, salesTotal) * (Math.max(0, ratePct) / 100));
}

export function isJournalBalanced(entry: Pick<JournalEntry, 'lines'>): boolean {
  const totalDebit = entry.lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = entry.lines.reduce((sum, l) => sum + l.credit, 0);
  return entry.lines.length >= 2 && Math.abs(totalDebit - totalCredit) < 0.01;
}

export function hasRolePermission(
  role: RoleKey | string | undefined,
  permission: PermissionKey,
  customPermissions?: PermissionKey[]
): boolean {
  if (!role) return false;
  if (customPermissions && customPermissions.includes(permission)) return true;
  const def = ROLE_DEFINITIONS[role as RoleKey];
  if (!def) return false;
  return def.permissions.includes(permission);
}

export function canAccessModule(
  moduleKey: string,
  role: RoleKey | string | undefined,
  customPermissions?: PermissionKey[]
): boolean {
  if (!role) return false;
  const hasAny = (...perms: PermissionKey[]) =>
    perms.some((p) => hasRolePermission(role, p, customPermissions));

  switch (moduleKey) {
    case 'dashboard':
    case 'help':
    case 'storefront':
    case 'sales':
    case 'crm':
    case 'leads':
    case 'pipeline':
    case 'loyalty':
    case 'products':
    case 'inventory':
      return hasAny('view');
    case 'pos':
      return hasAny('create', 'approve', 'system_settings');
    case 'customer_accounts':
      return hasAny('view_customer_balances', 'finance_access');
    case 'suppliers':
    case 'purchases':
      return hasAny('finance_access', 'approve', 'export', 'branch_management', 'system_settings');
    case 'finance':
    case 'accounting':
      return hasAny('finance_access');
    case 'payments':
      return hasAny('finance_access', 'reconcile_payments', 'reverse_payments');
    case 'reconciliation':
      return hasAny('reconcile_payments', 'finance_access');
    case 'employees':
      return hasAny('user_management', 'finance_access', 'approve');
    case 'branches':
      return hasAny('branch_management', 'system_settings');
    case 'reports':
    case 'analytics':
      return hasAny('export', 'finance_access', 'approve');
    case 'automations':
      return hasAny('system_settings', 'approve');
    case 'backup':
      return hasAny('system_settings');
    case 'audit':
      return hasAny('system_settings', 'user_management', 'finance_access');
    case 'settings':
      return hasAny('system_settings');
    default:
      return hasAny('view');
  }
}

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function getExchangeRate(fromCurrency: string, toCurrency: string): number {
  if (fromCurrency === toCurrency) return 1;
  const fromCfg = SUPPORTED_CURRENCIES.find((c) => c.code === fromCurrency);
  const toCfg = SUPPORTED_CURRENCIES.find((c) => c.code === toCurrency);
  if (!fromCfg || !toCfg) return 1;
  return roundMoney(toCfg.rateToUSD / fromCfg.rateToUSD);
}
