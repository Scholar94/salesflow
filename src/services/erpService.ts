import { DEFAULT_CHART_OF_ACCOUNTS, DEMO_TENANT_ID } from '../constants/erp';
import { getOrCreateDeviceId, localDb } from '../offline/db';
import { enqueueSyncOperation, SyncableCollection } from '../synchronization/syncEngine';
import {
  Account,
  AuditLog,
  Branch,
  CashShift,
  Customer,
  CustomerPayment,
  Expense,
  JournalEntry,
  JournalLine,
  LoyaltyTransaction,
  NotificationItem,
  OnlineOrder,
  PaymentMethodType,
  Product,
  PurchaseOrder,
  Sale,
  SaleItem,
  StockMovement,
  StockTransfer,
  Supplier,
  SupplierPayment,
  Tenant,
} from '../types/erp';
import {
  calculateSaleSummary,
  generateId,
  generateNextInvoiceNumber,
  isJournalBalanced,
  roundMoney,
} from '../utils/calculations';

export async function saveTenantEntity<T extends { id: string; tenantId: string }>(
  collectionName: SyncableCollection,
  record: T,
  operation: 'set' | 'update' = 'set'
): Promise<T> {
  const table = (localDb as unknown as Record<string, { put: (r: T) => Promise<string> }>)[collectionName];
  const withSync = {
    ...record,
    _syncStatus: record.tenantId === DEMO_TENANT_ID ? 'synced' : 'pending',
  } as T;
  await table.put(withSync);
  await enqueueSyncOperation({
    tenantId: record.tenantId,
    collectionName,
    docId: record.id,
    operation,
    payload: record as unknown as Record<string, unknown>,
  });
  return withSync;
}

export async function deleteTenantEntity(
  collectionName: SyncableCollection,
  tenantId: string,
  docId: string
): Promise<void> {
  const table = (localDb as unknown as Record<string, { delete: (id: string) => Promise<void> }>)[collectionName];
  await table.delete(docId);
  await enqueueSyncOperation({
    tenantId,
    collectionName,
    docId,
    operation: 'delete',
    payload: { id: docId, tenantId },
  });
}

export async function appendAuditLog(params: {
  tenantId: string;
  userId: string;
  userName?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  details?: string;
}): Promise<void> {
  const log: AuditLog = {
    id: generateId('aud'),
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    details: params.details,
    deviceId: getOrCreateDeviceId(),
    createdAt: new Date().toISOString(),
  };
  await localDb.auditLogs.put(log);
  await enqueueSyncOperation({
    tenantId: params.tenantId,
    collectionName: 'auditLogs',
    docId: log.id,
    operation: 'set',
    payload: log as unknown as Record<string, unknown>,
  });
}

export async function ensureChartOfAccounts(tenantId: string, userId: string): Promise<Account[]> {
  const existing = await localDb.accounts.where('tenantId').equals(tenantId).toArray();
  const existingCodes = new Set(existing.map((a) => a.code));
  const missing = DEFAULT_CHART_OF_ACCOUNTS.filter((a) => !existingCodes.has(a.code));
  if (missing.length === 0) return existing;

  const now = new Date().toISOString();
  const created: Account[] = missing.map((a) => ({
    id: `${tenantId}_acct_${a.code}`,
    tenantId,
    code: a.code,
    name: a.name,
    type: a.type,
    balance: 0,
    isSystem: a.isSystem,
    createdAt: now,
    updatedAt: now,
    createdBy: userId,
  }));
  for (const acct of created) {
    await saveTenantEntity('accounts', acct, 'set');
  }
  return [...existing, ...created];
}

