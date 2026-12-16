import { localDb } from '../offline/db';
import {
  CashShift,
  CreditApproval,
  CreditStatus,
  CreditTerm,
  Customer,
  CustomerAccount,
  CustomerAccountTransaction,
  CustomerAdvanceAllocation,
  CustomerAdvancePayment,
  CustomerCreditLimit,
  CustomerDebtRecord,
  CustomerPayment,
  CustomerReceiptSnapshot,
  DebtCollection,
  DebtCollectionInvoiceAllocation,
  DebtCollectionPaymentRow,
  JournalLine,
  LoyaltyTransaction,
  NotificationItem,
  OverpaymentPolicy,
  PaymentAllocation,
  PaymentConfirmationStatus,
  PaymentMethodType,
  PaymentReconciliation,
  PaymentReferenceRecord,
  PaymentTransaction,
  PaymentTypeOption,
  PermissionKey,
  Product,
  ReconciliationDiscrepancy,
  RefundDestination,
  RefundTransaction,
  RoleKey,
  Sale,
  SaleItem,
  StockMovement,
  StoreCreditAccount,
  StoreCreditTransaction,
  Tenant,
} from '../types/erp';
import {
  calculateSaleSummary,
  generateId,
  generateNextInvoiceNumber,
  hasRolePermission,
  roundMoney,
} from '../utils/calculations';
import { appendAuditLog, ensureChartOfAccounts, postJournalEntry, saveTenantEntity } from './erpService';

export interface SplitPaymentRowInput {
  id?: string;
  method: PaymentMethodType;
  customMethodName?: string;
  customAccountCode?: string;
  amount: number;
  reference?: string;
  description?: string;
  paymentDate?: string;
  confirmationStatus?: PaymentConfirmationStatus;
}

export function creditTermToDays(terms: CreditTerm, customDays?: number): number {
  switch (terms) {
    case 'immediate':
      return 0;
    case '7d':
      return 7;
    case '14d':
      return 14;
    case '30d':
      return 30;
    case '45d':
      return 45;
    case '60d':
      return 60;
    case 'custom':
      return Math.max(0, customDays || 15);
    default:
      return 30;
  }
}

export function computeCreditDueDate(terms: CreditTerm, customDays?: number, baseDateIso?: string): string {
  const d = baseDateIso ? new Date(baseDateIso) : new Date();
  d.setUTCDate(d.getUTCDate() + creditTermToDays(terms, customDays));
  return d.toISOString();
}

export function computeCustomerCreditStatus(params: {
  creditEnabled: boolean;
  creditLimit: number;
  outstandingDebt: number;
  overdueAmount: number;
  currentlySuspended?: boolean;
  warningThresholdPct?: number;
}): CreditStatus {
  if (params.currentlySuspended || !params.creditEnabled) return 'suspended';
  if (params.overdueAmount > 0) return 'overdue';
  if (params.creditLimit > 0 && params.outstandingDebt > params.creditLimit) return 'over_limit';
  const warnRatio = (params.warningThresholdPct ?? 80) / 100;
  if (params.creditLimit > 0 && params.outstandingDebt >= params.creditLimit * warnRatio) {
    return 'near_credit_limit';
  }
  return params.outstandingDebt === 0 ? 'good_standing' : 'active';
}

function checkPermission(
  role: RoleKey | string | undefined,
  permission: PermissionKey,
  customPermissions?: PermissionKey[]
): boolean {
  if (!role) return true; // Allows programmatic service calls when role omitted in legacy flows; UI & role-aware calls pass role
  return hasRolePermission(role, permission, customPermissions);
}