export async function postJournalEntry(params: {
  tenantId: string;
  userId: string;
  description: string;
  sourceType: JournalEntry['sourceType'];
  sourceId: string;
  lines: JournalLine[];
  isReversal?: boolean;
  reversedEntryId?: string;
}): Promise<JournalEntry> {
  const accounts = await ensureChartOfAccounts(params.tenantId, params.userId);
  const existingEntries = await localDb.journalEntries.where('tenantId').equals(params.tenantId).toArray();
  const entryNumber = `JE-${String(existingEntries.length + 1).padStart(5, '0')}`;
  const totalDebit = roundMoney(params.lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = roundMoney(params.lines.reduce((s, l) => s + l.credit, 0));

  if (!isJournalBalanced({ lines: params.lines })) {
    throw new Error(`Unbalanced journal entry: Debit ${totalDebit} != Credit ${totalCredit}`);
  }

  const now = new Date().toISOString();
  const entry: JournalEntry = {
    id: generateId('je'),
    tenantId: params.tenantId,
    entryNumber,
    date: now,
    description: params.description,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    lines: params.lines,
    totalDebit,
    totalCredit,
    isReversal: params.isReversal,
    reversedEntryId: params.reversedEntryId,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };

  await saveTenantEntity('journalEntries', entry, 'set');

  // Update account balances according to normal balance rules
  for (const line of params.lines) {
    const acct = accounts.find((a) => a.code === line.accountCode);
    if (!acct) continue;
    const isDebitNormal = acct.type === 'asset' || acct.type === 'expense';
    const delta = isDebitNormal ? line.debit - line.credit : line.credit - line.debit;
    acct.balance = roundMoney(acct.balance + delta);
    acct.updatedAt = now;
    acct.updatedBy = params.userId;
    await saveTenantEntity('accounts', acct, 'set');
  }

  return entry;
}

export async function reverseJournalEntry(params: {
  tenantId: string;
  entry: JournalEntry;
  userId: string;
  userName: string;
  reason?: string;
}): Promise<JournalEntry> {
  const existingReversal = await localDb.journalEntries
    .where('tenantId')
    .equals(params.tenantId)
    .filter((je) => je.reversedEntryId === params.entry.id)
    .first();
  if (existingReversal) {
    throw new Error(`Entry ${params.entry.entryNumber} has already been reversed (${existingReversal.entryNumber}).`);
  }

  const reversedLines: JournalLine[] = params.entry.lines.map((l) => ({
    accountCode: l.accountCode,
    accountName: l.accountName,
    debit: l.credit,
    credit: l.debit,
  }));

  const rev = await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Reversal of ${params.entry.entryNumber}: ${params.reason || params.entry.description}`,
    sourceType: 'reversal',
    sourceId: params.entry.id,
    lines: reversedLines,
    isReversal: true,
    reversedEntryId: params.entry.id,
  });

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Reversed journal ${params.entry.entryNumber} -> ${rev.entryNumber}`.slice(0, 100),
    entityType: 'journalEntry',
    entityId: rev.id,
  });

  return rev;
}

export async function processSaleTransaction(params: {
  tenant: Tenant;
  branchId: string;
  registerId: string;
  shiftId?: string;
  cashierId: string;
  cashierName: string;
  customerId?: string;
  items: SaleItem[];
  orderDiscount: number;
  paymentMethod: PaymentMethodType;
  amountPaid: number;
  payments: { method: PaymentMethodType; amount: number; reference?: string }[];
  documentType?: Sale['documentType'];
  currency?: string;
  exchangeRate?: number;
  idempotencyKey?: string;
  redeemPoints?: number;
  notes?: string;
}): Promise<Sale> {
  const { tenant } = params;
  const now = new Date().toISOString();
  const idempotencyKey = params.idempotencyKey || generateId('idem');

  // Idempotency guard: prevent duplicate sale on retry
  const duplicate = await localDb.sales
    .where('idempotencyKey')
    .equals(idempotencyKey)
    .and((s) => s.tenantId === tenant.id)
    .first();
  if (duplicate) return duplicate;

  if (params.items.length === 0) {
    throw new Error('Cannot complete a sale with an empty cart.');
  }

  const docType = params.documentType || 'receipt';
  const isFinalSale = docType === 'receipt' || docType === 'invoice';

  // Validate stock levels for final sales unless allowNegativeStock is enabled
  const productsMap = new Map<string, Product>();
  for (const item of params.items) {
    const prod = await localDb.products.get(item.productId);
    if (!prod || prod.tenantId !== tenant.id) {
      throw new Error(`Product "${item.productName}" not found in active workspace.`);
    }
    const availableAtBranch = prod.branchStock?.[params.branchId] ?? prod.currentStock;
    if (isFinalSale && !tenant.allowNegativeStock && availableAtBranch < item.quantity) {
      throw new Error(`Insufficient stock for "${prod.name}" at this branch. Available: ${availableAtBranch}, Requested: ${item.quantity}.`);
    }
    productsMap.set(prod.id, prod);
  }

  const summary = calculateSaleSummary(params.items, params.orderDiscount);
  const existingSales = await localDb.sales.where('tenantId').equals(tenant.id).toArray();
  const prefix = docType === 'quotation' ? 'QTN' : docType === 'proforma' ? 'PRF' : tenant.invoicePrefix || 'INV';
  const invoiceNumber = generateNextInvoiceNumber(
    prefix,
    existingSales.map((s) => s.invoiceNumber)
  );

  let customer: Customer | undefined;
  if (params.customerId) {
    customer = await localDb.customers.get(params.customerId);
  }

  const amountPaid = docType === 'quotation' || docType === 'proforma' ? 0 : roundMoney(params.amountPaid);
  const balanceDue = roundMoney(Math.max(0, summary.total - amountPaid));
  const pointsRedeemed = Math.max(0, params.redeemPoints || 0);
  const pointsEarned = isFinalSale && customer ? Math.floor(summary.total / 100) : 0;

  const sale: Sale = {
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
    amountPaid,
    balanceDue,
    paymentMethod: params.paymentMethod,
    payments: params.payments,
    loyaltyPointsEarned: pointsEarned,
    loyaltyPointsRedeemed: pointsRedeemed,
    notes: params.notes,
    status: isFinalSale ? 'completed' : 'draft',
    createdAt: now,
    updatedAt: now,
    createdBy: params.cashierId,
    version: 1,
  };

  await saveTenantEntity('sales', sale, 'set');

  if (!isFinalSale) {
    await appendAuditLog({
      tenantId: tenant.id,
      userId: params.cashierId,
      userName: params.cashierName,
      action: `Created ${docType} ${invoiceNumber}`,
      entityType: 'sale',
      entityId: sale.id,
    });
    return sale;
  }

  // 1. Deduct stock & record StockMovements
  for (const item of params.items) {
    const prod = productsMap.get(item.productId)!;
    const prevStock = prod.currentStock;
    const newStock = roundMoney(prevStock - item.quantity);
    const branchStock = { ...(prod.branchStock || {}) };
    const previousBranchStock = branchStock[params.branchId] ?? prevStock;
    branchStock[params.branchId] = roundMoney(previousBranchStock - item.quantity);

    const updatedProd: Product = {
      ...prod,
      currentStock: newStock,
      branchStock,
      updatedAt: now,
      updatedBy: params.cashierId,
      version: (prod.version ?? 1) + 1,
    };
    await saveTenantEntity('products', updatedProd, 'set');

    const movement: StockMovement = {
      id: generateId('smv'),
      tenantId: tenant.id,
      productId: prod.id,
      productName: prod.name,
      branchId: params.branchId,
      type: 'sale_out',
      quantity: -item.quantity,
      previousStock: previousBranchStock,
      newStock: branchStock[params.branchId],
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
        message: `${prod.name} (SKU ${prod.sku}) is at ${newStock} ${prod.unit} (reorder level ${prod.reorderLevel}).`,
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

  // 2. Update Customer totals, receivables, and loyalty points
  if (customer) {
    const newPoints = Math.max(0, customer.loyaltyPoints - pointsRedeemed + pointsEarned);
    const updatedCustomer: Customer = {
      ...customer,
      totalPurchases: roundMoney(customer.totalPurchases + summary.total),
      purchaseCount: customer.purchaseCount + 1,
      outstandingBalance: roundMoney(customer.outstandingBalance + balanceDue),
      loyaltyPoints: newPoints,
      lastPurchaseDate: now,
      updatedAt: now,
      updatedBy: params.cashierId,
    };
    await saveTenantEntity('customers', updatedCustomer, 'set');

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
      const rtx: LoyaltyTransaction = {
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
      };
      await saveTenantEntity('loyaltyTransactions', rtx, 'set');
    }
  }

  // 3. Double-Entry Accounting Journal Entry
  const netSales = roundMoney(summary.total - summary.taxTotal);
  const journalLines: JournalLine[] = [];

  const cashPaid = params.payments
    .filter((p) => p.method === 'cash')
    .reduce((s, p) => s + p.amount, 0);
  const bankPaid = roundMoney(Math.max(0, amountPaid - cashPaid));

  if (cashPaid > 0) {
    journalLines.push({ accountCode: '1000', accountName: 'Cash on Hand', debit: roundMoney(cashPaid), credit: 0 });
  }
  if (bankPaid > 0) {
    journalLines.push({ accountCode: '1010', accountName: 'Bank Accounts', debit: roundMoney(bankPaid), credit: 0 });
  }
  if (balanceDue > 0) {
    journalLines.push({ accountCode: '1100', accountName: 'Accounts Receivable', debit: balanceDue, credit: 0 });
  }

  if (netSales > 0) {
    journalLines.push({ accountCode: '4000', accountName: 'Sales Revenue', debit: 0, credit: netSales });
  }
  if (summary.taxTotal > 0) {
    journalLines.push({ accountCode: '2100', accountName: 'Tax Liabilities', debit: 0, credit: summary.taxTotal });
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

  // 4. Update Open Cash Shift
  if (params.shiftId) {
    const shift = await localDb.cashShifts.get(params.shiftId);
    if (shift && shift.status === 'open') {
      const updatedShift: CashShift = {
        ...shift,
        cashSalesTotal: roundMoney(shift.cashSalesTotal + cashPaid),
        otherSalesTotal: roundMoney(shift.otherSalesTotal + bankPaid),
        expectedClosingBalance: roundMoney(shift.openingBalance + shift.cashSalesTotal + cashPaid - shift.cashExpensesTotal),
        updatedAt: now,
        updatedBy: params.cashierId,
      };
      await saveTenantEntity('cashShifts', updatedShift, 'set');
    }
  }

  // 5. Audit Log
  await appendAuditLog({
    tenantId: tenant.id,
    userId: params.cashierId,
    userName: params.cashierName,
    action: `Completed sale ${invoiceNumber} (${tenant.baseCurrency} ${summary.total.toFixed(2)})`,
    entityType: 'sale',
    entityId: sale.id,
  });

  return sale;
}

export async function processRefundSale(params: {
  tenant: Tenant;
  sale: Sale;
  userId: string;
  userName: string;
  reason?: string;
}): Promise<Sale> {
  const { tenant, sale } = params;
  if (sale.status === 'refunded') {
    throw new Error('This sale has already been fully refunded.');
  }
  const now = new Date().toISOString();

  // Reverse stock
  for (const item of sale.items) {
    const prod = await localDb.products.get(item.productId);
    if (prod) {
      const prevStock = prod.currentStock;
      const newStock = roundMoney(prevStock + item.quantity);
      const updatedProd: Product = {
        ...prod,
        currentStock: newStock,
        updatedAt: now,
        updatedBy: params.userId,
      };
      await saveTenantEntity('products', updatedProd, 'set');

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
          note: `Refund ${sale.invoiceNumber}: ${params.reason || 'Customer return'}`,
          createdAt: now,
          updatedAt: now,
          createdBy: params.userId,
        },
        'set'
      );
    }
  }

  // Reverse customer balance & loyalty points
  if (sale.customerId) {
    const customer = await localDb.customers.get(sale.customerId);
    if (customer) {
      const pointsToReverse = sale.loyaltyPointsEarned ?? 0;
      await saveTenantEntity(
        'customers',
        {
          ...customer,
          totalPurchases: roundMoney(Math.max(0, customer.totalPurchases - sale.total)),
          outstandingBalance: roundMoney(Math.max(0, customer.outstandingBalance - sale.balanceDue)),
          loyaltyPoints: Math.max(0, customer.loyaltyPoints - pointsToReverse),
          updatedAt: now,
          updatedBy: params.userId,
        },
        'set'
      );
      if (pointsToReverse > 0) {
        await saveTenantEntity(
          'loyaltyTransactions',
          {
            id: generateId('loy'),
            tenantId: tenant.id,
            customerId: customer.id,
            customerName: customer.fullName,
            saleId: sale.id,
            type: 'reverse',
            points: -pointsToReverse,
            description: `Reversed from refund ${sale.invoiceNumber}`,
            createdAt: now,
            updatedAt: now,
            createdBy: params.userId,
          },
          'set'
        );
      }
    }
  }

  // Reversal Double-Entry Journal Entry
  const netSales = roundMoney(sale.total - sale.taxTotal);
  const lines: JournalLine[] = [];
  if (netSales > 0) lines.push({ accountCode: '4000', accountName: 'Sales Revenue', debit: netSales, credit: 0 });
  if (sale.taxTotal > 0) lines.push({ accountCode: '2100', accountName: 'Tax Liabilities', debit: sale.taxTotal, credit: 0 });
  if (sale.amountPaid > 0) lines.push({ accountCode: '1000', accountName: 'Cash on Hand', debit: 0, credit: sale.amountPaid });
  if (sale.balanceDue > 0) lines.push({ accountCode: '1100', accountName: 'Accounts Receivable', debit: 0, credit: sale.balanceDue });
  if (sale.cogsTotal > 0) {
    lines.push({ accountCode: '1200', accountName: 'Inventory Asset', debit: sale.cogsTotal, credit: 0 });
    lines.push({ accountCode: '5000', accountName: 'Cost of Goods Sold', debit: 0, credit: sale.cogsTotal });
  }
  if (lines.length >= 2) {
    await postJournalEntry({
      tenantId: tenant.id,
      userId: params.userId,
      description: `Reversal / Refund for ${sale.invoiceNumber}`,
      sourceType: 'refund',
      sourceId: sale.id,
      lines,
      isReversal: true,
    });
  }

  const updatedSale: Sale = {
    ...sale,
    status: 'refunded',
    refundedAmount: sale.total,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('sales', updatedSale, 'set');

  await appendAuditLog({
    tenantId: tenant.id,
    userId: params.userId,
    userName: params.userName,
    action: `Refunded sale ${sale.invoiceNumber} (${params.reason || 'Return'})`,
    entityType: 'sale',
    entityId: sale.id,
  });

  return updatedSale;
}

export async function receivePurchaseOrder(params: {
  tenantId: string;
  po: PurchaseOrder;
  userId: string;
  userName: string;
}): Promise<PurchaseOrder> {
  if (params.po.status === 'received') {
    throw new Error('Purchase order already received.');
  }
  const now = new Date().toISOString();

  for (const item of params.po.items) {
    const prod = await localDb.products.get(item.productId);
    if (prod) {
      const prevStock = prod.currentStock;
      const newStock = roundMoney(prevStock + item.quantity);
      const branchStock = { ...(prod.branchStock || {}) };
      branchStock[params.po.branchId] = roundMoney((branchStock[params.po.branchId] ?? prevStock) + item.quantity);

      await saveTenantEntity(
        'products',
        {
          ...prod,
          currentStock: newStock,
          costPrice: item.unitCost,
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
          tenantId: params.tenantId,
          productId: prod.id,
          productName: prod.name,
          branchId: params.po.branchId,
          type: 'purchase_in',
          quantity: item.quantity,
          previousStock: prevStock,
          newStock,
          unitCost: item.unitCost,
          referenceType: 'purchase_order',
          referenceId: params.po.id,
          note: `GRN for ${params.po.poNumber}`,
          createdAt: now,
          updatedAt: now,
          createdBy: params.userId,
        },
        'set'
      );
    }
  }

  const supplier = await localDb.suppliers.get(params.po.supplierId);
  const unpaid = roundMoney(Math.max(0, params.po.total - params.po.amountPaid));
  if (supplier) {
    await saveTenantEntity(
      'suppliers',
      {
        ...supplier,
        totalSupplied: roundMoney(supplier.totalSupplied + params.po.total),
        outstandingBalance: roundMoney(supplier.outstandingBalance + unpaid),
        updatedAt: now,
        updatedBy: params.userId,
      },
      'set'
    );
  }

  // Post Inventory Asset vs Accounts Payable
  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Goods Received ${params.po.poNumber} (${params.po.supplierName})`,
    sourceType: 'purchase',
    sourceId: params.po.id,
    lines: [
      { accountCode: '1200', accountName: 'Inventory Asset', debit: params.po.total, credit: 0 },
      { accountCode: '2000', accountName: 'Accounts Payable', debit: 0, credit: params.po.total },
    ],
  });

  const updatedPo: PurchaseOrder = {
    ...params.po,
    status: 'received',
    receivedAt: now,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('purchaseOrders', updatedPo, 'set');

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Received PO ${params.po.poNumber}`,
    entityType: 'purchaseOrder',
    entityId: params.po.id,
  });

  return updatedPo;
}