export async function getOrCreateCustomerAccountBundle(
  tenantId: string,
  customer: Customer,
  userId: string
): Promise<{
  account: CustomerAccount;
  creditControl: CustomerCreditLimit;
  storeCredit: StoreCreditAccount;
  activeAdvances: CustomerAdvancePayment[];
  openDebts: CustomerDebtRecord[];
}> {
  const now = new Date().toISOString();

  const [existingAcct, existingCredit, existingStoreCredit, advances, debtRecords] = await Promise.all([
    localDb.customerAccounts.where('customerId').equals(customer.id).and((a) => a.tenantId === tenantId).first(),
    localDb.customerCreditLimits.where('customerId').equals(customer.id).and((c) => c.tenantId === tenantId).first(),
    localDb.storeCreditAccounts.where('customerId').equals(customer.id).and((s) => s.tenantId === tenantId).first(),
    localDb.customerAdvancePayments
      .where('customerId')
      .equals(customer.id)
      .and((p) => p.tenantId === tenantId && p.remainingAmount > 0 && (p.status === 'active' || p.status === 'partially_used'))
      .toArray(),
    localDb.customerDebtRecords
      .where('customerId')
      .equals(customer.id)
      .and((d) => d.tenantId === tenantId && d.remainingDebt > 0 && d.status !== 'paid' && d.status !== 'written_off')
      .toArray(),
  ]);

  let overdueAmount = 0;
  const nowMs = Date.now();
  for (const debt of debtRecords) {
    const dueMs = new Date(debt.dueDate).getTime();
    if (dueMs < nowMs && debt.remainingDebt > 0) {
      const days = Math.max(1, Math.floor((nowMs - dueMs) / (1000 * 60 * 60 * 24)));
      overdueAmount = roundMoney(overdueAmount + debt.remainingDebt);
      if (debt.overdueDays !== days || debt.status !== 'overdue') {
        debt.overdueDays = days;
        debt.status = 'overdue';
        await saveTenantEntity('customerDebtRecords', debt, 'set');
      }
    }
  }

  let storeCredit = existingStoreCredit;
  if (!storeCredit) {
    storeCredit = {
      id: `sca_${customer.id}`,
      tenantId,
      customerId: customer.id,
      customerName: customer.fullName,
      availableBalance: roundMoney(customer.storeCreditBalance ?? 0),
      totalIssued: roundMoney(customer.storeCreditBalance ?? 0),
      totalRedeemed: 0,
      totalExpired: 0,
      totalReversed: 0,
      status: 'active',
      balanceVersion: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('storeCreditAccounts', storeCredit, 'set');
  } else if (
    storeCredit.expiresAt &&
    new Date(storeCredit.expiresAt).getTime() < nowMs &&
    storeCredit.availableBalance > 0 &&
    storeCredit.status === 'active'
  ) {
    const expiredAmt = storeCredit.availableBalance;
    storeCredit = {
      ...storeCredit,
      availableBalance: 0,
      totalExpired: roundMoney(storeCredit.totalExpired + expiredAmt),
      status: 'expired',
      balanceVersion: storeCredit.balanceVersion + 1,
      updatedAt: now,
      updatedBy: userId,
    };
    await saveTenantEntity('storeCreditAccounts', storeCredit, 'set');
    const expTx: StoreCreditTransaction = {
      id: generateId('sctx'),
      tenantId,
      storeCreditAccountId: storeCredit.id,
      customerId: customer.id,
      customerName: customer.fullName,
      type: 'expire',
      amount: expiredAmt,
      balanceAfter: 0,
      reason: 'Automatic expiry upon reaching configured expiration date',
      transactionDate: now,
      recordedBy: userId,
      recordedByName: 'System Expiry Check',
      idempotencyKey: `exp_${storeCredit.id}_${storeCredit.expiresAt}`,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('storeCreditTransactions', expTx, 'set');
  }

  const advanceBalance = roundMoney(advances.reduce((s, a) => s + a.remainingAmount, 0));
  const outstandingDebt = roundMoney(customer.outstandingBalance);
  const creditLimit = roundMoney(existingCredit?.creditLimit ?? customer.creditLimit ?? 0);
  const creditEnabled = existingCredit?.creditEnabled ?? customer.creditEnabled ?? true;

  const creditStatus = computeCustomerCreditStatus({
    creditEnabled,
    creditLimit,
    outstandingDebt,
    overdueAmount,
    currentlySuspended: existingCredit?.creditStatus === 'suspended' || customer.creditStatus === 'suspended',
    warningThresholdPct: existingCredit?.warningThresholdPct ?? 80,
  });

  let creditControl = existingCredit;
  if (!creditControl) {
    creditControl = {
      id: `ccl_${customer.id}`,
      tenantId,
      customerId: customer.id,
      customerName: customer.fullName,
      creditEnabled,
      creditLimit,
      paymentTerms: customer.paymentTerms || '30d',
      maxOverdueDays: customer.maxOverdueDays ?? 30,
      creditStatus,
      warningThresholdPct: 80,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('customerCreditLimits', creditControl, 'set');
  } else if (creditControl.creditStatus !== creditStatus) {
    creditControl = {
      ...creditControl,
      creditStatus,
      updatedAt: now,
      updatedBy: userId,
    };
    await saveTenantEntity('customerCreditLimits', creditControl, 'set');
  }

  let account = existingAcct;
  const availableCredit = roundMoney(Math.max(0, creditLimit - outstandingDebt));
  if (!account) {
    account = {
      id: `cac_${customer.id}`,
      tenantId,
      customerId: customer.id,
      customerName: customer.fullName,
      totalDebits: roundMoney(customer.totalDebits ?? outstandingDebt),
      totalCredits: roundMoney(customer.totalCredits ?? customer.totalPayments ?? 0),
      totalPurchases: roundMoney(customer.totalPurchases),
      totalPayments: roundMoney(customer.totalPayments ?? 0),
      outstandingDebt,
      advanceBalance,
      storeCreditBalance: storeCredit.availableBalance,
      creditLimit,
      availableCredit,
      overdueAmount,
      creditStatus,
      lastPaymentDate: customer.lastPaymentDate,
      lastPurchaseDate: customer.lastPurchaseDate,
      balanceVersion: customer.accountVersion ?? 1,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('customerAccounts', account, 'set');
  } else {
    account = {
      ...account,
      customerName: customer.fullName,
      outstandingDebt,
      advanceBalance,
      storeCreditBalance: storeCredit.availableBalance,
      creditLimit,
      availableCredit,
      overdueAmount,
      creditStatus,
      updatedAt: now,
    };
    await saveTenantEntity('customerAccounts', account, 'set');
  }

  return {
    account,
    creditControl,
    storeCredit,
    activeAdvances: advances.sort((a, b) => a.depositDate.localeCompare(b.depositDate)),
    openDebts: debtRecords.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
  };
}

async function appendCustomerLedgerEntry(params: {
  tenantId: string;
  customer: Customer;
  ledgerType: CustomerAccountTransaction['ledgerType'];
  entryDirection: 'debit' | 'credit';
  amount: number;
  runningDebtBalance: number;
  runningAdvanceBalance: number;
  runningStoreCreditBalance: number;
  saleId?: string;
  invoiceNumber?: string;
  paymentTransactionId?: string;
  paymentMethod?: PaymentMethodType;
  reference?: string;
  description: string;
  recordedBy: string;
  recordedByName: string;
  idempotencyKey: string;
}): Promise<CustomerAccountTransaction> {
  const now = new Date().toISOString();
  const tx: CustomerAccountTransaction = {
    id: generateId('catx'),
    tenantId: params.tenantId,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    ledgerType: params.ledgerType,
    entryDirection: params.entryDirection,
    amount: roundMoney(params.amount),
    runningDebtBalance: roundMoney(params.runningDebtBalance),
    runningAdvanceBalance: roundMoney(params.runningAdvanceBalance),
    runningStoreCreditBalance: roundMoney(params.runningStoreCreditBalance),
    saleId: params.saleId,
    invoiceNumber: params.invoiceNumber,
    paymentTransactionId: params.paymentTransactionId,
    paymentMethod: params.paymentMethod,
    reference: params.reference,
    description: params.description,
    recordedBy: params.recordedBy,
    recordedByName: params.recordedByName,
    transactionDate: now,
    idempotencyKey: params.idempotencyKey,
    createdAt: now,
    updatedAt: now,
    createdBy: params.recordedBy,
  };
  await saveTenantEntity('customerAccountTransactions', tx, 'set');
  return tx;
}

export async function processAdvancedPosCheckout(params: {
  tenant: Tenant;
  branchId: string;
  registerId: string;
  shiftId?: string;
  cashierId: string;
  cashierName: string;
  cashierRole?: RoleKey | string;
  cashierPermissions?: PermissionKey[];
  customerId?: string;
  items: SaleItem[];
  orderDiscount: number;
  paymentType: PaymentTypeOption;
  paymentRows: SplitPaymentRowInput[];
  creditTerms?: CreditTerm;
  customTermDays?: number;
  overpaymentPolicy?: OverpaymentPolicy;
  overrideCreditLimit?: boolean;
  creditOverrideReason?: string;
  approverId?: string;
  approverName?: string;
  approverRole?: RoleKey | string;
  approverPermissions?: PermissionKey[];
  documentType?: Sale['documentType'];
  currency?: string;
  exchangeRate?: number;
  idempotencyKey?: string;
  redeemPoints?: number;
  notes?: string;
  isOnline?: boolean;
}): Promise<{
  sale: Sale;
  paymentTransaction?: PaymentTransaction;
  allocations: PaymentAllocation[];
  debtRecord?: CustomerDebtRecord;
}> {
  const { tenant } = params;
  const now = new Date().toISOString();
  const idempotencyKey = params.idempotencyKey || generateId('idem');

  // 1. Idempotency Guard
  const duplicateSale = await localDb.sales
    .where('idempotencyKey')
    .equals(idempotencyKey)
    .and((s) => s.tenantId === tenant.id)
    .first();
  if (duplicateSale) {
    const existingPt = await localDb.paymentTransactions
      .where('sourceId')
      .equals(duplicateSale.id)
      .first();
    const existingAllocs = await localDb.paymentAllocations
      .where('saleId')
      .equals(duplicateSale.id)
      .toArray();
    const existingDebt = await localDb.customerDebtRecords
      .where('saleId')
      .equals(duplicateSale.id)
      .first();
    return {
      sale: duplicateSale,
      paymentTransaction: existingPt,
      allocations: existingAllocs,
      debtRecord: existingDebt,
    };
  }

  if (params.items.length === 0) {
    throw new Error('Cannot complete a sale with an empty cart.');
  }

  const docType = params.documentType || 'receipt';
  const isFinalSale = docType === 'receipt' || docType === 'invoice';

  // 2. Validate Stock
  const productsMap = new Map<string, Product>();
  for (const item of params.items) {
    const prod = await localDb.products.get(item.productId);
    if (!prod || prod.tenantId !== tenant.id) {
      throw new Error(`Product "${item.productName}" not found in active workspace.`);
    }
    if (isFinalSale && !tenant.allowNegativeStock && prod.currentStock < item.quantity) {
      throw new Error(
        `Insufficient stock for "${prod.name}". Available: ${prod.currentStock}, Requested: ${item.quantity}.`
      );
    }
    productsMap.set(prod.id, prod);
  }

  const summary = calculateSaleSummary(params.items, params.orderDiscount);
  const existingSales = await localDb.sales.where('tenantId').equals(tenant.id).toArray();
  const prefix =
    docType === 'quotation' ? 'QTN' : docType === 'proforma' ? 'PRF' : tenant.invoicePrefix || 'INV';
  const invoiceNumber = generateNextInvoiceNumber(
    prefix,
    existingSales.map((s) => s.invoiceNumber)
  );

  const customer = params.customerId ? await localDb.customers.get(params.customerId) : undefined;
  if (params.customerId && !customer) {
    throw new Error('Selected customer record was not found.');
  }

  const bundle = customer
    ? await getOrCreateCustomerAccountBundle(tenant.id, customer, params.cashierId)
    : null;

  const buildSnapshot = (opts: {
    scUsed: number;
    scAdded: number;
    advUsed: number;
    advAdded: number;
    debtAdded: number;
    directPaid: number;
    totalPurchasesDelta: number;
    pointsEarned: number;
    pointsRedeemed: number;
  }): CustomerReceiptSnapshot | undefined => {
    if (!customer || !bundle) return undefined;
    const scBefore = roundMoney(bundle.storeCredit.availableBalance);
    const scAfter = roundMoney(Math.max(0, scBefore - opts.scUsed) + opts.scAdded);
    const advBefore = roundMoney(bundle.account.advanceBalance);
    const advAfter = roundMoney(Math.max(0, advBefore - opts.advUsed) + opts.advAdded);
    const prevDebt = roundMoney(customer.outstandingBalance);
    const newDebt = roundMoney(prevDebt + opts.debtAdded);
    const creditLimit = roundMoney(bundle.creditControl.creditLimit);
    const availableCredit = roundMoney(Math.max(0, creditLimit - newDebt));
    const creditStatus = computeCustomerCreditStatus({
      creditEnabled: bundle.creditControl.creditEnabled,
      creditLimit,
      outstandingDebt: newDebt,
      overdueAmount: bundle.account.overdueAmount,
      currentlySuspended: bundle.creditControl.creditStatus === 'suspended' || customer.creditStatus === 'suspended',
      warningThresholdPct: bundle.creditControl.warningThresholdPct,
    });
    const addrParts = [customer.address, customer.city, customer.state, customer.country]
      .filter((x): x is string => Boolean(x && x.trim()));
    const advRefs = bundle.activeAdvances.map((a) => a.receiptNumber).filter(Boolean);
    const snap: CustomerReceiptSnapshot = {
      loyaltyPointsBefore: customer.loyaltyPoints,
      loyaltyPointsAfter: Math.max(0, customer.loyaltyPoints - opts.pointsRedeemed + opts.pointsEarned),
      storeCreditBefore: scBefore,
      storeCreditUsed: opts.scUsed,
      storeCreditAdded: opts.scAdded,
      storeCreditAfter: scAfter,
      advanceBefore: advBefore,
      advanceUsed: opts.advUsed,
      advanceAdded: opts.advAdded,
      advanceAfter: advAfter,
      previousDebt: prevDebt,
      debtAdded: opts.debtAdded,
      newDebt,
      creditLimit,
      availableCredit,
      overdueAmount: roundMoney(bundle.account.overdueAmount),
      creditStatus,
      totalDebits: roundMoney((customer.totalDebits ?? prevDebt) + opts.totalPurchasesDelta),
      totalCredits: roundMoney(
        (customer.totalCredits ?? 0) + opts.directPaid + opts.scUsed + opts.advUsed + opts.advAdded + opts.scAdded
      ),
      totalPurchases: roundMoney(customer.totalPurchases + opts.totalPurchasesDelta),
      totalPayments: roundMoney((customer.totalPayments ?? 0) + opts.directPaid),
    };
    if (customer.companyName) snap.companyName = customer.companyName;
    if (customer.phone) snap.phone = customer.phone;
    if (customer.email) snap.email = customer.email;
    if (addrParts.length > 0) snap.address = addrParts.join(', ');
    if (customer.category) snap.category = customer.category;
    if (customer.loyaltyTier) snap.loyaltyTier = customer.loyaltyTier;
    if (bundle.storeCredit.expiresAt) snap.storeCreditExpiresAt = bundle.storeCredit.expiresAt;
    if (advRefs.length > 0) snap.advanceReceiptRefs = advRefs;
    return snap;
  };

  // Draft / Quotation / Proforma short-circuit
  if (!isFinalSale) {
    const draftSnapshot = buildSnapshot({
      scUsed: 0,
      scAdded: 0,
      advUsed: 0,
      advAdded: 0,
      debtAdded: 0,
      directPaid: 0,
      totalPurchasesDelta: 0,
      pointsEarned: 0,
      pointsRedeemed: 0,
    });
    const draftSale: Sale = {
      id: generateId('sale'),
      tenantId: tenant.id,
      branchId: params.branchId,
      registerId: params.registerId,
      shiftId: params.shiftId,
      invoiceNumber,
      documentType: docType,
      idempotencyKey,
      customerId: customer?.id,
      customerName: customer?.fullName || 'Walk-in Customer',
      cashierId: params.cashierId,
      cashierName: params.cashierName,
      currency: params.currency || tenant.baseCurrency,
      exchangeRate: params.exchangeRate && params.exchangeRate > 0 ? params.exchangeRate : 1,
      items: params.items,
      subtotal: summary.subtotal,
      discountTotal: summary.discountTotal,
      taxTotal: summary.taxTotal,
      total: summary.total,
      cogsTotal: summary.cogsTotal,
      amountPaid: 0,
      balanceDue: summary.total,
      paymentMethod: 'customer_credit',
      paymentStatus: 'unpaid',
      payments: [],
      loyaltyPointsEarned: 0,
      loyaltyPointsRedeemed: 0,
      ...(draftSnapshot ? { customerReceiptSnapshot: draftSnapshot } : {}),
      notes: params.notes,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      createdBy: params.cashierId,
      version: 1,
    };
    await saveTenantEntity('sales', draftSale, 'set');
    return { sale: draftSale, allocations: [] };
  }

  // 3. Validate Split Rows & Prevent Negative/Duplicate Wallet Allocations
  const cleanRows = params.paymentRows
    .filter((r) => roundMoney(r.amount) > 0)
    .map((r) => ({ ...r, amount: roundMoney(r.amount) }));

  const storeCreditRows = cleanRows.filter((r) => r.method === 'store_credit');
  const advanceRows = cleanRows.filter((r) => r.method === 'advance_payment');
  const creditRows = cleanRows.filter((r) => r.method === 'customer_credit');
  const tenderRows = cleanRows.filter((r) => r.method !== 'customer_credit');

  const storeCreditUsed = roundMoney(storeCreditRows.reduce((s, r) => s + r.amount, 0));
  const advanceUsed = roundMoney(advanceRows.reduce((s, r) => s + r.amount, 0));
  const explicitCreditRowTotal = roundMoney(creditRows.reduce((s, r) => s + r.amount, 0));

  const cashGross = roundMoney(
    tenderRows.filter((r) => r.method === 'cash').reduce((s, r) => s + r.amount, 0)
  );
  const bankTransferPaid = roundMoney(
    tenderRows
      .filter((r) => r.method === 'bank_transfer' || r.method === 'mobile_money')
      .reduce((s, r) => s + r.amount, 0)
  );
  const posCardPaid = roundMoney(
    tenderRows
      .filter((r) => r.method === 'debit_card' || r.method === 'credit_card')
      .reduce((s, r) => s + r.amount, 0)
  );
  const customPaid = roundMoney(
    tenderRows.filter((r) => r.method === 'custom').reduce((s, r) => s + r.amount, 0)
  );

  // Offline Controls (§17)
  const isOnline = params.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  if (!isOnline) {
    if (tenant.allowOfflineCashSales === false && cashGross > 0) {
      throw new Error('Offline cash sales are disabled by business policy.');
    }
    if (tenant.requireOnlineWalletVerification && (storeCreditUsed > 0 || advanceUsed > 0)) {
      throw new Error(
        'Online central verification is required before redeeming Store Credit or Advance Balances to prevent cross-device double spending.'
      );
    }
  }

  // Duplicate reference check inside same split transaction
  const seenRefs = new Set<string>();
  for (const r of tenderRows) {
    if (r.reference?.trim()) {
      const refKey = `${r.method}:${r.reference.trim().toLowerCase()}`;
      if (seenRefs.has(refKey)) {
        throw new Error(`Duplicate payment reference detected within split rows: ${r.reference}`);
      }
      seenRefs.add(refKey);
    }
  }

  // Wallet Validation (Store Credit & Advance Payment)
  if (storeCreditUsed > 0) {
    if (!customer || !bundle) {
      throw new Error('Select a registered customer to redeem Store Credit.');
    }
    if (
      params.cashierRole &&
      !checkPermission(params.cashierRole, 'redeem_store_credit', params.cashierPermissions)
    ) {
      throw new Error('Your role does not have permission to redeem customer store credit.');
    }
    if (bundle.storeCredit.status !== 'active') {
      throw new Error(`Customer store credit wallet is ${bundle.storeCredit.status}.`);
    }
    if (storeCreditUsed > bundle.storeCredit.availableBalance) {
      throw new Error(
        `Store credit used (${storeCreditUsed}) exceeds available balance (${bundle.storeCredit.availableBalance}).`
      );
    }
  }

  if (advanceUsed > 0) {
    if (!customer || !bundle) {
      throw new Error('Select a registered customer to use Advance Payment balance.');
    }
    if (advanceUsed > bundle.account.advanceBalance) {
      throw new Error(
        `Advance payment used (${advanceUsed}) exceeds available customer advance balance (${bundle.account.advanceBalance}).`
      );
    }
  }

  // 4. Calculate Settlement, Debt, & Overpayment
  const nonCreditSettled = roundMoney(
    cashGross + bankTransferPaid + posCardPaid + customPaid + storeCreditUsed + advanceUsed
  );
  const shortfall = roundMoney(Math.max(0, summary.total - nonCreditSettled));

  // Explicit customer-credit allocations must exactly match the unpaid balance.
  // This prevents a stale/oversized credit row from creating debt on an otherwise
  // fully settled sale or allocating more debt than the invoice balance.
  if (explicitCreditRowTotal > 0 && explicitCreditRowTotal !== shortfall) {
    throw new Error(
      `Customer credit allocation (${explicitCreditRowTotal}) must equal the remaining balance (${shortfall}).`
    );
  }

  let customerDebtCreated = 0;
  if (
    params.paymentType === 'credit_sale' ||
    params.paymentType === 'pay_later' ||
    params.paymentType === 'partial' ||
    explicitCreditRowTotal > 0
  ) {
    customerDebtCreated = shortfall;
  } else if (shortfall > 0) {
    throw new Error(
      `Allocated payment (${nonCreditSettled}) is less than sale total (${summary.total}). Select Partial Payment or Credit Sale to charge remaining balance to customer account.`
    );
  }

  // Credit Authorization & Limit Enforcement
  if (customerDebtCreated > 0) {
    if (!customer || !bundle) {
      throw new Error('Cannot create customer debt for a walk-in customer. Select or register a customer first.');
    }
    const canCreateCredit =
      !params.cashierRole ||
      checkPermission(params.cashierRole, 'create_credit_sales', params.cashierPermissions) ||
      checkPermission(params.cashierRole, 'approve_credit_sales', params.cashierPermissions);
    if (!canCreateCredit) {
      throw new Error('Unauthorized cashier: your role cannot create customer credit sales.');
    }
    if (!bundle.creditControl.creditEnabled || bundle.creditControl.creditStatus === 'suspended') {
      throw new Error(`Credit facility is suspended or disabled for ${customer.fullName}.`);
    }

    const projectedDebt = roundMoney(bundle.account.outstandingDebt + customerDebtCreated);
    const overLimit = bundle.creditControl.creditLimit > 0 && projectedDebt > bundle.creditControl.creditLimit;
    const hasOverdue = bundle.account.overdueAmount > 0;

    if (overLimit || hasOverdue) {
      const canOverride = params.approverRole
        ? checkPermission(params.approverRole, 'override_credit_limits', params.approverPermissions) ||
          checkPermission(params.approverRole, 'approve_credit_sales', params.approverPermissions)
        : !params.cashierRole ||
          checkPermission(params.cashierRole, 'override_credit_limits', params.cashierPermissions) ||
          checkPermission(params.cashierRole, 'approve_credit_sales', params.cashierPermissions);

      if (!params.overrideCreditLimit || !canOverride || !params.creditOverrideReason?.trim()) {
        const reasonDetail = overLimit
          ? `Projected debt (${projectedDebt}) exceeds credit limit (${bundle.creditControl.creditLimit}).`
          : `Customer has overdue debt (${bundle.account.overdueAmount}).`;
        throw new Error(`Credit authorization required: ${reasonDetail}`);
      }
    }
  }

  // Overpayment handling
  const overpaymentAmount = roundMoney(Math.max(0, nonCreditSettled - summary.total));
  const overpaymentPolicy: OverpaymentPolicy =
    params.overpaymentPolicy || tenant.overpaymentPolicy || 'cash_change';
  let changeGiven = 0;
  let overpaymentAsAdvance = 0;
  let overpaymentAsStoreCredit = 0;

  if (overpaymentAmount > 0) {
    if (overpaymentPolicy === 'cash_change') {
      if (overpaymentAmount > cashGross && !customer) {
        throw new Error('Overpayment exceeding cash tender requires a registered customer to store credit/advance.');
      }
      changeGiven = overpaymentAmount;
    } else if (overpaymentPolicy === 'advance_deposit') {
      if (!customer) {
        throw new Error('Select a customer to record overpayment as Customer Advance Deposit.');
      }
      overpaymentAsAdvance = overpaymentAmount;
    } else if (overpaymentPolicy === 'store_credit') {
      if (!customer) {
        throw new Error('Select a customer to issue overpayment as Store Credit.');
      }
      overpaymentAsStoreCredit = overpaymentAmount;
    }
  }

  const netCashToKeep = roundMoney(Math.max(0, cashGross - changeGiven));
  const amountPaidAppliedToSale = roundMoney(Math.min(summary.total, nonCreditSettled));
  const balanceDue = roundMoney(Math.max(0, summary.total - amountPaidAppliedToSale));
  const paymentStatus: Sale['paymentStatus'] =
    overpaymentAmount > 0
      ? 'overpaid'
      : balanceDue === 0
        ? 'paid'
        : amountPaidAppliedToSale > 0
          ? 'partial'
          : 'unpaid';

  const primaryMethod: PaymentMethodType =
    customerDebtCreated === summary.total
      ? 'customer_credit'
      : tenderRows.length + (customerDebtCreated > 0 ? 1 : 0) > 1
        ? 'split'
        : tenderRows[0]?.method || 'cash';

  const effectiveCreditTerms: CreditTerm =
    params.creditTerms || bundle?.creditControl.paymentTerms || '30d';
  const dueDate =
    customerDebtCreated > 0
      ? computeCreditDueDate(
          effectiveCreditTerms,
          params.customTermDays ?? bundle?.creditControl.customTermDays,
          now
        )
      : undefined;

  const pointsRedeemed = Math.max(0, params.redeemPoints || 0);
  const pointsEarned = customer ? Math.floor(summary.total / 100) : 0;
  const directPaidAtCheckout = roundMoney(netCashToKeep + bankTransferPaid + posCardPaid + customPaid);
  const receiptSnapshot = buildSnapshot({
    scUsed: storeCreditUsed,
    scAdded: overpaymentAsStoreCredit,
    advUsed: advanceUsed,
    advAdded: overpaymentAsAdvance,
    debtAdded: customerDebtCreated,
    directPaid: directPaidAtCheckout,
    totalPurchasesDelta: summary.total,
    pointsEarned,
    pointsRedeemed,
  });

  const saleId = generateId('sale');
  const sale: Sale = {
    id: saleId,
    tenantId: tenant.id,
    branchId: params.branchId,
    registerId: params.registerId,
    shiftId: params.shiftId,
    invoiceNumber,
    documentType: docType,
    idempotencyKey,
    customerId: customer?.id,
    customerName: customer?.fullName || 'Walk-in Customer',
    cashierId: params.cashierId,
    cashierName: params.cashierName,
    currency: params.currency || tenant.baseCurrency,
    exchangeRate: params.exchangeRate && params.exchangeRate > 0 ? params.exchangeRate : 1,
    items: params.items,
    subtotal: summary.subtotal,
    discountTotal: summary.discountTotal,
    taxTotal: summary.taxTotal,
    total: summary.total,
    cogsTotal: summary.cogsTotal,
    amountPaid: amountPaidAppliedToSale,
    balanceDue,
    paymentMethod: primaryMethod,
    paymentStatus,
    creditTerms: customerDebtCreated > 0 ? effectiveCreditTerms : undefined,
    dueDate,
    overpaymentAmount,
    changeGiven,
    storeCreditUsed,
    advanceUsed,
    creditApprovedBy: params.overrideCreditLimit ? params.approverName || params.cashierName : undefined,
    creditOverrideReason: params.overrideCreditLimit ? params.creditOverrideReason : undefined,
    payments: cleanRows.map((r) => ({
      method: r.method,
      amount: r.amount,
      reference: r.reference,
      customMethodName: r.customMethodName,
      description: r.description,
      paymentDate: r.paymentDate || now,
      confirmationStatus:
        r.confirmationStatus ||
        (r.method === 'cash'
          ? 'cash_collected'
          : r.method === 'store_credit' || r.method === 'advance_payment'
            ? 'wallet_applied'
            : r.method === 'customer_credit'
              ? 'credit_authorized'
              : 'recorded_unverified'),
    })),
    loyaltyPointsEarned: pointsEarned,
    loyaltyPointsRedeemed: pointsRedeemed,
    ...(receiptSnapshot ? { customerReceiptSnapshot: receiptSnapshot } : {}),
    notes: params.notes,
    status: 'completed',
    createdAt: now,
    updatedAt: now,
    createdBy: params.cashierId,
    version: 1,
  };

  await saveTenantEntity('sales', sale, 'set');

  // 5. Deduct Stock & Movements
  for (const item of params.items) {
    const prod = productsMap.get(item.productId)!;
    const prevStock = prod.currentStock;
    const newStock = roundMoney(prevStock - item.quantity);
    const branchStock = { ...(prod.branchStock || {}) };
    branchStock[params.branchId] = roundMoney((branchStock[params.branchId] ?? prevStock) - item.quantity);

    await saveTenantEntity(
      'products',
      {
        ...prod,
        currentStock: newStock,
        branchStock,
        updatedAt: now,
        updatedBy: params.cashierId,
        version: (prod.version ?? 1) + 1,
      },
      'set'
    );

    const movement: StockMovement = {
      id: generateId('smv'),
      tenantId: tenant.id,
      productId: prod.id,
      productName: prod.name,
      branchId: params.branchId,
      type: 'sale_out',
      quantity: -item.quantity,
      previousStock: prevStock,
      newStock,
      unitCost: prod.costPrice,
      referenceType: 'sale',
      referenceId: sale.id,
      note: `Sale ${invoiceNumber}`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.cashierId,
    };
    await saveTenantEntity('stockMovements', movement, 'set');

    if (newStock <= prod.reorderLevel) {
      const alert: NotificationItem = {
        id: generateId('ntf'),
        tenantId: tenant.id,
        title: newStock <= 0 ? `Out of stock: ${prod.name}` : `Low stock alert: ${prod.name}`,
        message: `${prod.name} (SKU ${prod.sku}) is at ${newStock} ${prod.unit}.`,
        category: 'stock',
        severity: newStock <= 0 ? 'error' : 'warning',
        isRead: false,
        actionRoute: '/inventory',
        createdAt: now,
        updatedAt: now,
        createdBy: params.cashierId,
      };
      await saveTenantEntity('notifications', alert, 'set');
    }
  }

  // 6. Create PaymentTransaction + PaymentAllocations + PaymentReferences
  const existingPts = await localDb.paymentTransactions.where('tenantId').equals(tenant.id).toArray();
  const ptNum = `PAY-${new Date().toISOString().slice(0, 7).replace('-', '')}-${String(existingPts.length + 1).padStart(4, '0')}`;
  const paymentTx: PaymentTransaction = {
    id: generateId('ptx'),
    tenantId: tenant.id,
    transactionNumber: ptNum,
    sourceType: 'pos_sale',
    sourceId: sale.id,
    invoiceNumber,
    branchId: params.branchId,
    cashierId: params.cashierId,
    cashierName: params.cashierName,
    customerId: customer?.id,
    customerName: customer?.fullName || 'Walk-in Customer',
    totalPayable: summary.total,
    totalAllocated: roundMoney(nonCreditSettled + customerDebtCreated),
    cashReceived: netCashToKeep,
    bankTransferReceived: bankTransferPaid,
    posCardReceived: posCardPaid,
    storeCreditUsed,
    advanceUsed,
    customerDebtCreated,
    overpaymentAmount,
    changeGiven,
    overpaymentPolicyApplied: overpaymentAmount > 0 ? overpaymentPolicy : undefined,
    paymentType: params.paymentType,
    paymentStatus,
    transactionDate: now,
    notes: params.notes,
    idempotencyKey: `pt_${idempotencyKey}`,
    createdAt: now,
    updatedAt: now,
    createdBy: params.cashierId,
  };
  await saveTenantEntity('paymentTransactions', paymentTx, 'set');

  const allocations: PaymentAllocation[] = [];
  for (let i = 0; i < cleanRows.length; i++) {
    const row = cleanRows[i];
    const confirmationStatus: PaymentConfirmationStatus =
      row.confirmationStatus ||
      (row.method === 'cash'
        ? 'cash_collected'
        : row.method === 'store_credit' || row.method === 'advance_payment'
          ? 'wallet_applied'
          : row.method === 'customer_credit'
            ? 'credit_authorized'
            : 'recorded_unverified');

    const alloc: PaymentAllocation = {
      id: generateId('pal'),
      tenantId: tenant.id,
      paymentTransactionId: paymentTx.id,
      saleId: sale.id,
      customerId: customer?.id,
      branchId: params.branchId,
      method: row.method,
      customMethodName: row.customMethodName,
      amount: row.amount,
      reference: row.reference?.trim() || undefined,
      description: row.description?.trim() || `Sale ${invoiceNumber}`,
      paymentDate: row.paymentDate || now,
      confirmationStatus,
      recordedBy: params.cashierId,
      recordedByName: params.cashierName,
      reconciled: row.method === 'cash' || row.method === 'store_credit' || row.method === 'advance_payment',
      idempotencyKey: `pal_${idempotencyKey}_${i}`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.cashierId,
    };
    await saveTenantEntity('paymentAllocations', alloc, 'set');
    allocations.push(alloc);

    if (
      row.reference?.trim() &&
      (row.method === 'bank_transfer' ||
        row.method === 'debit_card' ||
        row.method === 'credit_card' ||
        row.method === 'mobile_money' ||
        row.method === 'custom')
    ) {
      const existingDupRef = await localDb.paymentReferences
        .where('tenantId')
        .equals(tenant.id)
        .and((r) => r.referenceNumber.toLowerCase() === row.reference!.trim().toLowerCase())
        .first();
      const refRec: PaymentReferenceRecord = {
        id: generateId('pref'),
        tenantId: tenant.id,
        paymentAllocationId: alloc.id,
        paymentTransactionId: paymentTx.id,
        method: row.method,
        referenceNumber: row.reference.trim(),
        amount: row.amount,
        customerId: customer?.id,
        customerName: customer?.fullName || 'Walk-in Customer',
        cashierId: params.cashierId,
        cashierName: params.cashierName,
        branchId: params.branchId,
        verificationStatus: existingDupRef ? 'duplicate_flagged' : 'recorded_unverified',
        notes: existingDupRef ? 'Duplicate reference number detected; verify manually' : 'Recorded at POS',
        createdAt: now,
        updatedAt: now,
        createdBy: params.cashierId,
      };
      await saveTenantEntity('paymentReferences', refRec, 'set');
    }
  }

  // If partial / pay_later without explicit customer_credit row, create allocation for generated debt
  if (customerDebtCreated > 0 && explicitCreditRowTotal === 0) {
    const debtAlloc: PaymentAllocation = {
      id: generateId('pal'),
      tenantId: tenant.id,
      paymentTransactionId: paymentTx.id,
      saleId: sale.id,
      customerId: customer?.id,
      branchId: params.branchId,
      method: 'customer_credit',
      amount: customerDebtCreated,
      description: `Credit balance charged on ${invoiceNumber}`,
      paymentDate: now,
      confirmationStatus: 'credit_authorized',
      recordedBy: params.cashierId,
      recordedByName: params.cashierName,
      reconciled: true,
      idempotencyKey: `pal_${idempotencyKey}_credit`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.cashierId,
    };
    await saveTenantEntity('paymentAllocations', debtAlloc, 'set');
    allocations.push(debtAlloc);
  }

  // 7. Deduct Customer Advance Balance FIFO
  let updatedAdvanceBal = bundle?.account.advanceBalance ?? 0;
  if (customer && bundle && advanceUsed > 0) {
    let remainingToDeduct = advanceUsed;
    for (const adv of bundle.activeAdvances) {
      if (remainingToDeduct <= 0) break;
      const take = roundMoney(Math.min(adv.remainingAmount, remainingToDeduct));
      if (take <= 0) continue;
      const newRem = roundMoney(adv.remainingAmount - take);
      const updatedAdv: CustomerAdvancePayment = {
        ...adv,
        remainingAmount: newRem,
        usedAmount: roundMoney(adv.usedAmount + take),
        status: newRem === 0 ? 'fully_used' : 'partially_used',
        updatedAt: now,
        updatedBy: params.cashierId,
      };
      await saveTenantEntity('customerAdvancePayments', updatedAdv, 'set');

      const advAlloc: CustomerAdvanceAllocation = {
        id: generateId('adval'),
        tenantId: tenant.id,
        advancePaymentId: adv.id,
        customerId: customer.id,
        saleId: sale.id,
        invoiceNumber,
        allocationType: 'sale_redemption',
        amount: take,
        allocatedDate: now,
        recordedBy: params.cashierId,
        recordedByName: params.cashierName,
        notes: `Applied to ${invoiceNumber}`,
        idempotencyKey: `adval_${idempotencyKey}_${adv.id}`,
        createdAt: now,
        updatedAt: now,
        createdBy: params.cashierId,
      };
      await saveTenantEntity('customerAdvanceAllocations', advAlloc, 'set');
      remainingToDeduct = roundMoney(remainingToDeduct - take);
    }
    updatedAdvanceBal = roundMoney(Math.max(0, updatedAdvanceBal - advanceUsed));
  }

  // 8. Deduct Store Credit Balance
  let updatedStoreCreditBal = bundle?.storeCredit.availableBalance ?? 0;
  if (customer && bundle && storeCreditUsed > 0) {
    updatedStoreCreditBal = roundMoney(Math.max(0, bundle.storeCredit.availableBalance - storeCreditUsed));
    await saveTenantEntity(
      'storeCreditAccounts',
      {
        ...bundle.storeCredit,
        availableBalance: updatedStoreCreditBal,
        totalRedeemed: roundMoney(bundle.storeCredit.totalRedeemed + storeCreditUsed),
        balanceVersion: bundle.storeCredit.balanceVersion + 1,
        updatedAt: now,
        updatedBy: params.cashierId,
      },
      'set'
    );
    const scTx: StoreCreditTransaction = {
      id: generateId('sctx'),
      tenantId: tenant.id,
      storeCreditAccountId: bundle.storeCredit.id,
      customerId: customer.id,
      customerName: customer.fullName,
      type: 'redeem',
      amount: storeCreditUsed,
      balanceAfter: updatedStoreCreditBal,
      saleId: sale.id,
      invoiceNumber,
      reason: `Redeemed at POS for ${invoiceNumber}`,
      transactionDate: now,
      recordedBy: params.cashierId,
      recordedByName: params.cashierName,
      idempotencyKey: `sctx_redeem_${idempotencyKey}`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.cashierId,
    };
    await saveTenantEntity('storeCreditTransactions', scTx, 'set');
  }

  // 9. Handle Overpayment Deposit / Store Credit Liability if policy configured
  if (customer && bundle && overpaymentAsAdvance > 0) {
    const existingAdvs = await localDb.customerAdvancePayments.where('tenantId').equals(tenant.id).toArray();
    const receiptNumber = `ADV-${String(existingAdvs.length + 1).padStart(5, '0')}`;
    const advRec: CustomerAdvancePayment = {
      id: generateId('adv'),
      tenantId: tenant.id,
      customerId: customer.id,
      customerName: customer.fullName,
      receiptNumber,
      originalAmount: overpaymentAsAdvance,
      remainingAmount: overpaymentAsAdvance,
      usedAmount: 0,
      refundedAmount: 0,
      paymentMethod: primaryMethod === 'split' ? 'cash' : primaryMethod,
      description: `Overpayment from ${invoiceNumber} credited as advance deposit`,
      depositDate: now,
      status: 'active',
      recordedBy: params.cashierId,
      recordedByName: params.cashierName,
      idempotencyKey: `adv_ovp_${idempotencyKey}`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.cashierId,
    };
    await saveTenantEntity('customerAdvancePayments', advRec, 'set');
    updatedAdvanceBal = roundMoney(updatedAdvanceBal + overpaymentAsAdvance);
  }

  if (customer && bundle && overpaymentAsStoreCredit > 0) {
    const scAcct = (await localDb.storeCreditAccounts.get(bundle.storeCredit.id)) || bundle.storeCredit;
    updatedStoreCreditBal = roundMoney(scAcct.availableBalance + overpaymentAsStoreCredit);
    await saveTenantEntity(
      'storeCreditAccounts',
      {
        ...scAcct,
        availableBalance: updatedStoreCreditBal,
        totalIssued: roundMoney(scAcct.totalIssued + overpaymentAsStoreCredit),
        balanceVersion: scAcct.balanceVersion + 1,
        updatedAt: now,
        updatedBy: params.cashierId,
      },
      'set'
    );
    await saveTenantEntity(
      'storeCreditTransactions',
      {
        id: generateId('sctx'),
        tenantId: tenant.id,
        storeCreditAccountId: scAcct.id,
        customerId: customer.id,
        customerName: customer.fullName,
        type: 'overpayment_credit',
        amount: overpaymentAsStoreCredit,
        balanceAfter: updatedStoreCreditBal,
        saleId: sale.id,
        invoiceNumber,
        reason: `Overpayment from ${invoiceNumber} converted to Store Credit`,
        transactionDate: now,
        recordedBy: params.cashierId,
        recordedByName: params.cashierName,
        idempotencyKey: `sctx_ovp_${idempotencyKey}`,
        createdAt: now,
        updatedAt: now,
        createdBy: params.cashierId,
      },
      'set'
    );
  }

  // 10. Create CustomerDebtRecord & CreditApproval (if overridden)
  let debtRecord: CustomerDebtRecord | undefined;
  if (customer && customerDebtCreated > 0 && dueDate) {
    debtRecord = {
      id: generateId('debt'),
      tenantId: tenant.id,
      customerId: customer.id,
      customerName: customer.fullName,
      saleId: sale.id,
      invoiceNumber,
      branchId: params.branchId,
      originalDebtAmount: customerDebtCreated,
      amountPaid: 0,
      remainingDebt: customerDebtCreated,
      creditTerms: effectiveCreditTerms,
      dueDate,
      overdueDays: 0,
      status: 'open',
      createdAt: now,
      updatedAt: now,
      createdBy: params.cashierId,
    };
    await saveTenantEntity('customerDebtRecords', debtRecord, 'set');

    if (params.overrideCreditLimit && bundle) {
      const approval: CreditApproval = {
        id: generateId('capp'),
        tenantId: tenant.id,
        customerId: customer.id,
        customerName: customer.fullName,
        saleId: sale.id,
        invoiceNumber,
        requestedDebtAmount: customerDebtCreated,
        creditLimitAtTime: bundle.creditControl.creditLimit,
        projectedTotalDebt: roundMoney(bundle.account.outstandingDebt + customerDebtCreated),
        overLimitBy: roundMoney(
          Math.max(0, bundle.account.outstandingDebt + customerDebtCreated - bundle.creditControl.creditLimit)
        ),
        approvalType: bundle.account.overdueAmount > 0 ? 'overdue_override' : 'limit_override',
        decision: 'approved',
        reason: params.creditOverrideReason || 'Authorized credit override',
        requestedBy: params.cashierId,
        requestedByName: params.cashierName,
        approvedBy: params.approverId || params.cashierId,
        approvedByName: params.approverName || params.cashierName,
        approvalDate: now,
        createdAt: now,
        updatedAt: now,
        createdBy: params.approverId || params.cashierId,
      };
      await saveTenantEntity('creditApprovals', approval, 'set');
    }
  }

  // 11. Update Customer & CustomerAccount & Account Ledger Entries
  if (customer && bundle) {
    const newDebt = roundMoney(customer.outstandingBalance + customerDebtCreated);
    const directPaid = roundMoney(netCashToKeep + bankTransferPaid + posCardPaid + customPaid);
    const newTotalPayments = roundMoney((customer.totalPayments ?? 0) + directPaid);
    const newTotalDebits = roundMoney((customer.totalDebits ?? customer.outstandingBalance) + summary.total);
    const newTotalCredits = roundMoney(
      (customer.totalCredits ?? 0) + directPaid + storeCreditUsed + advanceUsed + overpaymentAsAdvance + overpaymentAsStoreCredit
    );
    const newPoints = Math.max(0, customer.loyaltyPoints - pointsRedeemed + pointsEarned);

    const newCreditStatus = computeCustomerCreditStatus({
      creditEnabled: bundle.creditControl.creditEnabled,
      creditLimit: bundle.creditControl.creditLimit,
      outstandingDebt: newDebt,
      overdueAmount: bundle.account.overdueAmount,
      warningThresholdPct: bundle.creditControl.warningThresholdPct,
    });

    const updatedCust: Customer = {
      ...customer,
      totalPurchases: roundMoney(customer.totalPurchases + summary.total),
      purchaseCount: customer.purchaseCount + 1,
      outstandingBalance: newDebt,
      advanceBalance: updatedAdvanceBal,
      storeCreditBalance: updatedStoreCreditBal,
      totalDebits: newTotalDebits,
      totalCredits: newTotalCredits,
      totalPayments: newTotalPayments,
      creditStatus: newCreditStatus,
      lastPurchaseDate: now,
      lastPaymentDate: directPaid > 0 ? now : customer.lastPaymentDate,
      accountVersion: (customer.accountVersion ?? 1) + 1,
      loyaltyPoints: newPoints,
      updatedAt: now,
      updatedBy: params.cashierId,
    };
    await saveTenantEntity('customers', updatedCust, 'set');

    await saveTenantEntity(
      'customerAccounts',
      {
        ...bundle.account,
        totalDebits: newTotalDebits,
        totalCredits: newTotalCredits,
        totalPurchases: updatedCust.totalPurchases,
        totalPayments: newTotalPayments,
        outstandingDebt: newDebt,
        advanceBalance: updatedAdvanceBal,
        storeCreditBalance: updatedStoreCreditBal,
        availableCredit: roundMoney(Math.max(0, bundle.creditControl.creditLimit - newDebt)),
        creditStatus: newCreditStatus,
        lastPurchaseDate: now,
        lastPaymentDate: updatedCust.lastPaymentDate,
        balanceVersion: updatedCust.accountVersion ?? 2,
        updatedAt: now,
        updatedBy: params.cashierId,
      },
      'set'
    );

    // Ledger entry for invoice charge
    await appendCustomerLedgerEntry({
      tenantId: tenant.id,
      customer: updatedCust,
      ledgerType: 'sale',
      entryDirection: 'debit',
      amount: summary.total,
      runningDebtBalance: roundMoney(customer.outstandingBalance + summary.total),
      runningAdvanceBalance: bundle.account.advanceBalance,
      runningStoreCreditBalance: bundle.storeCredit.availableBalance,
      saleId: sale.id,
      invoiceNumber,
      paymentTransactionId: paymentTx.id,
      description: `POS Sale ${invoiceNumber} (${sale.items.length} items)`,
      recordedBy: params.cashierId,
      recordedByName: params.cashierName,
      idempotencyKey: `catx_sale_${idempotencyKey}`,
    });

    // Ledger entry for payments/wallet settlements on invoice
    if (amountPaidAppliedToSale > 0) {
      await appendCustomerLedgerEntry({
        tenantId: tenant.id,
        customer: updatedCust,
        ledgerType: storeCreditUsed > 0 && directPaid === 0 ? 'store_credit' : advanceUsed > 0 && directPaid === 0 ? 'advance' : 'debt',
        entryDirection: 'credit',
        amount: amountPaidAppliedToSale,
        runningDebtBalance: newDebt,
        runningAdvanceBalance: updatedAdvanceBal,
        runningStoreCreditBalance: updatedStoreCreditBal,
        saleId: sale.id,
        invoiceNumber,
        paymentTransactionId: paymentTx.id,
        paymentMethod: primaryMethod,
        reference: cleanRows.map((r) => r.reference).filter(Boolean).join(', ') || undefined,
        description: `Payment settled at checkout for ${invoiceNumber}`,
        recordedBy: params.cashierId,
        recordedByName: params.cashierName,
        idempotencyKey: `catx_pay_${idempotencyKey}`,
      });
    }

    if (pointsEarned > 0) {
      const ltx: LoyaltyTransaction = {
        id: generateId('loy'),
        tenantId: tenant.id,
        customerId: customer.id,
        customerName: customer.fullName,
        saleId: sale.id,
        type: 'earn',
        points: pointsEarned,
        description: `Earned on ${invoiceNumber}`,
        createdAt: now,
        updatedAt: now,
        createdBy: params.cashierId,
      };
      await saveTenantEntity('loyaltyTransactions', ltx, 'set');
    }
    if (pointsRedeemed > 0) {
      await saveTenantEntity(
        'loyaltyTransactions',
        {
          id: generateId('loy'),
          tenantId: tenant.id,
          customerId: customer.id,
          customerName: customer.fullName,
          saleId: sale.id,
          type: 'redeem',
          points: -pointsRedeemed,
          description: `Redeemed on ${invoiceNumber}`,
          createdAt: now,
          updatedAt: now,
          createdBy: params.cashierId,
        },
        'set'
      );
    }
  }

  // 12. Balanced Double-Entry Accounting Journal
  const netSales = roundMoney(summary.total - summary.taxTotal);
  const journalLines: JournalLine[] = [];

  // Total cash/bank/card inflow includes any overpayment converted to liability (since cash_change gave back change immediately)
  const bankAndMobileInflow = roundMoney(bankTransferPaid + customPaid);
  if (netCashToKeep > 0) {
    journalLines.push({ accountCode: '1000', accountName: 'Cash on Hand', debit: netCashToKeep, credit: 0 });
  }
  if (bankAndMobileInflow > 0) {
    journalLines.push({ accountCode: '1010', accountName: 'Bank Accounts', debit: bankAndMobileInflow, credit: 0 });
  }
  if (posCardPaid > 0) {
    journalLines.push({
      accountCode: '1020',
      accountName: 'Card & POS Terminal Clearing',
      debit: posCardPaid,
      credit: 0,
    });
  }
  if (advanceUsed > 0) {
    journalLines.push({
      accountCode: '2200',
      accountName: 'Customer Advances Liability',
      debit: advanceUsed,
      credit: 0,
    });
  }
  if (storeCreditUsed > 0) {
    journalLines.push({
      accountCode: '2210',
      accountName: 'Store Credit Liability',
      debit: storeCreditUsed,
      credit: 0,
    });
  }
  if (customerDebtCreated > 0) {
    journalLines.push({
      accountCode: '1100',
      accountName: 'Accounts Receivable',
      debit: customerDebtCreated,
      credit: 0,
    });
  }

  if (netSales > 0) {
    journalLines.push({ accountCode: '4000', accountName: 'Sales Revenue', debit: 0, credit: netSales });
  }
  if (summary.taxTotal > 0) {
    journalLines.push({ accountCode: '2100', accountName: 'Tax Liabilities', debit: 0, credit: summary.taxTotal });
  }
  if (overpaymentAsAdvance > 0) {
    journalLines.push({
      accountCode: '2200',
      accountName: 'Customer Advances Liability',
      debit: 0,
      credit: overpaymentAsAdvance,
    });
  }
  if (overpaymentAsStoreCredit > 0) {
    journalLines.push({
      accountCode: '2210',
      accountName: 'Store Credit Liability',
      debit: 0,
      credit: overpaymentAsStoreCredit,
    });
  }
  if (summary.cogsTotal > 0) {
    journalLines.push({ accountCode: '5000', accountName: 'Cost of Goods Sold', debit: summary.cogsTotal, credit: 0 });
    journalLines.push({ accountCode: '1200', accountName: 'Inventory Asset', debit: 0, credit: summary.cogsTotal });
  }

  if (journalLines.length >= 2) {
    await postJournalEntry({
      tenantId: tenant.id,
      userId: params.cashierId,
      description: `Sale ${invoiceNumber} (${sale.customerName})`,
      sourceType: 'sale',
      sourceId: sale.id,
      lines: journalLines,
    });
  }

  // 13. Update Open Cash Shift
  if (params.shiftId) {
    const shift = await localDb.cashShifts.get(params.shiftId);
    if (shift && shift.status === 'open') {
      const otherShiftAmt = roundMoney(bankAndMobileInflow + posCardPaid);
      const updatedShift: CashShift = {
        ...shift,
        cashSalesTotal: roundMoney(shift.cashSalesTotal + netCashToKeep),
        otherSalesTotal: roundMoney(shift.otherSalesTotal + otherShiftAmt),
        expectedClosingBalance: roundMoney(
          shift.openingBalance + shift.cashSalesTotal + netCashToKeep - shift.cashExpensesTotal
        ),
        updatedAt: now,
        updatedBy: params.cashierId,
      };
      await saveTenantEntity('cashShifts', updatedShift, 'set');
    }
  }

  await appendAuditLog({
    tenantId: tenant.id,
    userId: params.cashierId,
    userName: params.cashierName,
    action: `POS Checkout ${invoiceNumber}: Paid ${amountPaidAppliedToSale}, Debt ${customerDebtCreated}`.slice(0, 100),
    entityType: 'sale',
    entityId: sale.id,
  });

  return {
    sale,
    paymentTransaction: paymentTx,
    allocations,
    debtRecord,
  };
}

export async function recordAdvanceDeposit(params: {
  tenantId: string;
  branchId: string;
  customer: Customer;
  amount: number;
  method: PaymentMethodType;
  reference?: string;
  orderReference?: string;
  description?: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
  idempotencyKey?: string;
}): Promise<CustomerAdvancePayment> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'record_advance_payments', params.userPermissions)
  ) {
    throw new Error('Unauthorized: your role cannot record customer advance payments.');
  }
  const amt = roundMoney(params.amount);
  if (amt <= 0) throw new Error('Advance deposit amount must be greater than zero.');

  const idempotencyKey = params.idempotencyKey || generateId('advidem');
  const existingDup = await localDb.customerAdvancePayments
    .where('idempotencyKey')
    .equals(idempotencyKey)
    .and((a) => a.tenantId === params.tenantId)
    .first();
  if (existingDup) return existingDup;

  const now = new Date().toISOString();
  const existingAdvs = await localDb.customerAdvancePayments.where('tenantId').equals(params.tenantId).toArray();
  const receiptNumber = `ADV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${String(existingAdvs.length + 1).padStart(4, '0')}`;

  const bundle = await getOrCreateCustomerAccountBundle(params.tenantId, params.customer, params.userId);
  const advance: CustomerAdvancePayment = {
    id: generateId('adv'),
    tenantId: params.tenantId,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    receiptNumber,
    originalAmount: amt,
    remainingAmount: amt,
    usedAmount: 0,
    refundedAmount: 0,
    paymentMethod: params.method,
    reference: params.reference?.trim() || undefined,
    orderReference: params.orderReference?.trim() || undefined,
    description: params.description?.trim() || 'Customer advance payment deposit',
    depositDate: now,
    status: 'active',
    recordedBy: params.userId,
    recordedByName: params.userName,
    idempotencyKey,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('customerAdvancePayments', advance, 'set');

  const ptTx: PaymentTransaction = {
    id: generateId('ptx'),
    tenantId: params.tenantId,
    transactionNumber: receiptNumber,
    sourceType: 'advance_deposit',
    sourceId: advance.id,
    branchId: params.branchId,
    cashierId: params.userId,
    cashierName: params.userName,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    totalPayable: amt,
    totalAllocated: amt,
    cashReceived: params.method === 'cash' ? amt : 0,
    bankTransferReceived: params.method === 'bank_transfer' || params.method === 'mobile_money' ? amt : 0,
    posCardReceived: params.method === 'debit_card' || params.method === 'credit_card' ? amt : 0,
    storeCreditUsed: 0,
    advanceUsed: 0,
    customerDebtCreated: 0,
    overpaymentAmount: 0,
    changeGiven: 0,
    paymentType: 'full',
    paymentStatus: 'paid',
    transactionDate: now,
    notes: advance.description,
    idempotencyKey: `pt_${idempotencyKey}`,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('paymentTransactions', ptTx, 'set');

  const alloc: PaymentAllocation = {
    id: generateId('pal'),
    tenantId: params.tenantId,
    paymentTransactionId: ptTx.id,
    customerId: params.customer.id,
    branchId: params.branchId,
    method: params.method,
    amount: amt,
    reference: params.reference?.trim() || undefined,
    description: advance.description,
    paymentDate: now,
    confirmationStatus: params.method === 'cash' ? 'cash_collected' : 'recorded_unverified',
    recordedBy: params.userId,
    recordedByName: params.userName,
    reconciled: params.method === 'cash',
    idempotencyKey: `pal_${idempotencyKey}`,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('paymentAllocations', alloc, 'set');

  if (params.reference?.trim() && params.method !== 'cash') {
    await saveTenantEntity(
      'paymentReferences',
      {
        id: generateId('pref'),
        tenantId: params.tenantId,
        paymentAllocationId: alloc.id,
        paymentTransactionId: ptTx.id,
        method: params.method,
        referenceNumber: params.reference.trim(),
        amount: amt,
        customerId: params.customer.id,
        customerName: params.customer.fullName,
        cashierId: params.userId,
        cashierName: params.userName,
        branchId: params.branchId,
        verificationStatus: 'recorded_unverified',
        notes: `Advance deposit ${receiptNumber}`,
        createdAt: now,
        updatedAt: now,
        createdBy: params.userId,
      },
      'set'
    );
  }

  const newAdvanceBal = roundMoney(bundle.account.advanceBalance + amt);
  const newTotalCredits = roundMoney((params.customer.totalCredits ?? 0) + amt);
  const newTotalPayments = roundMoney((params.customer.totalPayments ?? 0) + amt);
  const updatedCust: Customer = {
    ...params.customer,
    advanceBalance: newAdvanceBal,
    totalCredits: newTotalCredits,
    totalPayments: newTotalPayments,
    lastPaymentDate: now,
    accountVersion: (params.customer.accountVersion ?? 1) + 1,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customers', updatedCust, 'set');
  await saveTenantEntity(
    'customerAccounts',
    {
      ...bundle.account,
      advanceBalance: newAdvanceBal,
      totalCredits: newTotalCredits,
      totalPayments: newTotalPayments,
      lastPaymentDate: now,
      balanceVersion: updatedCust.accountVersion ?? 2,
      updatedAt: now,
      updatedBy: params.userId,
    },
    'set'
  );

  await appendCustomerLedgerEntry({
    tenantId: params.tenantId,
    customer: updatedCust,
    ledgerType: 'advance',
    entryDirection: 'credit',
    amount: amt,
    runningDebtBalance: params.customer.outstandingBalance,
    runningAdvanceBalance: newAdvanceBal,
    runningStoreCreditBalance: bundle.storeCredit.availableBalance,
    paymentTransactionId: ptTx.id,
    paymentMethod: params.method,
    reference: params.reference,
    description: `Advance Deposit ${receiptNumber}: ${advance.description}`,
    recordedBy: params.userId,
    recordedByName: params.userName,
    idempotencyKey: `catx_${idempotencyKey}`,
  });

  // Liability accounting: DR Cash/Bank/Card Clearing -> CR 2200 Customer Advances Liability (NEVER revenue)
  const drAcct =
    params.method === 'cash'
      ? { code: '1000', name: 'Cash on Hand' }
      : params.method === 'debit_card' || params.method === 'credit_card'
        ? { code: '1020', name: 'Card & POS Terminal Clearing' }
        : { code: '1010', name: 'Bank Accounts' };

  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Advance Deposit ${receiptNumber} (${params.customer.fullName})`,
    sourceType: 'advance_deposit',
    sourceId: advance.id,
    lines: [
      { accountCode: drAcct.code, accountName: drAcct.name, debit: amt, credit: 0 },
      { accountCode: '2200', accountName: 'Customer Advances Liability', debit: 0, credit: amt },
    ],
  });

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Recorded advance deposit ${receiptNumber} (${amt}) for ${params.customer.fullName}`.slice(0, 100),
    entityType: 'customerAdvancePayment',
    entityId: advance.id,
  });

  return advance;
}

export async function refundAdvanceDeposit(params: {
  tenantId: string;
  advance: CustomerAdvancePayment;
  customer: Customer;
  amount: number;
  refundMethod: 'cash' | 'bank_transfer';
  reason: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
}): Promise<CustomerAdvancePayment> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'refund_customers', params.userPermissions) &&
    !checkPermission(params.userRole, 'approve', params.userPermissions)
  ) {
    throw new Error('Unauthorized: refunding customer advance deposits requires refund/approval permission.');
  }
  const amt = roundMoney(params.amount);
  if (amt <= 0 || amt > params.advance.remainingAmount) {
    throw new Error(`Refund amount must be between 0.01 and ${params.advance.remainingAmount}.`);
  }
  const now = new Date().toISOString();
  const newRemaining = roundMoney(params.advance.remainingAmount - amt);
  const updated: CustomerAdvancePayment = {
    ...params.advance,
    remainingAmount: newRemaining,
    refundedAmount: roundMoney(params.advance.refundedAmount + amt),
    status: newRemaining === 0 ? 'refunded' : 'partially_used',
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customerAdvancePayments', updated, 'set');

  const alloc: CustomerAdvanceAllocation = {
    id: generateId('adval'),
    tenantId: params.tenantId,
    advancePaymentId: params.advance.id,
    customerId: params.customer.id,
    allocationType: 'deposit_refund',
    amount: amt,
    allocatedDate: now,
    recordedBy: params.userId,
    recordedByName: params.userName,
    notes: params.reason,
    idempotencyKey: generateId('advref'),
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('customerAdvanceAllocations', alloc, 'set');

  const bundle = await getOrCreateCustomerAccountBundle(params.tenantId, params.customer, params.userId);
  const newAdvBal = roundMoney(Math.max(0, bundle.account.advanceBalance - amt));
  const updatedCust: Customer = {
    ...params.customer,
    advanceBalance: newAdvBal,
    accountVersion: (params.customer.accountVersion ?? 1) + 1,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customers', updatedCust, 'set');
  await saveTenantEntity(
    'customerAccounts',
    { ...bundle.account, advanceBalance: newAdvBal, balanceVersion: updatedCust.accountVersion ?? 2, updatedAt: now },
    'set'
  );

  await appendCustomerLedgerEntry({
    tenantId: params.tenantId,
    customer: updatedCust,
    ledgerType: 'advance',
    entryDirection: 'debit',
    amount: amt,
    runningDebtBalance: params.customer.outstandingBalance,
    runningAdvanceBalance: newAdvBal,
    runningStoreCreditBalance: bundle.storeCredit.availableBalance,
    paymentMethod: params.refundMethod,
    description: `Refunded Advance Deposit ${params.advance.receiptNumber}: ${params.reason}`,
    recordedBy: params.userId,
    recordedByName: params.userName,
    idempotencyKey: `catx_advref_${alloc.id}`,
  });

  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Advance Deposit Refund ${params.advance.receiptNumber} (${params.customer.fullName})`,
    sourceType: 'advance_refund',
    sourceId: alloc.id,
    lines: [
      { accountCode: '2200', accountName: 'Customer Advances Liability', debit: amt, credit: 0 },
      {
        accountCode: params.refundMethod === 'cash' ? '1000' : '1010',
        accountName: params.refundMethod === 'cash' ? 'Cash on Hand' : 'Bank Accounts',
        debit: 0,
        credit: amt,
      },
    ],
  });

  await saveTenantEntity(
    'creditApprovals',
    {
      id: generateId('capp'),
      tenantId: params.tenantId,
      customerId: params.customer.id,
      customerName: params.customer.fullName,
      requestedDebtAmount: amt,
      creditLimitAtTime: bundle.creditControl.creditLimit,
      projectedTotalDebt: bundle.account.outstandingDebt,
      overLimitBy: 0,
      approvalType: 'advance_refund',
      decision: 'approved',
      reason: params.reason,
      requestedBy: params.userId,
      requestedByName: params.userName,
      approvedBy: params.userId,
      approvedByName: params.userName,
      approvalDate: now,
      createdAt: now,
      updatedAt: now,
      createdBy: params.userId,
    },
    'set'
  );

  return updated;
}

export async function transferAdvanceBetweenOrders(params: {
  tenantId: string;
  advance: CustomerAdvancePayment;
  customer: Customer;
  targetOrderReference: string;
  userId: string;
  userName: string;
}): Promise<CustomerAdvancePayment> {
  const now = new Date().toISOString();
  const prevRef = params.advance.orderReference || 'Unassigned';
  const updated: CustomerAdvancePayment = {
    ...params.advance,
    orderReference: params.targetOrderReference.trim(),
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customerAdvancePayments', updated, 'set');

  await saveTenantEntity(
    'customerAdvanceAllocations',
    {
      id: generateId('adval'),
      tenantId: params.tenantId,
      advancePaymentId: params.advance.id,
      customerId: params.customer.id,
      targetOrderId: params.targetOrderReference.trim(),
      allocationType: 'order_transfer',
      amount: params.advance.remainingAmount,
      allocatedDate: now,
      recordedBy: params.userId,
      recordedByName: params.userName,
      notes: `Transferred from ${prevRef} to ${params.targetOrderReference.trim()}`,
      idempotencyKey: generateId('advtrf'),
      createdAt: now,
      updatedAt: now,
      createdBy: params.userId,
    },
    'set'
  );

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Transferred advance ${params.advance.receiptNumber} to ${params.targetOrderReference}`.slice(0, 100),
    entityType: 'customerAdvancePayment',
    entityId: params.advance.id,
  });

  return updated;
}

export async function issueStoreCredit(params: {
  tenantId: string;
  customer: Customer;
  amount: number;
  type: 'issue_promo' | 'issue_compensation' | 'issue_manual' | 'issue_refund';
  reason: string;
  expiryDays?: number;
  saleId?: string;
  refundId?: string;
  invoiceNumber?: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
  postAccounting?: boolean;
  idempotencyKey?: string;
}): Promise<{ account: StoreCreditAccount; transaction: StoreCreditTransaction }> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'issue_store_credit', params.userPermissions)
  ) {
    throw new Error('Unauthorized: your role cannot issue Store Credit.');
  }
  const amt = roundMoney(params.amount);
  if (amt <= 0) throw new Error('Store credit amount must be greater than zero.');
  if (!params.reason.trim()) throw new Error('A clear reason is required when issuing store credit.');

  const idempotencyKey = params.idempotencyKey || generateId('scidem');
  const existingTx = await localDb.storeCreditTransactions
    .where('idempotencyKey')
    .equals(idempotencyKey)
    .and((t) => t.tenantId === params.tenantId)
    .first();
  if (existingTx) {
    const acct = await localDb.storeCreditAccounts.get(existingTx.storeCreditAccountId);
    if (acct) return { account: acct, transaction: existingTx };
  }

  const now = new Date().toISOString();
  const bundle = await getOrCreateCustomerAccountBundle(params.tenantId, params.customer, params.userId);
  const newBalance = roundMoney(bundle.storeCredit.availableBalance + amt);

  let expiresAt = bundle.storeCredit.expiresAt;
  if (params.expiryDays && params.expiryDays > 0) {
    const exp = new Date();
    exp.setUTCDate(exp.getUTCDate() + params.expiryDays);
    expiresAt = exp.toISOString();
  }

  const updatedAccount: StoreCreditAccount = {
    ...bundle.storeCredit,
    availableBalance: newBalance,
    totalIssued: roundMoney(bundle.storeCredit.totalIssued + amt),
    expiryDays: params.expiryDays ?? bundle.storeCredit.expiryDays,
    expiresAt,
    status: 'active',
    balanceVersion: bundle.storeCredit.balanceVersion + 1,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('storeCreditAccounts', updatedAccount, 'set');

  const tx: StoreCreditTransaction = {
    id: generateId('sctx'),
    tenantId: params.tenantId,
    storeCreditAccountId: updatedAccount.id,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    type: params.type,
    amount: amt,
    balanceAfter: newBalance,
    saleId: params.saleId,
    refundId: params.refundId,
    invoiceNumber: params.invoiceNumber,
    reason: params.reason.trim(),
    approvedBy: params.userName,
    expiresAt,
    transactionDate: now,
    recordedBy: params.userId,
    recordedByName: params.userName,
    idempotencyKey,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('storeCreditTransactions', tx, 'set');

  const updatedCust: Customer = {
    ...params.customer,
    storeCreditBalance: newBalance,
    accountVersion: (params.customer.accountVersion ?? 1) + 1,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customers', updatedCust, 'set');
  await saveTenantEntity(
    'customerAccounts',
    {
      ...bundle.account,
      storeCreditBalance: newBalance,
      balanceVersion: updatedCust.accountVersion ?? 2,
      updatedAt: now,
      updatedBy: params.userId,
    },
    'set'
  );

  await appendCustomerLedgerEntry({
    tenantId: params.tenantId,
    customer: updatedCust,
    ledgerType: 'store_credit',
    entryDirection: 'credit',
    amount: amt,
    runningDebtBalance: params.customer.outstandingBalance,
    runningAdvanceBalance: bundle.account.advanceBalance,
    runningStoreCreditBalance: newBalance,
    saleId: params.saleId,
    invoiceNumber: params.invoiceNumber,
    description: `Store Credit Issued (${params.type.replace('issue_', '')}): ${params.reason}`,
    recordedBy: params.userId,
    recordedByName: params.userName,
    idempotencyKey: `catx_${idempotencyKey}`,
  });

  if (params.postAccounting !== false) {
    const drCode = params.type === 'issue_refund' ? '4100' : '6000';
    const drName = params.type === 'issue_refund' ? 'Sales Returns & Allowances' : 'Operating Expenses';
    await postJournalEntry({
      tenantId: params.tenantId,
      userId: params.userId,
      description: `Store Credit Issued (${params.customer.fullName}): ${params.reason}`,
      sourceType: 'store_credit_issue',
      sourceId: tx.id,
      lines: [
        { accountCode: drCode, accountName: drName, debit: amt, credit: 0 },
        { accountCode: '2210', accountName: 'Store Credit Liability', debit: 0, credit: amt },
      ],
    });
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Issued Store Credit ${amt} to ${params.customer.fullName}`.slice(0, 100),
    entityType: 'storeCreditAccount',
    entityId: updatedAccount.id,
  });

  return { account: updatedAccount, transaction: tx };
}

export async function adjustOrReverseStoreCredit(params: {
  tenantId: string;
  customer: Customer;
  amount: number;
  mode: 'reverse' | 'expire';
  reason: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
}): Promise<StoreCreditAccount> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'issue_store_credit', params.userPermissions) &&
    !checkPermission(params.userRole, 'reverse_payments', params.userPermissions)
  ) {
    throw new Error('Unauthorized: your role cannot adjust or reverse store credit.');
  }
  const bundle = await getOrCreateCustomerAccountBundle(params.tenantId, params.customer, params.userId);
  const amt = roundMoney(params.amount);
  if (amt <= 0 || amt > bundle.storeCredit.availableBalance) {
    throw new Error(`Adjustment amount must be between 0.01 and ${bundle.storeCredit.availableBalance}.`);
  }
  const now = new Date().toISOString();
  const newBalance = roundMoney(bundle.storeCredit.availableBalance - amt);
  const updated: StoreCreditAccount = {
    ...bundle.storeCredit,
    availableBalance: newBalance,
    totalExpired: params.mode === 'expire' ? roundMoney(bundle.storeCredit.totalExpired + amt) : bundle.storeCredit.totalExpired,
    totalReversed: params.mode === 'reverse' ? roundMoney(bundle.storeCredit.totalReversed + amt) : bundle.storeCredit.totalReversed,
    balanceVersion: bundle.storeCredit.balanceVersion + 1,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('storeCreditAccounts', updated, 'set');

  const txId = generateId('sctx');
  await saveTenantEntity(
    'storeCreditTransactions',
    {
      id: txId,
      tenantId: params.tenantId,
      storeCreditAccountId: updated.id,
      customerId: params.customer.id,
      customerName: params.customer.fullName,
      type: params.mode,
      amount: amt,
      balanceAfter: newBalance,
      reason: params.reason,
      approvedBy: params.userName,
      transactionDate: now,
      recordedBy: params.userId,
      recordedByName: params.userName,
      idempotencyKey: generateId('scadj'),
      createdAt: now,
      updatedAt: now,
      createdBy: params.userId,
    },
    'set'
  );

  const updatedCust: Customer = {
    ...params.customer,
    storeCreditBalance: newBalance,
    accountVersion: (params.customer.accountVersion ?? 1) + 1,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customers', updatedCust, 'set');
  await saveTenantEntity(
    'customerAccounts',
    { ...bundle.account, storeCreditBalance: newBalance, balanceVersion: updatedCust.accountVersion ?? 2, updatedAt: now },
    'set'
  );

  await appendCustomerLedgerEntry({
    tenantId: params.tenantId,
    customer: updatedCust,
    ledgerType: 'store_credit',
    entryDirection: 'debit',
    amount: amt,
    runningDebtBalance: params.customer.outstandingBalance,
    runningAdvanceBalance: bundle.account.advanceBalance,
    runningStoreCreditBalance: newBalance,
    description: `Store Credit ${params.mode}: ${params.reason}`,
    recordedBy: params.userId,
    recordedByName: params.userName,
    idempotencyKey: `catx_${txId}`,
  });

  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Store Credit ${params.mode} (${params.customer.fullName}): ${params.reason}`,
    sourceType: 'store_credit_adjust',
    sourceId: txId,
    lines: [
      { accountCode: '2210', accountName: 'Store Credit Liability', debit: amt, credit: 0 },
      { accountCode: '6000', accountName: 'Operating Expenses', debit: 0, credit: amt },
    ],
  });

  return updated;
}

export async function recordMultiInvoiceDebtCollection(params: {
  tenantId: string;
  branchId: string;
  customer: Customer;
  paymentRows: DebtCollectionPaymentRow[];
  allocationMode: 'selected_invoices' | 'oldest_first';
  selectedAllocations?: { debtRecordId: string; amount: number }[];
  notes?: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
  idempotencyKey?: string;
}): Promise<DebtCollection> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'receive_customer_payments', params.userPermissions)
  ) {
    throw new Error('Unauthorized: your role cannot receive customer debt payments.');
  }

  const idempotencyKey = params.idempotencyKey || generateId('dcidem');
  const existingDup = await localDb.debtCollections
    .where('idempotencyKey')
    .equals(idempotencyKey)
    .and((c) => c.tenantId === params.tenantId)
    .first();
  if (existingDup) return existingDup;

  const cleanRows = params.paymentRows
    .filter((r) => roundMoney(r.amount) > 0)
    .map((r) => ({ ...r, amount: roundMoney(r.amount) }));
  const totalCollected = roundMoney(cleanRows.reduce((s, r) => s + r.amount, 0));
  if (totalCollected <= 0) throw new Error('Collection amount must be greater than zero.');

  const bundle = await getOrCreateCustomerAccountBundle(params.tenantId, params.customer, params.userId);
  const now = new Date().toISOString();

  // Determine Invoice Allocations (FIFO or explicit) while preventing double-allocation
  const allocatedInvoices: DebtCollectionInvoiceAllocation[] = [];
  if (params.allocationMode === 'selected_invoices' && params.selectedAllocations?.length) {
    const selectedSum = roundMoney(params.selectedAllocations.reduce((s, a) => s + roundMoney(a.amount), 0));
    if (Math.abs(selectedSum - totalCollected) > 0.01) {
      throw new Error(
        `Allocated invoice total (${selectedSum}) must equal collected payment total (${totalCollected}).`
      );
    }
    const seenDebtIds = new Set<string>();
    for (const sel of params.selectedAllocations) {
      const amt = roundMoney(sel.amount);
      if (amt <= 0) continue;
      if (seenDebtIds.has(sel.debtRecordId)) {
        throw new Error('Duplicate invoice allocation detected in the same debt collection.');
      }
      seenDebtIds.add(sel.debtRecordId);
      const debt = bundle.openDebts.find((d) => d.id === sel.debtRecordId);
      if (!debt) throw new Error('Selected debt invoice is already closed or not found.');
      if (amt > debt.remainingDebt) {
        throw new Error(
          `Allocation (${amt}) exceeds remaining unpaid debt (${debt.remainingDebt}) on ${debt.invoiceNumber}.`
        );
      }
      allocatedInvoices.push({
        debtRecordId: debt.id,
        saleId: debt.saleId,
        invoiceNumber: debt.invoiceNumber,
        amount: amt,
      });
    }
  } else {
    let remainingToAllocate = totalCollected;
    for (const debt of bundle.openDebts) {
      if (remainingToAllocate <= 0) break;
      const apply = roundMoney(Math.min(debt.remainingDebt, remainingToAllocate));
      if (apply <= 0) continue;
      allocatedInvoices.push({
        debtRecordId: debt.id,
        saleId: debt.saleId,
        invoiceNumber: debt.invoiceNumber,
        amount: apply,
      });
      remainingToAllocate = roundMoney(remainingToAllocate - apply);
    }
  }

  // Apply allocations to CustomerDebtRecord & Sale records
  for (const item of allocatedInvoices) {
    const debt = await localDb.customerDebtRecords.get(item.debtRecordId);
    if (debt) {
      const newRemaining = roundMoney(Math.max(0, debt.remainingDebt - item.amount));
      const newPaid = roundMoney(debt.amountPaid + item.amount);
      await saveTenantEntity(
        'customerDebtRecords',
        {
          ...debt,
          amountPaid: newPaid,
          remainingDebt: newRemaining,
          status: newRemaining === 0 ? 'paid' : 'partial',
          lastPaymentDate: now,
          updatedAt: now,
          updatedBy: params.userId,
        },
        'set'
      );
    }
    const sale = await localDb.sales.get(item.saleId);
    if (sale) {
      const newSalePaid = roundMoney(sale.amountPaid + item.amount);
      const newSaleDue = roundMoney(Math.max(0, sale.balanceDue - item.amount));
      await saveTenantEntity(
        'sales',
        {
          ...sale,
          amountPaid: newSalePaid,
          balanceDue: newSaleDue,
          paymentStatus: newSaleDue === 0 ? 'paid' : 'partial',
          updatedAt: now,
          updatedBy: params.userId,
        },
        'set'
      );
    }
  }

  const existingCollections = await localDb.debtCollections.where('tenantId').equals(params.tenantId).toArray();
  const receiptNumber = `REC-${new Date().toISOString().slice(0, 7).replace('-', '')}-${String(existingCollections.length + 1).padStart(4, '0')}`;

  const collection: DebtCollection = {
    id: generateId('dcol'),
    tenantId: params.tenantId,
    receiptNumber,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    branchId: params.branchId,
    totalCollected,
    allocationMode: params.allocationMode,
    allocatedInvoices,
    paymentRows: cleanRows,
    collectionDate: now,
    recordedBy: params.userId,
    recordedByName: params.userName,
    notes: params.notes,
    idempotencyKey,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('debtCollections', collection, 'set');

  const cashAmt = roundMoney(cleanRows.filter((r) => r.method === 'cash').reduce((s, r) => s + r.amount, 0));
  const bankAmt = roundMoney(
    cleanRows
      .filter((r) => r.method === 'bank_transfer' || r.method === 'mobile_money' || r.method === 'custom')
      .reduce((s, r) => s + r.amount, 0)
  );
  const cardAmt = roundMoney(
    cleanRows
      .filter((r) => r.method === 'debit_card' || r.method === 'credit_card')
      .reduce((s, r) => s + r.amount, 0)
  );

  const ptTx: PaymentTransaction = {
    id: generateId('ptx'),
    tenantId: params.tenantId,
    transactionNumber: receiptNumber,
    sourceType: 'debt_collection',
    sourceId: collection.id,
    invoiceNumber: allocatedInvoices.map((a) => a.invoiceNumber).join(', ') || undefined,
    branchId: params.branchId,
    cashierId: params.userId,
    cashierName: params.userName,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    totalPayable: totalCollected,
    totalAllocated: totalCollected,
    cashReceived: cashAmt,
    bankTransferReceived: bankAmt,
    posCardReceived: cardAmt,
    storeCreditUsed: 0,
    advanceUsed: 0,
    customerDebtCreated: 0,
    overpaymentAmount: 0,
    changeGiven: 0,
    paymentType: cleanRows.length > 1 ? 'split' : 'full',
    paymentStatus: 'paid',
    transactionDate: now,
    notes: params.notes,
    idempotencyKey: `pt_${idempotencyKey}`,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('paymentTransactions', ptTx, 'set');

  for (let i = 0; i < cleanRows.length; i++) {
    const r = cleanRows[i];
    const alloc: PaymentAllocation = {
      id: generateId('pal'),
      tenantId: params.tenantId,
      paymentTransactionId: ptTx.id,
      debtCollectionId: collection.id,
      customerId: params.customer.id,
      branchId: params.branchId,
      method: r.method,
      customMethodName: r.customMethodName,
      amount: r.amount,
      reference: r.reference?.trim() || undefined,
      description: `Debt recovery ${receiptNumber}`,
      paymentDate: now,
      confirmationStatus: r.method === 'cash' ? 'cash_collected' : 'recorded_unverified',
      recordedBy: params.userId,
      recordedByName: params.userName,
      reconciled: r.method === 'cash',
      idempotencyKey: `pal_${idempotencyKey}_${i}`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.userId,
    };
    await saveTenantEntity('paymentAllocations', alloc, 'set');
    if (r.reference?.trim() && r.method !== 'cash') {
      await saveTenantEntity(
        'paymentReferences',
        {
          id: generateId('pref'),
          tenantId: params.tenantId,
          paymentAllocationId: alloc.id,
          paymentTransactionId: ptTx.id,
          method: r.method,
          referenceNumber: r.reference.trim(),
          amount: r.amount,
          customerId: params.customer.id,
          customerName: params.customer.fullName,
          cashierId: params.userId,
          cashierName: params.userName,
          branchId: params.branchId,
          verificationStatus: 'recorded_unverified',
          notes: `Debt collection ${receiptNumber}`,
          createdAt: now,
          updatedAt: now,
          createdBy: params.userId,
        },
        'set'
      );
    }
  }

  // Legacy CustomerPayment compatibility mirror
  const legacyPay: CustomerPayment = {
    id: generateId('cpay'),
    tenantId: params.tenantId,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    saleId: allocatedInvoices[0]?.saleId,
    amount: totalCollected,
    method: cleanRows.length > 1 ? 'split' : cleanRows[0].method,
    reference: cleanRows.map((r) => r.reference).filter(Boolean).join(', ') || receiptNumber,
    note: params.notes || `Settled ${allocatedInvoices.map((i) => i.invoiceNumber).join(', ')}`,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('customerPayments', legacyPay, 'set');

  // Update customer & customerAccount
  const appliedToDebt = roundMoney(Math.min(params.customer.outstandingBalance, totalCollected));
  const excessOverDebt = roundMoney(Math.max(0, totalCollected - params.customer.outstandingBalance));
  const newDebt = roundMoney(Math.max(0, params.customer.outstandingBalance - appliedToDebt));
  const newAdv = roundMoney(bundle.account.advanceBalance + excessOverDebt);
  const newTotalCredits = roundMoney((params.customer.totalCredits ?? 0) + totalCollected);
  const newTotalPayments = roundMoney((params.customer.totalPayments ?? 0) + totalCollected);

  if (excessOverDebt > 0) {
    await saveTenantEntity(
      'customerAdvancePayments',
      {
        id: generateId('adv'),
        tenantId: params.tenantId,
        customerId: params.customer.id,
        customerName: params.customer.fullName,
        receiptNumber: `ADV-${receiptNumber}`,
        originalAmount: excessOverDebt,
        remainingAmount: excessOverDebt,
        usedAmount: 0,
        refundedAmount: 0,
        paymentMethod: cleanRows[0].method,
        description: `Overpayment from debt collection ${receiptNumber}`,
        depositDate: now,
        status: 'active',
        recordedBy: params.userId,
        recordedByName: params.userName,
        idempotencyKey: `adv_dc_${idempotencyKey}`,
        createdAt: now,
        updatedAt: now,
        createdBy: params.userId,
      },
      'set'
    );
  }

  const remainingOverdue = roundMoney(
    bundle.openDebts
      .filter((d) => d.status === 'overdue')
      .reduce((s, d) => {
        const paidHere = allocatedInvoices.find((a) => a.debtRecordId === d.id)?.amount ?? 0;
        return s + Math.max(0, d.remainingDebt - paidHere);
      }, 0)
  );

  const newStatus = computeCustomerCreditStatus({
    creditEnabled: bundle.creditControl.creditEnabled,
    creditLimit: bundle.creditControl.creditLimit,
    outstandingDebt: newDebt,
    overdueAmount: remainingOverdue,
    warningThresholdPct: bundle.creditControl.warningThresholdPct,
  });

  const updatedCust: Customer = {
    ...params.customer,
    outstandingBalance: newDebt,
    advanceBalance: newAdv,
    totalCredits: newTotalCredits,
    totalPayments: newTotalPayments,
    overdueAmount: remainingOverdue,
    creditStatus: newStatus,
    lastPaymentDate: now,
    accountVersion: (params.customer.accountVersion ?? 1) + 1,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customers', updatedCust, 'set');
  await saveTenantEntity(
    'customerAccounts',
    {
      ...bundle.account,
      outstandingDebt: newDebt,
      advanceBalance: newAdv,
      totalCredits: newTotalCredits,
      totalPayments: newTotalPayments,
      availableCredit: roundMoney(Math.max(0, bundle.creditControl.creditLimit - newDebt)),
      overdueAmount: remainingOverdue,
      creditStatus: newStatus,
      lastPaymentDate: now,
      balanceVersion: updatedCust.accountVersion ?? 2,
      updatedAt: now,
      updatedBy: params.userId,
    },
    'set'
  );

  await appendCustomerLedgerEntry({
    tenantId: params.tenantId,
    customer: updatedCust,
    ledgerType: 'debt',
    entryDirection: 'credit',
    amount: totalCollected,
    runningDebtBalance: newDebt,
    runningAdvanceBalance: newAdv,
    runningStoreCreditBalance: bundle.storeCredit.availableBalance,
    paymentTransactionId: ptTx.id,
    paymentMethod: cleanRows.length > 1 ? 'split' : cleanRows[0].method,
    reference: cleanRows.map((r) => r.reference).filter(Boolean).join(', ') || receiptNumber,
    description: `Debt Collection ${receiptNumber} (${allocatedInvoices.map((i) => i.invoiceNumber).join(', ') || 'General AR'})`,
    recordedBy: params.userId,
    recordedByName: params.userName,
    idempotencyKey: `catx_${idempotencyKey}`,
  });

  // Double-Entry Journal: DR Cash/Bank/Card Clearing -> CR 1100 Accounts Receivable (+ 2200 Advance if excess)
  const jeLines: JournalLine[] = [];
  if (cashAmt > 0) jeLines.push({ accountCode: '1000', accountName: 'Cash on Hand', debit: cashAmt, credit: 0 });
  if (bankAmt > 0) jeLines.push({ accountCode: '1010', accountName: 'Bank Accounts', debit: bankAmt, credit: 0 });
  if (cardAmt > 0) jeLines.push({ accountCode: '1020', accountName: 'Card & POS Terminal Clearing', debit: cardAmt, credit: 0 });
  if (appliedToDebt > 0) jeLines.push({ accountCode: '1100', accountName: 'Accounts Receivable', debit: 0, credit: appliedToDebt });
  if (excessOverDebt > 0) jeLines.push({ accountCode: '2200', accountName: 'Customer Advances Liability', debit: 0, credit: excessOverDebt });

  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Debt Collection ${receiptNumber} (${params.customer.fullName})`,
    sourceType: 'customer_payment',
    sourceId: collection.id,
    lines: jeLines,
  });

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Collected ${totalCollected} from ${params.customer.fullName} (${receiptNumber})`.slice(0, 100),
    entityType: 'debtCollection',
    entityId: collection.id,
  });

  return collection;
}

export async function processAdvancedRefund(params: {
  tenant: Tenant;
  sale: Sale;
  refundAmount?: number;
  refundDestination: RefundDestination;
  reference?: string;
  reason: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
  idempotencyKey?: string;
}): Promise<{ sale: Sale; refund: RefundTransaction; storeCreditTx?: StoreCreditTransaction }> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'refund_customers', params.userPermissions) &&
    !checkPermission(params.userRole, 'refund', params.userPermissions)
  ) {
    throw new Error('Unauthorized: your role cannot process customer refunds.');
  }

  const { tenant, sale } = params;
  const idempotencyKey = params.idempotencyKey || generateId('refidem');
  const existingDup = await localDb.refundTransactions
    .where('idempotencyKey')
    .equals(idempotencyKey)
    .and((r) => r.tenantId === tenant.id)
    .first();
  if (existingDup) {
    const refreshedSale = (await localDb.sales.get(sale.id)) || sale;
    return { sale: refreshedSale, refund: existingDup };
  }

  if (sale.status === 'refunded') {
    throw new Error('This sale has already been fully refunded.');
  }

  const alreadyRefunded = roundMoney(sale.refundedAmount ?? 0);
  const maxRefundable = roundMoney(Math.max(0, sale.total - alreadyRefunded));
  const refundAmt = roundMoney(params.refundAmount ?? maxRefundable);
  if (refundAmt <= 0 || refundAmt > maxRefundable) {
    throw new Error(`Refund amount (${refundAmt}) exceeds remaining refundable total (${maxRefundable}).`);
  }

  const isFullRefund = roundMoney(alreadyRefunded + refundAmt) >= roundMoney(sale.total);
  const now = new Date().toISOString();

  // Reverse stock cleanly on full refund (or proportional note on partial)
  let itemsReturnedCount = 0;
  if (isFullRefund && alreadyRefunded === 0) {
    for (const item of sale.items) {
      itemsReturnedCount += item.quantity;
      const prod = await localDb.products.get(item.productId);
      if (prod) {
        const prevStock = prod.currentStock;
        const newStock = roundMoney(prevStock + item.quantity);
        const branchStock = { ...(prod.branchStock || {}) };
        branchStock[sale.branchId] = roundMoney((branchStock[sale.branchId] ?? prevStock) + item.quantity);
        await saveTenantEntity(
          'products',
          {
            ...prod,
            currentStock: newStock,
            branchStock,
            updatedAt: now,
            updatedBy: params.userId,
          },
          'set'
        );
        await saveTenantEntity(
          'stockMovements',
          {
            id: generateId('smv'),
            tenantId: tenant.id,
            productId: prod.id,
            productName: prod.name,
            branchId: sale.branchId,
            type: 'return_in',
            quantity: item.quantity,
            previousStock: prevStock,
            newStock,
            unitCost: prod.costPrice,
            referenceType: 'sale',
            referenceId: sale.id,
            note: `Refund ${sale.invoiceNumber}: ${params.reason}`,
            createdAt: now,
            updatedAt: now,
            createdBy: params.userId,
          },
          'set'
        );
      }
    }
  }

  const customer = sale.customerId ? await localDb.customers.get(sale.customerId) : undefined;
  if (
    (params.refundDestination === 'store_credit' || params.refundDestination === 'apply_to_debt') &&
    !customer
  ) {
    throw new Error('Registered customer required for Store Credit or Debt-Applied refunds.');
  }

  const existingRefs = await localDb.refundTransactions.where('tenantId').equals(tenant.id).toArray();
  const refundNumber = `REF-${new Date().toISOString().slice(0, 7).replace('-', '')}-${String(existingRefs.length + 1).padStart(4, '0')}`;
  const refundId = generateId('ref');

  let storeCreditTx: StoreCreditTransaction | undefined;
  let debtReducedAmount = 0;
  let creditOverflowStoreCredit = 0;

  if (customer) {
    const bundle = await getOrCreateCustomerAccountBundle(tenant.id, customer, params.userId);
    if (params.refundDestination === 'store_credit') {
      const issued = await issueStoreCredit({
        tenantId: tenant.id,
        customer,
        amount: refundAmt,
        type: 'issue_refund',
        reason: `Refund for ${sale.invoiceNumber}: ${params.reason}`,
        expiryDays: tenant.defaultStoreCreditExpiryDays,
        saleId: sale.id,
        refundId,
        invoiceNumber: sale.invoiceNumber,
        userId: params.userId,
        userName: params.userName,
        postAccounting: false, // Handled cleanly inside combined refund journal below
        idempotencyKey: `sctx_ref_${idempotencyKey}`,
      });
      storeCreditTx = issued.transaction;
    } else if (params.refundDestination === 'apply_to_debt') {
      debtReducedAmount = roundMoney(Math.min(customer.outstandingBalance, refundAmt));
      creditOverflowStoreCredit = roundMoney(Math.max(0, refundAmt - debtReducedAmount));

      // Reduce CustomerDebtRecord(s), prioritizing the refunded sale's debt first
      let remDebtReduction = debtReducedAmount;
      const orderedDebts = [
        ...bundle.openDebts.filter((d) => d.saleId === sale.id),
        ...bundle.openDebts.filter((d) => d.saleId !== sale.id),
      ];
      for (const d of orderedDebts) {
        if (remDebtReduction <= 0) break;
        const cut = roundMoney(Math.min(d.remainingDebt, remDebtReduction));
        const nextRem = roundMoney(d.remainingDebt - cut);
        await saveTenantEntity(
          'customerDebtRecords',
          {
            ...d,
            amountPaid: roundMoney(d.amountPaid + cut),
            remainingDebt: nextRem,
            status: nextRem === 0 ? 'paid' : 'partial',
            lastPaymentDate: now,
            updatedAt: now,
            updatedBy: params.userId,
          },
          'set'
        );
        remDebtReduction = roundMoney(remDebtReduction - cut);
      }

      const refreshedCust = (await localDb.customers.get(customer.id)) || customer;
      const newDebt = roundMoney(Math.max(0, refreshedCust.outstandingBalance - debtReducedAmount));
      await saveTenantEntity(
        'customers',
        {
          ...refreshedCust,
          outstandingBalance: newDebt,
          updatedAt: now,
          updatedBy: params.userId,
        },
        'set'
      );

      if (creditOverflowStoreCredit > 0) {
        const latestCust = (await localDb.customers.get(customer.id)) || refreshedCust;
        const issuedOverflow = await issueStoreCredit({
          tenantId: tenant.id,
          customer: latestCust,
          amount: creditOverflowStoreCredit,
          type: 'issue_refund',
          reason: `Refund surplus from ${sale.invoiceNumber} after clearing debt`,
          saleId: sale.id,
          refundId,
          invoiceNumber: sale.invoiceNumber,
          userId: params.userId,
          userName: params.userName,
          postAccounting: false,
          idempotencyKey: `sctx_refov_${idempotencyKey}`,
        });
        storeCreditTx = issuedOverflow.transaction;
      }
    } else if (sale.balanceDue > 0) {
      // If cash/bank/card/adjustment refund on a sale with open debt, reduce debt portion first
      const debtClearedHere = roundMoney(Math.min(customer.outstandingBalance, Math.min(sale.balanceDue, refundAmt)));
      debtReducedAmount = debtClearedHere;
      let remCut = debtClearedHere;
      const orderedDebts = [
        ...bundle.openDebts.filter((d) => d.saleId === sale.id),
        ...bundle.openDebts.filter((d) => d.saleId !== sale.id),
      ];
      for (const d of orderedDebts) {
        if (remCut <= 0) break;
        const cut = roundMoney(Math.min(d.remainingDebt, remCut));
        const nextRem = roundMoney(d.remainingDebt - cut);
        await saveTenantEntity(
          'customerDebtRecords',
          {
            ...d,
            amountPaid: roundMoney(d.amountPaid + cut),
            remainingDebt: nextRem,
            status: nextRem === 0 ? 'paid' : 'partial',
            lastPaymentDate: now,
            updatedAt: now,
            updatedBy: params.userId,
          },
          'set'
        );
        remCut = roundMoney(remCut - cut);
      }
      if (debtClearedHere > 0) {
        const refreshedCust = (await localDb.customers.get(customer.id)) || customer;
        await saveTenantEntity(
          'customers',
          {
            ...refreshedCust,
            outstandingBalance: roundMoney(Math.max(0, refreshedCust.outstandingBalance - debtClearedHere)),
            updatedAt: now,
            updatedBy: params.userId,
          },
          'set'
        );
      }
    }

    // Reverse loyalty points if full refund
    if (isFullRefund && (sale.loyaltyPointsEarned ?? 0) > 0) {
      const latestCust = (await localDb.customers.get(customer.id)) || customer;
      const pts = sale.loyaltyPointsEarned ?? 0;
      await saveTenantEntity(
        'customers',
        {
          ...latestCust,
          totalPurchases: roundMoney(Math.max(0, latestCust.totalPurchases - sale.total)),
          loyaltyPoints: Math.max(0, latestCust.loyaltyPoints - pts),
          updatedAt: now,
          updatedBy: params.userId,
        },
        'set'
      );
      await saveTenantEntity(
        'loyaltyTransactions',
        {
          id: generateId('loy'),
          tenantId: tenant.id,
          customerId: customer.id,
          customerName: customer.fullName,
          saleId: sale.id,
          type: 'reverse',
          points: -pts,
          description: `Reversed from refund ${sale.invoiceNumber}`,
          createdAt: now,
          updatedAt: now,
          createdBy: params.userId,
        },
        'set'
      );
    }

    // Record Account Transaction for refund
    const postCust = (await localDb.customers.get(customer.id)) || customer;
    const postBundle = await getOrCreateCustomerAccountBundle(tenant.id, postCust, params.userId);
    await appendCustomerLedgerEntry({
      tenantId: tenant.id,
      customer: postCust,
      ledgerType: 'refund',
      entryDirection: 'credit',
      amount: refundAmt,
      runningDebtBalance: postBundle.account.outstandingDebt,
      runningAdvanceBalance: postBundle.account.advanceBalance,
      runningStoreCreditBalance: postBundle.storeCredit.availableBalance,
      saleId: sale.id,
      invoiceNumber: sale.invoiceNumber,
      reference: refundNumber,
      description: `Refund ${refundNumber} (${params.refundDestination.replace('_', ' ')}): ${params.reason}`,
      recordedBy: params.userId,
      recordedByName: params.userName,
      idempotencyKey: `catx_ref_${idempotencyKey}`,
    });
  }

  // Balanced Double-Entry Reversal Journal
  const ratio = sale.total > 0 ? refundAmt / sale.total : 1;
  const taxPortion = roundMoney(sale.taxTotal * ratio);
  const netPortion = roundMoney(refundAmt - taxPortion);
  const lines: JournalLine[] = [];

  if (netPortion > 0) {
    lines.push({ accountCode: '4100', accountName: 'Sales Returns & Allowances', debit: netPortion, credit: 0 });
  }
  if (taxPortion > 0) {
    lines.push({ accountCode: '2100', accountName: 'Tax Liabilities', debit: taxPortion, credit: 0 });
  }

  if (params.refundDestination === 'store_credit') {
    lines.push({ accountCode: '2210', accountName: 'Store Credit Liability', debit: 0, credit: refundAmt });
  } else if (params.refundDestination === 'apply_to_debt') {
    if (debtReducedAmount > 0) {
      lines.push({ accountCode: '1100', accountName: 'Accounts Receivable', debit: 0, credit: debtReducedAmount });
    }
    if (creditOverflowStoreCredit > 0) {
      lines.push({
        accountCode: '2210',
        accountName: 'Store Credit Liability',
        debit: 0,
        credit: creditOverflowStoreCredit,
      });
    }
  } else {
    if (debtReducedAmount > 0) {
      lines.push({ accountCode: '1100', accountName: 'Accounts Receivable', debit: 0, credit: debtReducedAmount });
    }
    const netCashPayout = roundMoney(Math.max(0, refundAmt - debtReducedAmount));
    if (netCashPayout > 0) {
      if (params.refundDestination === 'bank_transfer') {
        lines.push({ accountCode: '1010', accountName: 'Bank Accounts', debit: 0, credit: netCashPayout });
      } else if (params.refundDestination === 'pos_card') {
        lines.push({
          accountCode: '1020',
          accountName: 'Card & POS Terminal Clearing',
          debit: 0,
          credit: netCashPayout,
        });
      } else {
        lines.push({ accountCode: '1000', accountName: 'Cash on Hand', debit: 0, credit: netCashPayout });
      }
    }
  }

  if (isFullRefund && alreadyRefunded === 0 && sale.cogsTotal > 0) {
    lines.push({ accountCode: '1200', accountName: 'Inventory Asset', debit: sale.cogsTotal, credit: 0 });
    lines.push({ accountCode: '5000', accountName: 'Cost of Goods Sold', debit: 0, credit: sale.cogsTotal });
  }

  await postJournalEntry({
    tenantId: tenant.id,
    userId: params.userId,
    description: `Refund ${refundNumber} for ${sale.invoiceNumber} (${params.refundDestination})`,
    sourceType: 'refund',
    sourceId: refundId,
    lines,
    isReversal: true,
  });

  const refundTx: RefundTransaction = {
    id: refundId,
    tenantId: tenant.id,
    refundNumber,
    saleId: sale.id,
    invoiceNumber: sale.invoiceNumber,
    branchId: sale.branchId,
    customerId: sale.customerId,
    customerName: sale.customerName,
    refundAmount: refundAmt,
    refundDestination: params.refundDestination,
    reference: params.reference?.trim() || undefined,
    reason: params.reason,
    itemsReturnedCount,
    storeCreditTxId: storeCreditTx?.id,
    debtReducedAmount,
    processedBy: params.userId,
    processedByName: params.userName,
    approvedBy: params.userName,
    refundDate: now,
    status: 'completed',
    idempotencyKey,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('refundTransactions', refundTx, 'set');

  const updatedSale: Sale = {
    ...sale,
    status: isFullRefund ? 'refunded' : 'partially_refunded',
    refundedAmount: roundMoney(alreadyRefunded + refundAmt),
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('sales', updatedSale, 'set');

  await appendAuditLog({
    tenantId: tenant.id,
    userId: params.userId,
    userName: params.userName,
    action: `Refunded ${sale.invoiceNumber} (${refundAmt} via ${params.refundDestination})`.slice(0, 100),
    entityType: 'refundTransaction',
    entityId: refundId,
  });

  return { sale: updatedSale, refund: refundTx, storeCreditTx };
}

export async function updateCustomerCreditControl(params: {
  tenantId: string;
  customer: Customer;
  creditEnabled: boolean;
  creditLimit: number;
  paymentTerms: CreditTerm;
  customTermDays?: number;
  maxOverdueDays: number;
  suspended?: boolean;
  notes?: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
}): Promise<CustomerCreditLimit> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'override_credit_limits', params.userPermissions) &&
    !checkPermission(params.userRole, 'approve_credit_sales', params.userPermissions)
  ) {
    throw new Error('Unauthorized: only managers or owners can update customer credit limits and terms.');
  }

  const now = new Date().toISOString();
  const bundle = await getOrCreateCustomerAccountBundle(params.tenantId, params.customer, params.userId);
  const status = computeCustomerCreditStatus({
    creditEnabled: params.creditEnabled,
    creditLimit: params.creditLimit,
    outstandingDebt: params.customer.outstandingBalance,
    overdueAmount: bundle.account.overdueAmount,
    currentlySuspended: params.suspended,
    warningThresholdPct: bundle.creditControl.warningThresholdPct,
  });

  const updatedControl: CustomerCreditLimit = {
    ...bundle.creditControl,
    creditEnabled: params.creditEnabled,
    creditLimit: roundMoney(Math.max(0, params.creditLimit)),
    paymentTerms: params.paymentTerms,
    customTermDays: params.customTermDays,
    maxOverdueDays: Math.max(0, params.maxOverdueDays),
    creditStatus: status,
    lastReviewedAt: now,
    lastReviewedBy: params.userName,
    notes: params.notes,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customerCreditLimits', updatedControl, 'set');

  const updatedCust: Customer = {
    ...params.customer,
    creditLimit: updatedControl.creditLimit,
    creditEnabled: updatedControl.creditEnabled,
    paymentTerms: updatedControl.paymentTerms,
    maxOverdueDays: updatedControl.maxOverdueDays,
    creditStatus: status,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('customers', updatedCust, 'set');
  await saveTenantEntity(
    'customerAccounts',
    {
      ...bundle.account,
      creditLimit: updatedControl.creditLimit,
      availableCredit: roundMoney(Math.max(0, updatedControl.creditLimit - bundle.account.outstandingDebt)),
      creditStatus: status,
      updatedAt: now,
      updatedBy: params.userId,
    },
    'set'
  );

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Updated credit controls for ${params.customer.fullName}: Limit ${updatedControl.creditLimit}`.slice(0, 100),
    entityType: 'customerCreditLimit',
    entityId: updatedControl.id,
  });

  return updatedControl;
}

export async function verifyPaymentReference(params: {
  tenantId: string;
  refRecord: PaymentReferenceRecord;
  verificationStatus: 'verified' | 'disputed';
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
  notes?: string;
}): Promise<PaymentReferenceRecord> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'reconcile_payments', params.userPermissions)
  ) {
    throw new Error('Unauthorized: payment verification requires reconciliation permission.');
  }
  const now = new Date().toISOString();
  const updated: PaymentReferenceRecord = {
    ...params.refRecord,
    verificationStatus: params.verificationStatus,
    verifiedBy: params.userName,
    verifiedAt: now,
    notes: params.notes || params.refRecord.notes,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('paymentReferences', updated, 'set');

  const alloc = await localDb.paymentAllocations.get(params.refRecord.paymentAllocationId);
  if (alloc) {
    await saveTenantEntity(
      'paymentAllocations',
      {
        ...alloc,
        confirmationStatus: params.verificationStatus === 'verified' ? 'verified' : 'disputed',
        reconciled: params.verificationStatus === 'verified',
        reconciledAt: params.verificationStatus === 'verified' ? now : undefined,
        reconciledBy: params.verificationStatus === 'verified' ? params.userName : undefined,
        updatedAt: now,
        updatedBy: params.userId,
      },
      'set'
    );
  }
  return updated;
}

export async function runPaymentReconciliation(params: {
  tenantId: string;
  branchId: string;
  periodStart: string;
  periodEnd: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
}): Promise<PaymentReconciliation> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'reconcile_payments', params.userPermissions)
  ) {
    throw new Error('Unauthorized: your role cannot run payment reconciliations.');
  }

  const startMs = new Date(params.periodStart).getTime();
  const endMs = new Date(params.periodEnd).getTime() + 86400000;
  const inRange = (iso: string) => {
    const t = new Date(iso).getTime();
    return t >= startMs && t <= endMs;
  };
  const matchBranch = (bId: string) => params.branchId === 'all' || bId === params.branchId;

  const [sales, allocs, refs, refunds, shifts] = await Promise.all([
    localDb.sales.where('tenantId').equals(params.tenantId).toArray(),
    localDb.paymentAllocations.where('tenantId').equals(params.tenantId).toArray(),
    localDb.paymentReferences.where('tenantId').equals(params.tenantId).toArray(),
    localDb.refundTransactions.where('tenantId').equals(params.tenantId).toArray(),
    localDb.cashShifts.where('tenantId').equals(params.tenantId).toArray(),
  ]);

  const scopedSales = sales.filter((s) => s.status !== 'draft' && s.status !== 'cancelled' && matchBranch(s.branchId) && inRange(s.createdAt));
  const scopedAllocs = allocs.filter((a) => matchBranch(a.branchId) && inRange(a.paymentDate) && a.confirmationStatus !== 'reversed');
  const scopedRefs = refs.filter((r) => matchBranch(r.branchId) && inRange(r.createdAt));
  const scopedRefunds = refunds.filter((r) => matchBranch(r.branchId) && inRange(r.refundDate));
  const scopedShifts = shifts.filter((s) => matchBranch(s.branchId) && s.status === 'closed' && inRange(s.closedAt || s.updatedAt));

  const discrepancies: ReconciliationDiscrepancy[] = [];

  // 1. Missing references on bank_transfer / card rows
  for (const a of scopedAllocs) {
    if ((a.method === 'bank_transfer' || a.method === 'debit_card' || a.method === 'credit_card') && !a.reference) {
      discrepancies.push({
        id: generateId('disc'),
        category: 'missing_reference',
        severity: 'medium',
        referenceId: a.id,
        description: `Missing reference on ${a.method.replace('_', ' ')} allocation (${a.description || a.id})`,
        amount: a.amount,
        resolved: false,
      });
    }
    if (a.method === 'bank_transfer' && a.confirmationStatus === 'recorded_unverified') {
      discrepancies.push({
        id: generateId('disc'),
        category: 'unverified_transfer',
        severity: 'medium',
        referenceId: a.id,
        description: `Bank transfer recorded (${a.reference || 'No Ref'}) awaiting manual bank statement verification`,
        amount: a.amount,
        resolved: false,
      });
    }
  }

  // 2. Duplicate references
  const seenRefCount = new Map<string, PaymentReferenceRecord[]>();
  for (const r of scopedRefs) {
    const key = r.referenceNumber.trim().toLowerCase();
    seenRefCount.set(key, [...(seenRefCount.get(key) || []), r]);
  }
  for (const [refNum, items] of seenRefCount.entries()) {
    if (items.length > 1) {
      discrepancies.push({
        id: generateId('disc'),
        category: 'duplicate_reference',
        severity: 'high',
        referenceId: items[0].id,
        description: `Duplicate reference "${refNum}" recorded ${items.length} times`,
        amount: roundMoney(items.reduce((s, i) => s + i.amount, 0)),
        resolved: false,
      });
    }
  }

  // 3. Overpayments & Unsettled Sales
  for (const s of scopedSales) {
    if ((s.overpaymentAmount ?? 0) > 0) {
      discrepancies.push({
        id: generateId('disc'),
        category: 'overpayment',
        severity: 'low',
        referenceId: s.id,
        description: `Overpayment on ${s.invoiceNumber} (${s.customerName})`,
        amount: s.overpaymentAmount ?? 0,
        resolved: Boolean(s.changeGiven || s.storeCreditUsed !== undefined),
      });
    }
    if (s.balanceDue > 0 && s.dueDate && new Date(s.dueDate).getTime() < Date.now()) {
      discrepancies.push({
        id: generateId('disc'),
        category: 'unsettled_sale',
        severity: 'high',
        referenceId: s.id,
        description: `Past-due unsettled sale ${s.invoiceNumber} (${s.customerName})`,
        amount: s.balanceDue,
        resolved: false,
      });
    }
    // Check unallocated difference on sale vs allocations
    const saleAllocsSum = roundMoney(
      scopedAllocs.filter((a) => a.saleId === s.id).reduce((sum, a) => sum + a.amount, 0)
    );
    if (scopedAllocs.some((a) => a.saleId === s.id) && Math.abs(saleAllocsSum - s.total) > 1 && (s.overpaymentAmount ?? 0) === 0) {
      discrepancies.push({
        id: generateId('disc'),
        category: 'unallocated_payment',
        severity: 'high',
        referenceId: s.id,
        description: `Sale ${s.invoiceNumber} total (${s.total}) differs from linked allocations (${saleAllocsSum})`,
        amount: roundMoney(Math.abs(s.total - saleAllocsSum)),
        resolved: false,
      });
    }
  }

  // 4. Cashier shift variances
  for (const sh of scopedShifts) {
    if (sh.variance !== undefined && Math.abs(sh.variance) > 0.01) {
      discrepancies.push({
        id: generateId('disc'),
        category: 'cashier_variance',
        severity: Math.abs(sh.variance) > 1000 ? 'high' : 'medium',
        referenceId: sh.id,
        description: `Cashier shift variance for ${sh.cashierName}: ${sh.variance}`,
        amount: Math.abs(sh.variance),
        resolved: false,
      });
    }
  }

  const cashTotal = roundMoney(scopedAllocs.filter((a) => a.method === 'cash').reduce((s, a) => s + a.amount, 0));
  const bankTransferTotal = roundMoney(
    scopedAllocs.filter((a) => a.method === 'bank_transfer' || a.method === 'mobile_money').reduce((s, a) => s + a.amount, 0)
  );
  const posCardTotal = roundMoney(
    scopedAllocs.filter((a) => a.method === 'debit_card' || a.method === 'credit_card').reduce((s, a) => s + a.amount, 0)
  );
  const storeCreditTotal = roundMoney(scopedAllocs.filter((a) => a.method === 'store_credit').reduce((s, a) => s + a.amount, 0));
  const advanceUsedTotal = roundMoney(scopedAllocs.filter((a) => a.method === 'advance_payment').reduce((s, a) => s + a.amount, 0));
  const creditDebtTotal = roundMoney(scopedAllocs.filter((a) => a.method === 'customer_credit').reduce((s, a) => s + a.amount, 0));
  const refundTotal = roundMoney(scopedRefunds.reduce((s, r) => s + r.refundAmount, 0));
  const expectedTotal = roundMoney(scopedSales.reduce((s, x) => s + x.total, 0));
  const recordedTotal = roundMoney(
    cashTotal + bankTransferTotal + posCardTotal + storeCreditTotal + advanceUsedTotal + creditDebtTotal
  );

  const now = new Date().toISOString();
  const rec: PaymentReconciliation = {
    id: generateId('prec'),
    tenantId: params.tenantId,
    branchId: params.branchId,
    reconciliationDate: now,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    expectedTotal,
    recordedTotal,
    cashTotal,
    bankTransferTotal,
    posCardTotal,
    storeCreditTotal,
    advanceUsedTotal,
    creditDebtTotal,
    refundTotal,
    discrepancyCount: discrepancies.filter((d) => !d.resolved).length,
    discrepancies,
    status: discrepancies.some((d) => !d.resolved) ? 'open' : 'resolved',
    reconciledBy: params.userId,
    reconciledByName: params.userName,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('paymentReconciliations', rec, 'set');
  return rec;
}

export async function resolveReconciliationDiscrepancy(params: {
  reconciliation: PaymentReconciliation;
  discrepancyId: string;
  resolutionNote: string;
  userId: string;
  userName: string;
}): Promise<PaymentReconciliation> {
  const now = new Date().toISOString();
  const updatedList = params.reconciliation.discrepancies.map((d) =>
    d.id === params.discrepancyId
      ? {
          ...d,
          resolved: true,
          resolvedBy: params.userName,
          resolvedAt: now,
          resolutionNote: params.resolutionNote,
        }
      : d
  );
  const openCount = updatedList.filter((d) => !d.resolved).length;
  const updated: PaymentReconciliation = {
    ...params.reconciliation,
    discrepancies: updatedList,
    discrepancyCount: openCount,
    status: openCount === 0 ? 'resolved' : 'open',
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('paymentReconciliations', updated, 'set');
  return updated;
}

export async function reversePaymentTransaction(params: {
  tenantId: string;
  paymentTransaction: PaymentTransaction;
  reason: string;
  userId: string;
  userName: string;
  userRole?: RoleKey | string;
  userPermissions?: PermissionKey[];
}): Promise<void> {
  if (
    params.userRole &&
    !checkPermission(params.userRole, 'reverse_payments', params.userPermissions)
  ) {
    throw new Error('Unauthorized: your role cannot reverse payments.');
  }
  const now = new Date().toISOString();
  const allocs = await localDb.paymentAllocations
    .where('paymentTransactionId')
    .equals(params.paymentTransaction.id)
    .toArray();
  for (const a of allocs) {
    await saveTenantEntity(
      'paymentAllocations',
      { ...a, confirmationStatus: 'reversed', updatedAt: now, updatedBy: params.userId },
      'set'
    );
  }
  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Reversed payment ${params.paymentTransaction.transactionNumber}: ${params.reason}`.slice(0, 100),
    entityType: 'paymentTransaction',
    entityId: params.paymentTransaction.id,
  });
}