export async function returnPurchaseOrder(params: {
  tenantId: string;
  po: PurchaseOrder;
  userId: string;
  userName: string;
  reason?: string;
}): Promise<PurchaseOrder> {
  if (params.po.status !== 'received') {
    throw new Error('Only received purchase orders can be returned to supplier.');
  }
  const now = new Date().toISOString();

  for (const item of params.po.items) {
    const prod = await localDb.products.get(item.productId);
    if (prod) {
      const prevStock = prod.currentStock;
      const newStock = roundMoney(Math.max(0, prevStock - item.quantity));
      const branchStock = { ...(prod.branchStock || {}) };
      branchStock[params.po.branchId] = roundMoney(
        Math.max(0, (branchStock[params.po.branchId] ?? prevStock) - item.quantity)
      );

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
          tenantId: params.tenantId,
          productId: prod.id,
          productName: prod.name,
          branchId: params.po.branchId,
          type: 'adjustment_out',
          quantity: -item.quantity,
          previousStock: prevStock,
          newStock,
          unitCost: item.unitCost,
          referenceType: 'purchase_order',
          referenceId: params.po.id,
          note: `Purchase return ${params.po.poNumber}: ${params.reason || 'Returned to supplier'}`,
          createdAt: now,
          updatedAt: now,
          createdBy: params.userId,
        },
        'set'
      );
    }
  }

  const supplier = await localDb.suppliers.get(params.po.supplierId);
  const unpaidCredit = roundMoney(Math.max(0, params.po.total - params.po.amountPaid));
  if (supplier) {
    await saveTenantEntity(
      'suppliers',
      {
        ...supplier,
        totalSupplied: roundMoney(Math.max(0, supplier.totalSupplied - params.po.total)),
        outstandingBalance: roundMoney(Math.max(0, supplier.outstandingBalance - unpaidCredit)),
        updatedAt: now,
        updatedBy: params.userId,
      },
      'set'
    );
  }

  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Purchase Return ${params.po.poNumber} (${params.po.supplierName})`,
    sourceType: 'purchase',
    sourceId: params.po.id,
    lines: [
      { accountCode: '2000', accountName: 'Accounts Payable', debit: params.po.total, credit: 0 },
      { accountCode: '1200', accountName: 'Inventory Asset', debit: 0, credit: params.po.total },
    ],
    isReversal: true,
  });

  const returnedPo: PurchaseOrder = {
    ...params.po,
    status: 'returned',
    returnedAt: now,
    returnReason: params.reason || 'Returned to supplier',
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('purchaseOrders', returnedPo, 'set');

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Returned PO ${params.po.poNumber} to supplier`,
    entityType: 'purchaseOrder',
    entityId: params.po.id,
  });

  return returnedPo;
}

export async function recordCustomerDebtPayment(params: {
  tenantId: string;
  customer: Customer;
  amount: number;
  method: PaymentMethodType;
  reference?: string;
  note?: string;
  userId: string;
  userName: string;
}): Promise<CustomerPayment> {
  const now = new Date().toISOString();
  const amt = roundMoney(Math.max(0, params.amount));
  if (amt <= 0) throw new Error('Payment amount must be greater than zero.');

  const payment: CustomerPayment = {
    id: generateId('cpay'),
    tenantId: params.tenantId,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    amount: amt,
    method: params.method,
    reference: params.reference,
    note: params.note,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('customerPayments', payment, 'set');

  await saveTenantEntity(
    'customers',
    {
      ...params.customer,
      outstandingBalance: roundMoney(Math.max(0, params.customer.outstandingBalance - amt)),
      updatedAt: now,
      updatedBy: params.userId,
    },
    'set'
  );

  // Debt repayment settles Accounts Receivable — NEVER booked as new Revenue
  const acctCode = params.method === 'cash' ? '1000' : '1010';
  const acctName = params.method === 'cash' ? 'Cash on Hand' : 'Bank Accounts';
  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Customer Debt Payment: ${params.customer.fullName}`,
    sourceType: 'customer_payment',
    sourceId: payment.id,
    lines: [
      { accountCode: acctCode, accountName: acctName, debit: amt, credit: 0 },
      { accountCode: '1100', accountName: 'Accounts Receivable', debit: 0, credit: amt },
    ],
  });

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Recorded customer payment ${amt} from ${params.customer.fullName}`,
    entityType: 'customerPayment',
    entityId: payment.id,
  });

  return payment;
}

export async function recordSupplierDebtPayment(params: {
  tenantId: string;
  supplier: Supplier;
  purchaseOrderId?: string;
  amount: number;
  method: PaymentMethodType;
  reference?: string;
  note?: string;
  userId: string;
  userName: string;
}): Promise<SupplierPayment> {
  const now = new Date().toISOString();
  const amt = roundMoney(Math.max(0, params.amount));
  if (amt <= 0) throw new Error('Payment amount must be greater than zero.');

  const payment: SupplierPayment = {
    id: generateId('spay'),
    tenantId: params.tenantId,
    supplierId: params.supplier.id,
    supplierName: params.supplier.company || params.supplier.name,
    purchaseOrderId: params.purchaseOrderId,
    amount: amt,
    method: params.method,
    reference: params.reference,
    note: params.note,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('supplierPayments', payment, 'set');

  if (params.purchaseOrderId) {
    const po = await localDb.purchaseOrders.get(params.purchaseOrderId);
    if (po) {
      await saveTenantEntity(
        'purchaseOrders',
        {
          ...po,
          amountPaid: roundMoney(Math.min(po.total, po.amountPaid + amt)),
          updatedAt: now,
          updatedBy: params.userId,
        },
        'set'
      );
    }
  }

  await saveTenantEntity(
    'suppliers',
    {
      ...params.supplier,
      outstandingBalance: roundMoney(Math.max(0, params.supplier.outstandingBalance - amt)),
      updatedAt: now,
      updatedBy: params.userId,
    },
    'set'
  );

  // Settling Accounts Payable — NEVER booked as duplicate Expense
  const acctCode = params.method === 'cash' ? '1000' : '1010';
  const acctName = params.method === 'cash' ? 'Cash on Hand' : 'Bank Accounts';
  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Supplier Payment: ${params.supplier.company || params.supplier.name}`,
    sourceType: 'supplier_payment',
    sourceId: payment.id,
    lines: [
      { accountCode: '2000', accountName: 'Accounts Payable', debit: amt, credit: 0 },
      { accountCode: acctCode, accountName: acctName, debit: 0, credit: amt },
    ],
  });

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Recorded supplier payment ${amt} to ${params.supplier.name}`,
    entityType: 'supplierPayment',
    entityId: payment.id,
  });

  return payment;
}

export async function recordExpenseEntry(params: {
  tenantId: string;
  branchId: string;
  category: Expense['category'];
  description: string;
  amount: number;
  paymentAccount: 'cash' | 'bank';
  vendor?: string;
  date: string;
  userId: string;
  userName: string;
}): Promise<Expense> {
  const now = new Date().toISOString();
  const amt = roundMoney(Math.max(0, params.amount));
  if (amt <= 0) throw new Error('Expense amount must be greater than zero.');

  const exp: Expense = {
    id: generateId('exp'),
    tenantId: params.tenantId,
    branchId: params.branchId,
    category: params.category,
    description: params.description,
    amount: amt,
    paymentAccount: params.paymentAccount,
    vendor: params.vendor,
    date: params.date,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('expenses', exp, 'set');

  const creditCode = params.paymentAccount === 'cash' ? '1000' : '1010';
  const creditName = params.paymentAccount === 'cash' ? 'Cash on Hand' : 'Bank Accounts';
  await postJournalEntry({
    tenantId: params.tenantId,
    userId: params.userId,
    description: `Expense (${params.category}): ${params.description}`,
    sourceType: 'expense',
    sourceId: exp.id,
    lines: [
      { accountCode: '6000', accountName: 'Operating Expenses', debit: amt, credit: 0 },
      { accountCode: creditCode, accountName: creditName, debit: 0, credit: amt },
    ],
  });

  await appendAuditLog({
    tenantId: params.tenantId,
    userId: params.userId,
    userName: params.userName,
    action: `Recorded expense ${params.category} (${amt})`,
    entityType: 'expense',
    entityId: exp.id,
  });

  return exp;
}

export async function adjustProductStock(params: {
  tenantId: string;
  product: Product;
  branchId: string;
  delta: number;
  type: StockMovement['type'];
  note: string;
  allowNegative: boolean;
  userId: string;
  userName: string;
}): Promise<Product> {
  const now = new Date().toISOString();
  const prevStock = params.product.currentStock;
  const newStock = roundMoney(prevStock + params.delta);
  if (!params.allowNegative && newStock < 0) {
    throw new Error('Adjustment would result in negative stock, which is disabled.');
  }
  const branchStock = { ...(params.product.branchStock || {}) };
  branchStock[params.branchId] = roundMoney((branchStock[params.branchId] ?? prevStock) + params.delta);

  const updated: Product = {
    ...params.product,
    currentStock: newStock,
    branchStock,
    updatedAt: now,
    updatedBy: params.userId,
  };
  await saveTenantEntity('products', updated, 'set');

  await saveTenantEntity(
    'stockMovements',
    {
      id: generateId('smv'),
      tenantId: params.tenantId,
      productId: params.product.id,
      productName: params.product.name,
      branchId: params.branchId,
      type: params.type,
      quantity: params.delta,
      previousStock: prevStock,
      newStock,
      unitCost: params.product.costPrice,
      referenceType: 'adjustment',
      referenceId: generateId('adj'),
      note: params.note,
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
    action: `Stock adjustment on ${params.product.name}: ${params.delta > 0 ? '+' : ''}${params.delta}`,
    entityType: 'product',
    entityId: params.product.id,
  });

  return updated;
}

export async function executeBranchStockTransfer(params: {
  tenantId: string;
  product: Product;
  fromBranchId: string;
  toBranchId: string;
  quantity: number;
  note?: string;
  userId: string;
  userName: string;
}): Promise<StockTransfer> {
  if (params.fromBranchId === params.toBranchId) {
    throw new Error('Source and destination branches must differ.');
  }
  if (params.quantity <= 0) {
    throw new Error('Transfer quantity must be positive.');
  }
  const now = new Date().toISOString();
  const branchStock = { ...(params.product.branchStock || {}) };
  const fromQty = branchStock[params.fromBranchId] ?? params.product.currentStock;
  if (fromQty < params.quantity) {
    throw new Error(`Insufficient stock in source branch (${fromQty} available).`);
  }
  branchStock[params.fromBranchId] = roundMoney(fromQty - params.quantity);
  branchStock[params.toBranchId] = roundMoney((branchStock[params.toBranchId] ?? 0) + params.quantity);

  await saveTenantEntity(
    'products',
    {
      ...params.product,
      branchStock,
      updatedAt: now,
      updatedBy: params.userId,
    },
    'set'
  );

  const transfer: StockTransfer = {
    id: generateId('trf'),
    tenantId: params.tenantId,
    productId: params.product.id,
    productName: params.product.name,
    fromBranchId: params.fromBranchId,
    toBranchId: params.toBranchId,
    quantity: params.quantity,
    status: 'completed',
    authorizedBy: params.userName,
    note: params.note,
    createdAt: now,
    updatedAt: now,
    createdBy: params.userId,
  };
  await saveTenantEntity('stockTransfers', transfer, 'set');

  await saveTenantEntity(
    'stockMovements',
    {
      id: generateId('smv'),
      tenantId: params.tenantId,
      productId: params.product.id,
      productName: params.product.name,
      branchId: params.fromBranchId,
      type: 'transfer_out',
      quantity: -params.quantity,
      previousStock: fromQty,
      newStock: branchStock[params.fromBranchId],
      unitCost: params.product.costPrice,
      referenceType: 'transfer',
      referenceId: transfer.id,
      note: `Transfer to branch ${params.toBranchId}`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.userId,
    },
    'set'
  );

  await saveTenantEntity(
    'stockMovements',
    {
      id: generateId('smv'),
      tenantId: params.tenantId,
      productId: params.product.id,
      productName: params.product.name,
      branchId: params.toBranchId,
      type: 'transfer_in',
      quantity: params.quantity,
      previousStock: roundMoney((branchStock[params.toBranchId] ?? 0) - params.quantity),
      newStock: branchStock[params.toBranchId],
      unitCost: params.product.costPrice,
      referenceType: 'transfer',
      referenceId: transfer.id,
      note: `Transfer from branch ${params.fromBranchId}`,
      createdAt: now,
      updatedAt: now,
      createdBy: params.userId,
    },
    'set'
  );

  return transfer;
}

export async function confirmOnlineOrderPayment(params: {
  tenant: Tenant;
  order: OnlineOrder;
  userId: string;
  userName: string;
}): Promise<OnlineOrder> {
  if (params.order.paymentStatus === 'verified_paid') return params.order;

  const sale = await processSaleTransaction({
    tenant: params.tenant,
    branchId: params.order.branchId,
    registerId: 'ONLINE-STORE',
    cashierId: params.userId,
    cashierName: params.userName,
    items: params.order.items,
    orderDiscount: params.order.discountTotal,
    paymentMethod: params.order.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash',
    amountPaid: params.order.total,
    payments: [
      {
        method: params.order.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash',
        amount: params.order.total,
        reference: params.order.paymentReference || params.order.orderNumber,
      },
    ],
    documentType: 'invoice',
    idempotencyKey: `online_${params.order.id}`,
    notes: `Online order ${params.order.orderNumber} (${params.order.customerName})`,
  });

  const updated: OnlineOrder = {
    ...params.order,
    paymentStatus: 'verified_paid',
    deliveryStatus: params.order.deliveryStatus === 'pending' ? 'packed' : params.order.deliveryStatus,
    linkedSaleId: sale.id,
    updatedAt: new Date().toISOString(),
    updatedBy: params.userId,
  };
  await saveTenantEntity('onlineOrders', updated, 'set');
  return updated;
}

export async function initializeDefaultBranch(tenantId: string, userId: string, city = 'Lagos', country = 'Nigeria'): Promise<Branch> {
  const now = new Date().toISOString();
  const branch: Branch = {
    id: generateId('br'),
    tenantId,
    name: 'Headquarters Branch',
    code: 'HQ-01',
    address: 'Main Commercial Avenue',
    city,
    country,
    phone: '+234 800 000 0000',
    managerName: 'Branch Lead',
    isDefault: true,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    createdBy: userId,
  };
  await saveTenantEntity('branches', branch, 'set');
  await ensureChartOfAccounts(tenantId, userId);
  return branch;
}
