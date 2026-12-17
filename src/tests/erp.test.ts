import 'fake-indexeddb/auto';
import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ALL_APP_MODULES,
  ALL_PAYMENT_PERMISSIONS,
  APP_MODULE_DIRECTORY,
  DEMO_TENANT_ID,
  PACKAGE_TIERS,
} from '../constants/erp';
import { clearTenantLocalData, localDb } from '../offline/db';
import { createTenantBackup, validateBackupFile } from '../services/backupService';
import {
  APP_GUIDE_SECTIONS,
  buildComprehensiveAppGuidePdf,
  buildDetailedReceiptText,
  resolveSaleReceiptDetails,
} from '../services/documentService';
import {
  ensureChartOfAccounts,
  processRefundSale,
  processSaleTransaction,
  receivePurchaseOrder,
  recordCustomerDebtPayment,
  returnPurchaseOrder,
  saveTenantEntity,
} from '../services/erpService';
import {
  adjustOrReverseStoreCredit,
  getOrCreateCustomerAccountBundle,
  issueStoreCredit,
  processAdvancedPosCheckout,
  processAdvancedRefund,
  recordAdvanceDeposit,
  recordMultiInvoiceDebtCollection,
  refundAdvanceDeposit,
  resolveReconciliationDiscrepancy,
  runPaymentReconciliation,
  transferAdvanceBetweenOrders,
  verifyPaymentReference,
} from '../services/paymentService';
import { enqueueSyncOperation } from '../synchronization/syncEngine';
import {
  CashShift,
  Customer,
  Product,
  PurchaseOrder,
  Sale,
  SaleItem,
  Supplier,
  Tenant,
} from '../types/erp';
import {
  calculateCommission,
  calculateLineTotals,
  calculateProfitability,
  calculateSaleSummary,
  canAccessModule,
  generateNextInvoiceNumber,
  getExchangeRate,
  hasRolePermission,
  isJournalBalanced,
  roundMoney,
} from '../utils/calculations';

describe('SALESFLOW 360 — Core Financial & Tax Calculations', () => {
  it('computes tax-exclusive line totals accurately', () => {
    const res = calculateLineTotals({
      quantity: 3,
      unitPrice: 1000,
      discount: 200,
      taxRate: 7.5,
      taxInclusive: false,
    });
    expect(res.netSubtotal).toBe(2800);
    expect(res.taxAmount).toBe(210);
    expect(res.lineTotal).toBe(3010);
  });

  it('computes tax-inclusive line totals accurately', () => {
    const res = calculateLineTotals({
      quantity: 2,
      unitPrice: 1075,
      discount: 0,
      taxRate: 7.5,
      taxInclusive: true,
    });
    expect(res.netSubtotal).toBe(2000);
    expect(res.taxAmount).toBe(150);
    expect(res.lineTotal).toBe(2150);
  });

  it('computes sale summary and COGS across multiple items', () => {
    const items: SaleItem[] = [
      {
        productId: 'p1',
        productName: 'Laptop',
        sku: 'SKU-1',
        quantity: 2,
        unitPrice: 500,
        costPrice: 350,
        discount: 50,
        taxRate: 10,
        taxAmount: 95,
        lineTotal: 1045,
      },
      {
        productId: 'p2',
        productName: 'Mouse',
        sku: 'SKU-2',
        quantity: 1,
        unitPrice: 50,
        costPrice: 20,
        discount: 0,
        taxRate: 10,
        taxAmount: 5,
        lineTotal: 55,
      },
    ];
    const summary = calculateSaleSummary(items, 25);
    expect(summary.subtotal).toBe(1050);
    expect(summary.discountTotal).toBe(75);
    expect(summary.taxTotal).toBe(100);
    expect(summary.total).toBe(1075);
    expect(summary.cogsTotal).toBe(720);
  });

  it('excludes cancelled/refunded revenue from profitability and accounts for expenses', () => {
    const baseSale: Sale = {
      id: 's1',
      tenantId: 't1',
      branchId: 'b1',
      registerId: 'r1',
      invoiceNumber: 'INV-202612-0001',
      documentType: 'receipt',
      idempotencyKey: 'k1',
      cashierId: 'u1',
      cashierName: 'Alice',
      currency: 'USD',
      exchangeRate: 1,
      items: [],
      subtotal: 1000,
      discountTotal: 0,
      taxTotal: 100,
      total: 1100,
      cogsTotal: 600,
      amountPaid: 1100,
      balanceDue: 0,
      paymentMethod: 'cash',
      payments: [{ method: 'cash', amount: 1100 }],
      status: 'completed',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      createdBy: 'u1',
    };

    const refundedSale: Sale = { ...baseSale, id: 's2', status: 'refunded' };
    const pnl = calculateProfitability({
      completedSales: [baseSale, refundedSale],
      operatingExpensesTotal: 150,
    });

    expect(pnl.netSalesRevenue).toBe(1000);
    expect(pnl.cogs).toBe(600);
    expect(pnl.grossProfit).toBe(400);
    expect(pnl.netProfit).toBe(250);
    expect(pnl.grossMarginPct).toBe(40);
  });

  it('generates sequential monthly invoice numbers and commissions', () => {
    const date = new Date('2026-12-15T10:00:00Z');
    const next = generateNextInvoiceNumber('INV', ['INV-202612-0001', 'INV-202612-0007', 'INV-202611-0099'], date);
    expect(next).toBe('INV-202612-0008');
    expect(calculateCommission(250000, 2.5)).toBe(6250);
    expect(getExchangeRate('USD', 'USD')).toBe(1);
    expect(getExchangeRate('USD', 'EUR')).toBe(0.92);
  });
});

describe('SALESFLOW 360 — Double-Entry Accounting & RBAC', () => {
  it('validates balanced vs unbalanced journal entries', () => {
    expect(
      isJournalBalanced({
        lines: [
          { accountCode: '1000', accountName: 'Cash on Hand', debit: 500, credit: 0 },
          { accountCode: '4000', accountName: 'Sales Revenue', debit: 0, credit: 500 },
        ],
      })
    ).toBe(true);

    expect(
      isJournalBalanced({
        lines: [
          { accountCode: '1000', accountName: 'Cash on Hand', debit: 500, credit: 0 },
          { accountCode: '4000', accountName: 'Sales Revenue', debit: 0, credit: 450 },
        ],
      })
    ).toBe(false);
  });

  it('enforces 15-role RBAC permission boundaries', () => {
    expect(hasRolePermission('business_owner', 'system_settings')).toBe(true);
    expect(hasRolePermission('cashier', 'create')).toBe(true);
    expect(hasRolePermission('cashier', 'refund')).toBe(false);
    expect(hasRolePermission('cashier', 'finance_access')).toBe(false);
    expect(hasRolePermission('accountant', 'finance_access')).toBe(true);
    expect(hasRolePermission('read_only', 'edit')).toBe(false);
  });
});

describe('SALESFLOW 360 — Offline Transactional ERP & Sync Integration', () => {
  const tenantId = 'tenant_int_01';
  const now = '2026-12-15T10:00:00.000Z';
  const tenant: Tenant = {
    id: tenantId,
    name: 'Apex Commerce Ltd',
    category: 'Retail',
    ownerId: 'u_owner',
    status: 'active',
    packageTier: 'enterprise',
    baseCurrency: 'USD',
    allowNegativeStock: false,
    invoicePrefix: 'INV',
    createdAt: now,
    updatedAt: now,
  };

  beforeEach(async () => {
    await clearTenantLocalData(tenantId);
    await localDb.syncQueue.clear();
    await ensureChartOfAccounts(tenantId, 'u_owner');
  });

  it('executes POS sale, deducts stock, posts balanced double-entry ledger, and blocks duplicate idempotency retry', async () => {
    const product: Product = {
      id: 'prod_1',
      tenantId,
      name: 'Wireless Barcode Scanner',
      sku: 'WBS-01',
      barcode: '123456789012',
      category: 'Hardware',
      unit: 'pcs',
      costPrice: 40,
      retailPrice: 100,
      wholesalePrice: 80,
      taxRate: 10,
      reorderLevel: 5,
      maxStock: 100,
      currentStock: 10,
      branchStock: { br_1: 10 },
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
    };
    const customer: Customer = {
      id: 'cust_1',
      tenantId,
      fullName: 'Adaeze Obi',
      phone: '+2348000000001',
      category: 'VIP',
      creditLimit: 5000,
      outstandingBalance: 0,
      loyaltyPoints: 0,
      totalPurchases: 0,
      purchaseCount: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
    };
    await saveTenantEntity('products', product, 'set');
    await saveTenantEntity('customers', customer, 'set');

    const lineCalc = calculateLineTotals({ quantity: 2, unitPrice: 100, discount: 0, taxRate: 10 });
    const saleInput = {
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_cashier',
      cashierName: 'Chidi',
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          sku: product.sku,
          quantity: 2,
          unitPrice: 100,
          costPrice: 40,
          discount: 0,
          taxRate: 10,
          taxAmount: lineCalc.taxAmount,
          lineTotal: lineCalc.lineTotal,
        },
      ],
      orderDiscount: 0,
      paymentMethod: 'cash' as const,
      amountPaid: 220,
      payments: [{ method: 'cash' as const, amount: 220 }],
      currency: 'EUR',
      exchangeRate: 0.92,
      idempotencyKey: 'idem_pos_001',
    };

    const sale = await processSaleTransaction(saleInput);
    const retrySale = await processSaleTransaction(saleInput);

    expect(retrySale.id).toBe(sale.id);
    expect(sale.currency).toBe('EUR');
    expect(sale.exchangeRate).toBe(0.92);
    expect(sale.total).toBe(220);

    const updatedProd = await localDb.products.get(product.id);
    expect(updatedProd?.currentStock).toBe(8);

    const updatedCust = await localDb.customers.get(customer.id);
    expect(updatedCust?.totalPurchases).toBe(220);
    expect(updatedCust?.loyaltyPoints).toBe(2);

    const journals = await localDb.journalEntries.where('tenantId').equals(tenantId).toArray();
    expect(journals.length).toBe(1);
    expect(isJournalBalanced(journals[0])).toBe(true);
    expect(journals[0].totalDebit).toBe(300); // 220 cash + 80 COGS

    // Refund reverses stock, points, and posts balanced reversal entry
    const refunded = await processRefundSale({
      tenant,
      sale,
      userId: 'u_manager',
      userName: 'Manager',
      reason: 'Customer return',
    });
    expect(refunded.status).toBe('refunded');
    const restoredProd = await localDb.products.get(product.id);
    expect(restoredProd?.currentStock).toBe(10);
    const journalsAfterRefund = await localDb.journalEntries.where('tenantId').equals(tenantId).toArray();
    expect(journalsAfterRefund.length).toBe(2);
    expect(isJournalBalanced(journalsAfterRefund[1])).toBe(true);
  });

  it('blocks overselling when allowNegativeStock is false', async () => {
    const product: Product = {
      id: 'prod_low',
      tenantId,
      name: 'Limited Item',
      sku: 'LIM-01',
      barcode: '999999',
      category: 'General',
      unit: 'pcs',
      costPrice: 10,
      retailPrice: 20,
      wholesalePrice: 15,
      taxRate: 0,
      reorderLevel: 1,
      maxStock: 10,
      currentStock: 1,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
    };
    await saveTenantEntity('products', product, 'set');

    await expect(
      processSaleTransaction({
        tenant,
        branchId: 'br_1',
        registerId: 'POS-01',
        cashierId: 'u_cashier',
        cashierName: 'Chidi',
        items: [
          {
            productId: product.id,
            productName: product.name,
            sku: product.sku,
            quantity: 3,
            unitPrice: 20,
            costPrice: 10,
            discount: 0,
            taxRate: 0,
            taxAmount: 0,
            lineTotal: 60,
          },
        ],
        orderDiscount: 0,
        paymentMethod: 'cash',
        amountPaid: 60,
        payments: [{ method: 'cash', amount: 60 }],
      })
    ).rejects.toThrow(/Insufficient stock/);
  });

  it('handles GRN receiving, purchase return, and customer debt settlement without duplicating revenue', async () => {
    const prod: Product = {
      id: 'prod_po',
      tenantId,
      name: 'Router',
      sku: 'RTR-1',
      barcode: '555111',
      category: 'Hardware',
      unit: 'pcs',
      costPrice: 50,
      retailPrice: 90,
      wholesalePrice: 75,
      taxRate: 0,
      reorderLevel: 2,
      maxStock: 50,
      currentStock: 4,
      branchStock: { br_1: 4 },
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
    };
    const sup: Supplier = {
      id: 'sup_1',
      tenantId,
      name: 'Global Tech Supply',
      company: 'Global Tech Supply',
      contactPerson: 'Sola',
      phone: '+2348001112222',
      category: 'Hardware',
      paymentTerms: 'Net 30',
      outstandingBalance: 0,
      totalSupplied: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
    };
    const po: PurchaseOrder = {
      id: 'po_1',
      tenantId,
      poNumber: 'PO-2026-0001',
      supplierId: sup.id,
      supplierName: sup.company,
      branchId: 'br_1',
      items: [
        { productId: prod.id, productName: prod.name, sku: prod.sku, quantity: 6, unitCost: 50, total: 300 },
      ],
      subtotal: 300,
      taxTotal: 0,
      total: 300,
      amountPaid: 0,
      status: 'approved',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
    };
    await saveTenantEntity('products', prod, 'set');
    await saveTenantEntity('suppliers', sup, 'set');
    await saveTenantEntity('purchaseOrders', po, 'set');

    const received = await receivePurchaseOrder({ tenantId, po, userId: 'u_owner', userName: 'Owner' });
    expect(received.status).toBe('received');
    expect((await localDb.products.get(prod.id))?.currentStock).toBe(10);
    expect((await localDb.suppliers.get(sup.id))?.outstandingBalance).toBe(300);

    const returned = await returnPurchaseOrder({ tenantId, po: received, userId: 'u_owner', userName: 'Owner' });
    expect(returned.status).toBe('returned');
    expect((await localDb.products.get(prod.id))?.currentStock).toBe(4);
    expect((await localDb.suppliers.get(sup.id))?.outstandingBalance).toBe(0);

    // Customer debt repayment settles AR (1100) only
    const cust: Customer = {
      id: 'cust_debt',
      tenantId,
      fullName: 'Bola',
      phone: '0800',
      category: 'Regular',
      creditLimit: 1000,
      outstandingBalance: 250,
      loyaltyPoints: 0,
      totalPurchases: 250,
      purchaseCount: 1,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
    };
    await saveTenantEntity('customers', cust, 'set');
    await recordCustomerDebtPayment({
      tenantId,
      customer: cust,
      amount: 100,
      method: 'bank_transfer',
      userId: 'u_owner',
      userName: 'Owner',
    });
    expect((await localDb.customers.get(cust.id))?.outstandingBalance).toBe(150);
    const journals = await localDb.journalEntries.where('tenantId').equals(tenantId).toArray();
    const debtJe = journals.find((j) => j.sourceType === 'customer_payment');
    expect(debtJe).toBeDefined();
    expect(debtJe?.lines.some((l) => l.accountCode === '4000')).toBe(false);
    expect(debtJe?.lines.some((l) => l.accountCode === '1100' && l.credit === 100)).toBe(true);
  });

  it('deduplicates pending sync operations, isolates demo tenant, and validates backup payloads', async () => {
    await enqueueSyncOperation({
      tenantId: DEMO_TENANT_ID,
      collectionName: 'products',
      docId: 'demo_p1',
      operation: 'set',
      payload: { id: 'demo_p1' },
    });
    expect(await localDb.syncQueue.where('tenantId').equals(DEMO_TENANT_ID).count()).toBe(0);

    await enqueueSyncOperation({
      tenantId,
      collectionName: 'products',
      docId: 'p1',
      operation: 'set',
      payload: { id: 'p1', name: 'V1' },
    });
    await enqueueSyncOperation({
      tenantId,
      collectionName: 'products',
      docId: 'p1',
      operation: 'set',
      payload: { id: 'p1', name: 'V2' },
    });
    const queuedForP1 = await localDb.syncQueue
      .where('tenantId')
      .equals(tenantId)
      .and((op) => op.docId === 'p1')
      .toArray();
    expect(queuedForP1.length).toBe(1);
    expect(queuedForP1[0].payload.name).toBe('V2');

    const backup = await createTenantBackup(tenantId, tenant.name);
    const validCheck = await validateBackupFile(JSON.stringify(backup), tenantId);
    expect(validCheck.valid).toBe(true);
    expect(validCheck.ownershipMismatch).toBe(false);

    const mismatchCheck = await validateBackupFile(JSON.stringify(backup), 'other_tenant');
    expect(mismatchCheck.valid).toBe(true);
    expect(mismatchCheck.ownershipMismatch).toBe(true);

    const invalidCheck = await validateBackupFile('{"app":"WRONG"}', tenantId);
    expect(invalidCheck.valid).toBe(false);
  });
});

describe('SALESFLOW 360 — Firestore Security Rules Invariants', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf-8');

  it('enforces global default-deny and verified email gates', () => {
    expect(rules).toContain('match /{document=**} {\n      allow read, write: if false;');
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain("request.auth.token.email == 'awopejumichaelo@gmail.com'");
  });

  it('enforces immutable auditLogs, immutable journalEntries, and supportAccessEnabled privacy isolation', () => {
    expect(rules).toMatch(/match \/auditLogs\/\{logId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/journalEntries\/\{entryId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/customerAccountTransactions\/\{txId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/storeCreditTransactions\/\{scTxId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toMatch(/match \/creditApprovals\/\{approvalId\}[\s\S]*allow update, delete: if false;/);
    expect(rules).toContain('data.supportAccessEnabled == true');
  });
});

describe('SALESFLOW 360 — Advanced Payment, Credit, Advance, Store Credit & Reconciliation (TEST 1–TEST 20)', () => {
  const tenantId = 'tenant_adv_pay_01';
  const now = '2026-12-15T12:00:00.000Z';
  const tenant: Tenant = {
    id: tenantId,
    name: 'Apex Advanced Pay Ltd',
    category: 'Electronics',
    ownerId: 'u_owner',
    status: 'active',
    packageTier: 'enterprise',
    baseCurrency: 'NGN',
    allowNegativeStock: false,
    invoicePrefix: 'INV',
    overpaymentPolicy: 'cash_change',
    defaultStoreCreditExpiryDays: 180,
    allowOfflineCashSales: true,
    requireOnlineWalletVerification: false,
    createdAt: now,
    updatedAt: now,
  };

  let prodCounter = 0;
  async function seedProduct(overrides: Partial<Product> = {}): Promise<Product> {
    prodCounter += 1;
    const prod: Product = {
      id: `aprod_${prodCounter}`,
      tenantId,
      name: `Hardware Unit ${prodCounter}`,
      sku: `HW-${prodCounter}`,
      barcode: `8909000${prodCounter}`,
      category: 'Hardware',
      unit: 'pcs',
      costPrice: 6000,
      retailPrice: 10000,
      wholesalePrice: 9000,
      taxRate: 0,
      reorderLevel: 2,
      maxStock: 200,
      currentStock: 50,
      branchStock: { br_1: 50 },
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
      ...overrides,
    };
    await saveTenantEntity('products', prod, 'set');
    return prod;
  }

  let custCounter = 0;
  async function seedCustomer(overrides: Partial<Customer> = {}): Promise<Customer> {
    custCounter += 1;
    const cust: Customer = {
      id: `acust_${custCounter}`,
      tenantId,
      fullName: `Customer ${custCounter}`,
      phone: `+23480010000${custCounter}`,
      category: 'Regular',
      creditLimit: 100000,
      creditEnabled: true,
      paymentTerms: '30d',
      maxOverdueDays: 30,
      outstandingBalance: 0,
      advanceBalance: 0,
      storeCreditBalance: 0,
      loyaltyPoints: 0,
      totalPurchases: 0,
      purchaseCount: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: 'u_owner',
      ...overrides,
    };
    await saveTenantEntity('customers', cust, 'set');
    return cust;
  }

  function makeItem(prod: Product, quantity = 1, unitPrice = prod.retailPrice): SaleItem {
    const calc = calculateLineTotals({
      quantity,
      unitPrice,
      discount: 0,
      taxRate: prod.taxRate,
      taxInclusive: false,
    });
    return {
      productId: prod.id,
      productName: prod.name,
      sku: prod.sku,
      quantity,
      unitPrice,
      costPrice: prod.costPrice,
      discount: 0,
      taxRate: prod.taxRate,
      taxAmount: calc.taxAmount,
      lineTotal: calc.lineTotal,
    };
  }

  beforeEach(async () => {
    await clearTenantLocalData(tenantId);
    await localDb.syncQueue.clear();
    await ensureChartOfAccounts(tenantId, 'u_owner');
  });

  it('TEST 1: executes full Cash checkout with paid status, zero balance due, and balanced 1000 Cash GL', async () => {
    const prod = await seedProduct({ retailPrice: 25000, costPrice: 15000 });
    const res = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_cashier',
      cashierName: 'Chidi',
      cashierRole: 'cashier',
      items: [makeItem(prod, 2)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'cash', amount: 50000 }],
    });

    expect(res.sale.total).toBe(50000);
    expect(res.sale.amountPaid).toBe(50000);
    expect(res.sale.balanceDue).toBe(0);
    expect(res.sale.paymentStatus).toBe('paid');
    expect(res.allocations.length).toBe(1);
    expect(res.allocations[0].confirmationStatus).toBe('cash_collected');

    const cashAcct = await localDb.accounts.get(`${tenantId}_acct_1000`);
    expect(cashAcct?.balance).toBe(50000);
  });

  it('TEST 2: supports split payment across 5 methods in one sale creating 1 sale + 5 linked allocations', async () => {
    const prod = await seedProduct({ retailPrice: 100000, costPrice: 60000 });
    let cust = await seedCustomer({ creditLimit: 200000 });
    await recordAdvanceDeposit({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      amount: 10000,
      method: 'cash',
      userId: 'u_owner',
      userName: 'Owner',
    });
    cust = (await localDb.customers.get(cust.id))!;
    await issueStoreCredit({
      tenantId,
      customer: cust,
      amount: 15000,
      type: 'issue_promo',
      reason: 'VIP Split Promo',
      userId: 'u_owner',
      userName: 'Owner',
    });
    cust = (await localDb.customers.get(cust.id))!;

    const res = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      cashierRole: 'branch_manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'split',
      paymentRows: [
        { method: 'cash', amount: 20000 },
        { method: 'bank_transfer', amount: 30000, reference: 'NIP-SPLIT-01' },
        { method: 'debit_card', amount: 25000, reference: 'POS-SPLIT-01' },
        { method: 'store_credit', amount: 10000 },
        { method: 'advance_payment', amount: 5000 },
        { method: 'customer_credit', amount: 10000 },
      ],
    });

    const allSales = await localDb.sales.where('tenantId').equals(tenantId).toArray();
    expect(allSales.length).toBe(1);
    expect(res.allocations.length).toBe(6);
    expect(res.sale.paymentMethod).toBe('split');
    expect(res.sale.amountPaid).toBe(90000);
    expect(res.sale.balanceDue).toBe(10000);
    expect(res.sale.storeCreditUsed).toBe(10000);
    expect(res.sale.advanceUsed).toBe(5000);

    const updatedCust = await localDb.customers.get(cust.id);
    expect(updatedCust?.outstandingBalance).toBe(10000);
    expect(updatedCust?.storeCreditBalance).toBe(5000);
    expect(updatedCust?.advanceBalance).toBe(5000);

    const refs = await localDb.paymentReferences.where('tenantId').equals(tenantId).toArray();
    expect(refs.length).toBe(2);
    expect(refs.every((r) => r.verificationStatus === 'recorded_unverified')).toBe(true);
  });

  it('TEST 3: creates CustomerDebtRecord and AR balance on partial POS payment', async () => {
    const prod = await seedProduct({ retailPrice: 40000, costPrice: 25000 });
    const cust = await seedCustomer({ creditLimit: 100000 });

    const res = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      cashierRole: 'branch_manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'partial',
      paymentRows: [{ method: 'cash', amount: 15000 }],
      creditTerms: '14d',
    });

    expect(res.sale.paymentStatus).toBe('partial');
    expect(res.sale.balanceDue).toBe(25000);
    expect(res.debtRecord?.originalDebtAmount).toBe(25000);
    expect(res.debtRecord?.remainingDebt).toBe(25000);
    expect(res.debtRecord?.creditTerms).toBe('14d');
    expect((await localDb.customers.get(cust.id))?.outstandingBalance).toBe(25000);
  });

  it('TEST 4: supports pure credit sale (pay later) with zero upfront tender', async () => {
    const prod = await seedProduct({ retailPrice: 60000, costPrice: 35000 });
    const cust = await seedCustomer({ creditLimit: 100000 });

    const res = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      cashierRole: 'branch_manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'pay_later',
      paymentRows: [],
      creditTerms: '30d',
    });

    expect(res.sale.paymentMethod).toBe('customer_credit');
    expect(res.sale.paymentStatus).toBe('unpaid');
    expect(res.sale.amountPaid).toBe(0);
    expect(res.sale.balanceDue).toBe(60000);
    expect(res.debtRecord?.remainingDebt).toBe(60000);

    const arAcct = await localDb.accounts.get(`${tenantId}_acct_1100`);
    expect(arAcct?.balance).toBe(60000);
  });

  it('TEST 5: enforces overpayment policies (cash_change, advance_deposit, store_credit)', async () => {
    const prod = await seedProduct({ retailPrice: 10000, costPrice: 5000 });
    const cust = await seedCustomer();

    const changeSale = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'cash', amount: 15000 }],
      overpaymentPolicy: 'cash_change',
    });
    expect(changeSale.sale.changeGiven).toBe(5000);
    expect(changeSale.sale.overpaymentAmount).toBe(5000);
    expect((await localDb.accounts.get(`${tenantId}_acct_1000`))?.balance).toBe(10000);

    const advSale = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'bank_transfer', amount: 13000, reference: 'TRF-OVP-1' }],
      overpaymentPolicy: 'advance_deposit',
    });
    expect(advSale.sale.overpaymentAmount).toBe(3000);
    expect((await localDb.customers.get(cust.id))?.advanceBalance).toBe(3000);

    const scSale = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'bank_transfer', amount: 12000, reference: 'TRF-OVP-2' }],
      overpaymentPolicy: 'store_credit',
    });
    expect(scSale.sale.overpaymentAmount).toBe(2000);
    expect((await localDb.customers.get(cust.id))?.storeCreditBalance).toBe(2000);
  });

  it('TEST 6: blocks unauthorized cashier credit sales and enforces customer credit limits', async () => {
    const prod = await seedProduct({ retailPrice: 60000 });
    const cust = await seedCustomer({ creditLimit: 40000 });

    await expect(
      processAdvancedPosCheckout({
        tenant,
        branchId: 'br_1',
        registerId: 'POS-01',
        cashierId: 'u_cashier',
        cashierName: 'Cashier',
        cashierRole: 'cashier',
        customerId: cust.id,
        items: [makeItem(prod, 1)],
        orderDiscount: 0,
        paymentType: 'credit_sale',
        paymentRows: [],
      })
    ).rejects.toThrow(/Unauthorized cashier/);

    await expect(
      processAdvancedPosCheckout({
        tenant,
        branchId: 'br_1',
        registerId: 'POS-01',
        cashierId: 'u_sales',
        cashierName: 'Sales Rep',
        cashierRole: 'sales_rep',
        customerId: cust.id,
        items: [makeItem(prod, 1)],
        orderDiscount: 0,
        paymentType: 'credit_sale',
        paymentRows: [],
      })
    ).rejects.toThrow(/exceeds credit limit/);
  });

  it('TEST 7: allows authorized manager credit override and records CreditApproval audit', async () => {
    const prod = await seedProduct({ retailPrice: 75000 });
    const cust = await seedCustomer({ creditLimit: 50000 });

    const res = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_sales',
      cashierName: 'Sales Rep',
      cashierRole: 'sales_rep',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'credit_sale',
      paymentRows: [],
      overrideCreditLimit: true,
      creditOverrideReason: 'Verified corporate PO incoming',
      approverId: 'u_gm',
      approverName: 'GM Adebayo',
      approverRole: 'general_manager',
    });

    expect(res.sale.balanceDue).toBe(75000);
    expect(res.sale.creditApprovedBy).toBe('GM Adebayo');
    const approvals = await localDb.creditApprovals.where('tenantId').equals(tenantId).toArray();
    expect(approvals.length).toBe(1);
    expect(approvals[0].approvalType).toBe('limit_override');
    expect(approvals[0].overLimitBy).toBe(25000);
  });

  it('TEST 8: blocks credit sales to customers with overdue debt unless manager overrides', async () => {
    const prod = await seedProduct({ retailPrice: 20000 });
    const cust = await seedCustomer({ creditLimit: 500000, outstandingBalance: 10000 });
    await saveTenantEntity(
      'customerDebtRecords',
      {
        id: 'debt_overdue_1',
        tenantId,
        customerId: cust.id,
        customerName: cust.fullName,
        saleId: 'old_sale_1',
        invoiceNumber: 'INV-OLD-1',
        branchId: 'br_1',
        originalDebtAmount: 10000,
        amountPaid: 0,
        remainingDebt: 10000,
        creditTerms: '7d',
        dueDate: '2025-01-01T00:00:00.000Z',
        overdueDays: 100,
        status: 'overdue',
        createdAt: '2024-12-25T00:00:00.000Z',
        updatedAt: now,
        createdBy: 'u_owner',
      },
      'set'
    );

    await expect(
      processAdvancedPosCheckout({
        tenant,
        branchId: 'br_1',
        registerId: 'POS-01',
        cashierId: 'u_sales',
        cashierName: 'Sales Rep',
        cashierRole: 'sales_rep',
        customerId: cust.id,
        items: [makeItem(prod, 1)],
        orderDiscount: 0,
        paymentType: 'credit_sale',
        paymentRows: [],
      })
    ).rejects.toThrow(/overdue debt/);

    const approvedRes = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_sales',
      cashierName: 'Sales Rep',
      cashierRole: 'sales_rep',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'credit_sale',
      paymentRows: [],
      overrideCreditLimit: true,
      creditOverrideReason: 'Payment promised Friday',
      approverId: 'u_gm',
      approverName: 'GM Adebayo',
      approverRole: 'general_manager',
    });
    expect(approvedRes.sale.balanceDue).toBe(20000);
  });

  it('TEST 9: records customer advance deposits strictly as 2200 Liability and never 4000 Revenue', async () => {
    const cust = await seedCustomer();
    const adv = await recordAdvanceDeposit({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      amount: 80000,
      method: 'bank_transfer',
      reference: 'NIP-DEP-99',
      orderReference: 'ORD-BATCH-9',
      userId: 'u_owner',
      userName: 'Owner',
      userRole: 'business_owner',
    });

    expect(adv.remainingAmount).toBe(80000);
    expect((await localDb.accounts.get(`${tenantId}_acct_2200`))?.balance).toBe(80000);
    expect((await localDb.accounts.get(`${tenantId}_acct_4000`))?.balance).toBe(0);
    const journals = await localDb.journalEntries.where('tenantId').equals(tenantId).toArray();
    expect(journals[0].lines.some((l) => l.accountCode === '4000')).toBe(false);
    expect(journals[0].lines.some((l) => l.accountCode === '2200' && l.credit === 80000)).toBe(true);
  });

  it('TEST 10: consumes multiple advance deposits FIFO across multiple purchases', async () => {
    const prod = await seedProduct({ retailPrice: 12000 });
    let cust = await seedCustomer();

    const adv1 = await recordAdvanceDeposit({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      amount: 10000,
      method: 'cash',
      userId: 'u_owner',
      userName: 'Owner',
    });
    // Ensure adv1 has an earlier timestamp than adv2
    await saveTenantEntity(
      'customerAdvancePayments',
      { ...adv1, depositDate: '2026-12-01T09:00:00.000Z' },
      'set'
    );
    cust = (await localDb.customers.get(cust.id))!;
    const adv2 = await recordAdvanceDeposit({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      amount: 20000,
      method: 'cash',
      userId: 'u_owner',
      userName: 'Owner',
    });

    // Purchase 1: 7000 uses 7000 of adv1
    await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1, 7000)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'advance_payment', amount: 7000 }],
    });
    expect((await localDb.customerAdvancePayments.get(adv1.id))?.remainingAmount).toBe(3000);
    expect((await localDb.customerAdvancePayments.get(adv2.id))?.remainingAmount).toBe(20000);

    // Purchase 2: 12000 uses remaining 3000 of adv1 + 9000 of adv2
    await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1, 12000)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'advance_payment', amount: 12000 }],
    });

    const latestAdv1 = await localDb.customerAdvancePayments.get(adv1.id);
    const latestAdv2 = await localDb.customerAdvancePayments.get(adv2.id);
    expect(latestAdv1?.remainingAmount).toBe(0);
    expect(latestAdv1?.status).toBe('fully_used');
    expect(latestAdv2?.remainingAmount).toBe(11000);
    expect(latestAdv2?.status).toBe('partially_used');
    expect((await localDb.customers.get(cust.id))?.advanceBalance).toBe(11000);
  });

  it('TEST 11: refunds unused advance deposit balance and transfers advance between orders', async () => {
    let cust = await seedCustomer();
    let adv = await recordAdvanceDeposit({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      amount: 50000,
      method: 'cash',
      orderReference: 'ORD-A',
      userId: 'u_owner',
      userName: 'Owner',
    });

    adv = await transferAdvanceBetweenOrders({
      tenantId,
      advance: adv,
      customer: cust,
      targetOrderReference: 'ORD-B',
      userId: 'u_owner',
      userName: 'Owner',
    });
    expect(adv.orderReference).toBe('ORD-B');

    cust = (await localDb.customers.get(cust.id))!;
    const refundedAdv = await refundAdvanceDeposit({
      tenantId,
      advance: adv,
      customer: cust,
      amount: 20000,
      refundMethod: 'cash',
      reason: 'Customer reduced order scope',
      userId: 'u_owner',
      userName: 'Owner',
      userRole: 'business_owner',
    });
    expect(refundedAdv.remainingAmount).toBe(30000);
    expect(refundedAdv.refundedAmount).toBe(20000);
    expect((await localDb.accounts.get(`${tenantId}_acct_2200`))?.balance).toBe(30000);
  });

  it('TEST 12: converts returned sale into Store Credit (2210 Liability) + restores stock & 4100 Returns', async () => {
    const prod = await seedProduct({ retailPrice: 30000, costPrice: 18000, currentStock: 10 });
    const cust = await seedCustomer();

    const saleRes = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'cash', amount: 30000 }],
    });
    expect((await localDb.products.get(prod.id))?.currentStock).toBe(9);

    const refRes = await processAdvancedRefund({
      tenant,
      sale: saleRes.sale,
      refundDestination: 'store_credit',
      reason: 'Customer preferred exchange voucher',
      userId: 'u_mgr',
      userName: 'Manager',
      userRole: 'branch_manager',
    });

    expect(refRes.sale.status).toBe('refunded');
    expect((await localDb.products.get(prod.id))?.currentStock).toBe(10);
    expect((await localDb.customers.get(cust.id))?.storeCreditBalance).toBe(30000);
    expect((await localDb.accounts.get(`${tenantId}_acct_2210`))?.balance).toBe(30000);
    expect((await localDb.accounts.get(`${tenantId}_acct_4100`))?.balance).toBe(-30000);
  });

  it('TEST 13: redeems Store Credit partially and enforces automatic expiration checks', async () => {
    const prod = await seedProduct({ retailPrice: 15000 });
    let cust = await seedCustomer();

    await issueStoreCredit({
      tenantId,
      customer: cust,
      amount: 20000,
      type: 'issue_compensation',
      reason: 'Service goodwill',
      expiryDays: 30,
      userId: 'u_owner',
      userName: 'Owner',
    });

    // Partial redemption of 8000 leaves 12000
    await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1, 8000)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'store_credit', amount: 8000 }],
    });
    cust = (await localDb.customers.get(cust.id))!;
    expect(cust.storeCreditBalance).toBe(12000);

    // Simulate expired voucher date
    const scAcct = (await localDb.storeCreditAccounts.where('customerId').equals(cust.id).first())!;
    await saveTenantEntity(
      'storeCreditAccounts',
      { ...scAcct, expiresAt: '2025-01-01T00:00:00.000Z' },
      'set'
    );

    const bundleAfterExpiry = await getOrCreateCustomerAccountBundle(tenantId, cust, 'u_owner');
    expect(bundleAfterExpiry.storeCredit.status).toBe('expired');
    expect(bundleAfterExpiry.storeCredit.availableBalance).toBe(0);

    await expect(
      adjustOrReverseStoreCredit({
        tenantId,
        customer: cust,
        amount: 5000,
        mode: 'reverse',
        reason: 'Too late',
        userId: 'u_owner',
        userName: 'Owner',
      })
    ).rejects.toThrow(/between 0.01 and 0/);
  });

  it('TEST 14: prevents Store Credit over-spending beyond available wallet balance', async () => {
    const prod = await seedProduct({ retailPrice: 50000 });
    const cust = await seedCustomer();
    await issueStoreCredit({
      tenantId,
      customer: cust,
      amount: 10000,
      type: 'issue_promo',
      reason: 'Promo 10k',
      userId: 'u_owner',
      userName: 'Owner',
    });

    await expect(
      processAdvancedPosCheckout({
        tenant,
        branchId: 'br_1',
        registerId: 'POS-01',
        cashierId: 'u_mgr',
        cashierName: 'Manager',
        customerId: cust.id,
        items: [makeItem(prod, 1)],
        orderDiscount: 0,
        paymentType: 'full',
        paymentRows: [
          { method: 'store_credit', amount: 15000 },
          { method: 'cash', amount: 35000 },
        ],
      })
    ).rejects.toThrow(/exceeds available balance/);
  });

  it('TEST 15: handles FIFO & multi-invoice split debt collection settling 1100 AR without duplicating revenue', async () => {
    const prod = await seedProduct({ retailPrice: 30000, costPrice: 15000 });
    let cust = await seedCustomer({ creditLimit: 300000 });

    const s1 = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1, 30000)],
      orderDiscount: 0,
      paymentType: 'credit_sale',
      paymentRows: [],
      creditTerms: '7d',
    });
    const s2 = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1, 40000)],
      orderDiscount: 0,
      paymentType: 'credit_sale',
      paymentRows: [],
      creditTerms: '30d',
    });

    cust = (await localDb.customers.get(cust.id))!;
    expect(cust.outstandingBalance).toBe(70000);
    const revBefore = (await localDb.accounts.get(`${tenantId}_acct_4000`))!.balance;

    // Duplicate invoice allocation blocked
    await expect(
      recordMultiInvoiceDebtCollection({
        tenantId,
        branchId: 'br_1',
        customer: cust,
        allocationMode: 'selected_invoices',
        selectedAllocations: [
          { debtRecordId: s1.debtRecord!.id, amount: 10000 },
          { debtRecordId: s1.debtRecord!.id, amount: 10000 },
        ],
        paymentRows: [{ method: 'cash', amount: 20000 }],
        userId: 'u_mgr',
        userName: 'Manager',
      })
    ).rejects.toThrow(/Duplicate invoice allocation/);

    // FIFO split collection of 50000 clears s1 (30000) + 20000 of s2
    const col = await recordMultiInvoiceDebtCollection({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      allocationMode: 'oldest_first',
      paymentRows: [
        { method: 'cash', amount: 20000 },
        { method: 'bank_transfer', amount: 30000, reference: 'NIP-DEBT-50K' },
      ],
      userId: 'u_mgr',
      userName: 'Manager',
      userRole: 'branch_manager',
    });

    expect(col.allocatedInvoices.length).toBe(2);
    expect(col.allocatedInvoices[0].amount).toBe(30000);
    expect(col.allocatedInvoices[1].amount).toBe(20000);
    expect((await localDb.customerDebtRecords.get(s1.debtRecord!.id))?.status).toBe('paid');
    expect((await localDb.customerDebtRecords.get(s2.debtRecord!.id))?.remainingDebt).toBe(20000);
    expect((await localDb.customers.get(cust.id))?.outstandingBalance).toBe(20000);
    expect((await localDb.accounts.get(`${tenantId}_acct_1100`))?.balance).toBe(20000);
    expect((await localDb.accounts.get(`${tenantId}_acct_4000`))?.balance).toBe(revBefore);
  });

  it('TEST 16: supports apply_to_debt refund reduction and blocks double refunds', async () => {
    const prod = await seedProduct({ retailPrice: 50000, costPrice: 25000 });
    const cust = await seedCustomer({ creditLimit: 200000 });

    const creditSale = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'partial',
      paymentRows: [{ method: 'cash', amount: 20000 }],
    });
    // Debt created = 30000; full refund of 50000 applied to debt clears 30000 debt + 20000 store credit overflow
    const refunded = await processAdvancedRefund({
      tenant,
      sale: creditSale.sale,
      refundDestination: 'apply_to_debt',
      reason: 'Full credit-sale return',
      userId: 'u_mgr',
      userName: 'Manager',
      userRole: 'branch_manager',
    });

    expect(refunded.refund.debtReducedAmount).toBe(30000);
    expect((await localDb.customers.get(cust.id))?.outstandingBalance).toBe(0);
    expect((await localDb.customers.get(cust.id))?.storeCreditBalance).toBe(20000);
    expect((await localDb.accounts.get(`${tenantId}_acct_1100`))?.balance).toBe(0);

    // Double refund attempt rejected
    await expect(
      processAdvancedRefund({
        tenant,
        sale: refunded.sale,
        refundDestination: 'cash',
        reason: 'Duplicate try',
        userId: 'u_mgr',
        userName: 'Manager',
      })
    ).rejects.toThrow(/already been fully refunded/);
  });

  it('TEST 17: detects missing/duplicate refs, unverified transfers, and shift variances during reconciliation', async () => {
    const prod = await seedProduct({ retailPrice: 25000 });
    const cust = await seedCustomer({ creditLimit: 100000 });

    // Missing ref on card + unverified transfer
    await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'split',
      paymentRows: [
        { method: 'bank_transfer', amount: 15000, reference: 'DUP-REF-77' },
        { method: 'debit_card', amount: 10000 }, // missing ref
      ],
    });
    // Second sale with duplicate reference
    await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'bank_transfer', amount: 25000, reference: 'DUP-REF-77' }],
    });
    // Closed shift with variance
    const shiftNow = new Date().toISOString();
    const shift: CashShift = {
      id: 'shift_var_1',
      tenantId,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_cashier',
      cashierName: 'Chidi',
      openingBalance: 10000,
      cashSalesTotal: 20000,
      otherSalesTotal: 0,
      cashExpensesTotal: 0,
      expectedClosingBalance: 30000,
      actualClosingBalance: 28500,
      variance: -1500,
      status: 'closed',
      openedAt: shiftNow,
      closedAt: shiftNow,
      createdAt: shiftNow,
      updatedAt: shiftNow,
      createdBy: 'u_cashier',
    };
    await saveTenantEntity('cashShifts', shift, 'set');

    const today = new Date().toISOString().slice(0, 10);
    const rec = await runPaymentReconciliation({
      tenantId,
      branchId: 'all',
      periodStart: today,
      periodEnd: today,
      userId: 'u_acct',
      userName: 'Accountant',
      userRole: 'accountant',
    });

    const categories = new Set(rec.discrepancies.map((d) => d.category));
    expect(categories.has('missing_reference')).toBe(true);
    expect(categories.has('unverified_transfer')).toBe(true);
    expect(categories.has('duplicate_reference')).toBe(true);
    expect(categories.has('cashier_variance')).toBe(true);

    // Manual reference verification + discrepancy resolution
    const firstRef = (await localDb.paymentReferences.where('tenantId').equals(tenantId).first())!;
    const verifiedRef = await verifyPaymentReference({
      tenantId,
      refRecord: firstRef,
      verificationStatus: 'verified',
      userId: 'u_acct',
      userName: 'Accountant',
      userRole: 'accountant',
    });
    expect(verifiedRef.verificationStatus).toBe('verified');

    const resolvedRec = await resolveReconciliationDiscrepancy({
      reconciliation: rec,
      discrepancyId: rec.discrepancies[0].id,
      resolutionNote: 'Confirmed against bank statement',
      userId: 'u_acct',
      userName: 'Accountant',
    });
    expect(resolvedRec.discrepancyCount).toBe(rec.discrepancyCount - 1);
  });

  it('TEST 18: preserves balanced Double-Entry Trial Balance across split sales, advances, store credit, debt recovery, and refunds', async () => {
    const prod = await seedProduct({ retailPrice: 40000, costPrice: 22000, taxRate: 10 });
    let cust = await seedCustomer({ creditLimit: 300000 });

    await recordAdvanceDeposit({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      amount: 15000,
      method: 'cash',
      userId: 'u_owner',
      userName: 'Owner',
    });
    cust = (await localDb.customers.get(cust.id))!;
    await issueStoreCredit({
      tenantId,
      customer: cust,
      amount: 10000,
      type: 'issue_compensation',
      reason: 'Delay credit',
      userId: 'u_owner',
      userName: 'Owner',
    });
    cust = (await localDb.customers.get(cust.id))!;

    // Split sale total = 44000 (40000 + 4000 tax): 10000 cash + 10000 advance + 5000 store credit + 19000 credit debt
    const sale1 = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      customerId: cust.id,
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'split',
      paymentRows: [
        { method: 'cash', amount: 10000 },
        { method: 'advance_payment', amount: 10000 },
        { method: 'store_credit', amount: 5000 },
        { method: 'customer_credit', amount: 19000 },
      ],
    });

    cust = (await localDb.customers.get(cust.id))!;
    await recordMultiInvoiceDebtCollection({
      tenantId,
      branchId: 'br_1',
      customer: cust,
      allocationMode: 'oldest_first',
      paymentRows: [{ method: 'bank_transfer', amount: 9000, reference: 'TRF-TB-1' }],
      userId: 'u_mgr',
      userName: 'Manager',
    });

    await processAdvancedRefund({
      tenant,
      sale: sale1.sale,
      refundAmount: 11000,
      refundDestination: 'cash',
      reason: 'Partial allowance',
      userId: 'u_mgr',
      userName: 'Manager',
    });

    const journals = await localDb.journalEntries.where('tenantId').equals(tenantId).toArray();
    expect(journals.every((j) => isJournalBalanced(j))).toBe(true);

    // Check Trial Balance across all accounts in DB
    const accounts = await localDb.accounts.where('tenantId').equals(tenantId).toArray();
    let totalDebits = 0;
    let totalCredits = 0;
    for (const a of accounts) {
      const isDebitNormal = a.type === 'asset' || a.type === 'expense';
      if (isDebitNormal) {
        if (a.balance >= 0) totalDebits += a.balance;
        else totalCredits += Math.abs(a.balance);
      } else {
        if (a.balance >= 0) totalCredits += a.balance;
        else totalDebits += Math.abs(a.balance);
      }
    }
    expect(roundMoney(totalDebits)).toBe(roundMoney(totalCredits));
  });

  it('TEST 19: enforces offline mode safety controls and idempotency retry protection', async () => {
    const prod = await seedProduct({ retailPrice: 12000 });
    const cust = await seedCustomer();
    await issueStoreCredit({
      tenantId,
      customer: cust,
      amount: 12000,
      type: 'issue_promo',
      reason: 'Offline test',
      userId: 'u_owner',
      userName: 'Owner',
    });

    const lockedTenant: Tenant = {
      ...tenant,
      allowOfflineCashSales: false,
      requireOnlineWalletVerification: true,
    };

    await expect(
      processAdvancedPosCheckout({
        tenant: lockedTenant,
        branchId: 'br_1',
        registerId: 'POS-01',
        cashierId: 'u_mgr',
        cashierName: 'Manager',
        items: [makeItem(prod, 1)],
        orderDiscount: 0,
        paymentType: 'full',
        paymentRows: [{ method: 'cash', amount: 12000 }],
        isOnline: false,
      })
    ).rejects.toThrow(/Offline cash sales are disabled/);

    await expect(
      processAdvancedPosCheckout({
        tenant: lockedTenant,
        branchId: 'br_1',
        registerId: 'POS-01',
        cashierId: 'u_mgr',
        cashierName: 'Manager',
        customerId: cust.id,
        items: [makeItem(prod, 1)],
        orderDiscount: 0,
        paymentType: 'full',
        paymentRows: [{ method: 'store_credit', amount: 12000 }],
        isOnline: false,
      })
    ).rejects.toThrow(/Online central verification is required/);

    const idemKey = 'idem_offline_retry_99';
    const first = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'cash', amount: 12000 }],
      idempotencyKey: idemKey,
      isOnline: false,
    });
    const retry = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      items: [makeItem(prod, 1)],
      orderDiscount: 0,
      paymentType: 'full',
      paymentRows: [{ method: 'cash', amount: 12000 }],
      idempotencyKey: idemKey,
      isOnline: false,
    });
    expect(retry.sale.id).toBe(first.sale.id);
    expect((await localDb.products.get(prod.id))?.currentStock).toBe(49);
  });

  it('TEST 20: enforces all 15 granular payment RBAC permissions across roles and services', async () => {
    expect(ALL_PAYMENT_PERMISSIONS.length).toBe(15);

    for (const perm of ALL_PAYMENT_PERMISSIONS) {
      expect(hasRolePermission('business_owner', perm)).toBe(true);
      expect(hasRolePermission('read_only', perm)).toBe(perm === 'view_customer_balances');
    }

    expect(hasRolePermission('cashier', 'receive_customer_payments')).toBe(true);
    expect(hasRolePermission('cashier', 'redeem_store_credit')).toBe(true);
    expect(hasRolePermission('cashier', 'create_credit_sales')).toBe(false);
    expect(hasRolePermission('cashier', 'override_credit_limits')).toBe(false);
    expect(hasRolePermission('cashier', 'reconcile_payments')).toBe(false);
    expect(hasRolePermission('accountant', 'reconcile_payments')).toBe(true);
    expect(hasRolePermission('accountant', 'reverse_payments')).toBe(true);
    expect(hasRolePermission('sales_rep', 'create_credit_sales')).toBe(true);

    const cust = await seedCustomer();
    await expect(
      issueStoreCredit({
        tenantId,
        customer: cust,
        amount: 5000,
        type: 'issue_manual',
        reason: 'Unauthorized cashier test',
        userId: 'u_cashier',
        userName: 'Cashier',
        userRole: 'cashier',
      })
    ).rejects.toThrow(/Unauthorized/);

    await expect(
      runPaymentReconciliation({
        tenantId,
        branchId: 'all',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        userId: 'u_cashier',
        userName: 'Cashier',
        userRole: 'cashier',
      })
    ).rejects.toThrow(/Unauthorized/);
  });

  it('TEST 21: populates detailed customer profile, products, store credit, advance payments & debit/credit info on receipts', async () => {
    const cust = await seedCustomer({
      fullName: 'Ngozi Okafor',
      companyName: 'Okafor Ventures Ltd',
      phone: '+2348091234567',
      email: 'ngozi@okafor.ng',
      address: '14 Broad Street',
      city: 'Lagos',
      country: 'Nigeria',
      creditLimit: 100000,
      outstandingBalance: 15000,
    });
    const prod = await seedProduct({ retailPrice: 10000, currentStock: 20, branchStock: { br_1: 20 } });

    await issueStoreCredit({
      tenantId,
      customer: cust,
      amount: 12000,
      type: 'issue_manual',
      reason: 'VIP Credit',
      userId: 'u_mgr',
      userName: 'Manager',
      userRole: 'business_owner',
    });
    await recordAdvanceDeposit({
      tenantId,
      branchId: 'br_1',
      customer: (await localDb.customers.get(cust.id))!,
      amount: 20000,
      method: 'bank_transfer',
      reference: 'ADV-DEP-99',
      userId: 'u_mgr',
      userName: 'Manager',
    });

    const checkout = await processAdvancedPosCheckout({
      tenant,
      branchId: 'br_1',
      registerId: 'POS-01',
      cashierId: 'u_mgr',
      cashierName: 'Manager',
      cashierRole: 'business_owner',
      customerId: cust.id,
      items: [makeItem(prod, 5)], // 50,000 total, 0 tax
      orderDiscount: 0,
      paymentType: 'partial',
      paymentRows: [
        { method: 'cash', amount: 10000 },
        { method: 'store_credit', amount: 7000 },
        { method: 'advance_payment', amount: 8000 },
        { method: 'customer_credit', amount: 25000 },
      ],
      creditTerms: '30d',
    });

    const snap = checkout.sale.customerReceiptSnapshot;
    expect(snap).toBeDefined();
    expect(snap?.companyName).toBe('Okafor Ventures Ltd');
    expect(snap?.phone).toBe('+2348091234567');
    expect(snap?.email).toBe('ngozi@okafor.ng');
    expect(snap?.storeCreditBefore).toBe(12000);
    expect(snap?.storeCreditUsed).toBe(7000);
    expect(snap?.storeCreditAfter).toBe(5000);
    expect(snap?.advanceBefore).toBe(20000);
    expect(snap?.advanceUsed).toBe(8000);
    expect(snap?.advanceAfter).toBe(12000);
    expect(snap?.previousDebt).toBe(15000);
    expect(snap?.debtAdded).toBe(25000);
    expect(snap?.newDebt).toBe(40000);
    expect(snap?.creditLimit).toBe(100000);
    expect(snap?.availableCredit).toBe(60000);

    const details = await resolveSaleReceiptDetails(checkout.sale);
    expect(details.customerName).toBe('Ngozi Okafor');
    expect(details.storeCreditAfter).toBe(5000);
    expect(details.advanceAfter).toBe(12000);
    expect(details.debtAfterSale).toBe(40000);
    expect(details.advanceReceipts.length).toBeGreaterThan(0);

    const receiptText = buildDetailedReceiptText(checkout.sale, tenant, details);
    expect(receiptText).toContain('Ngozi Okafor');
    expect(receiptText).toContain('Okafor Ventures Ltd');
    expect(receiptText).toContain('PRODUCTS BOUGHT');
    expect(receiptText).toContain(prod.name);
    expect(receiptText).toContain('STORE CREDIT ACCOUNT');
    expect(receiptText).toContain('ADVANCE PAYMENT ACCOUNT');
    expect(receiptText).toContain('DEBIT & CREDIT ACCOUNT SUMMARY');
  });

  it('TEST 22: strictly separates sales_rep permissions & module access from company_admin and business_owner', () => {
    const adminRoles = ['business_owner', 'company_admin'] as const;
    const adminOnlyPermissions = [
      'delete',
      'approve',
      'discount',
      'refund',
      'refund_customers',
      'export',
      'finance_access',
      'user_management',
      'branch_management',
      'system_settings',
      'approve_credit_sales',
      'override_credit_limits',
      'receive_customer_payments',
      'issue_store_credit',
      'reconcile_payments',
      'reverse_payments',
      'export_account_statements',
    ] as const;

    for (const perm of adminOnlyPermissions) {
      expect(hasRolePermission('sales_rep', perm)).toBe(false);
      for (const adminRole of adminRoles) {
        expect(hasRolePermission(adminRole, perm)).toBe(true);
      }
    }

    const salesRepAllowedModules = [
      'dashboard',
      'pos',
      'sales',
      'crm',
      'leads',
      'pipeline',
      'loyalty',
      'customer_accounts',
      'products',
      'inventory',
      'help',
    ];
    for (const mod of salesRepAllowedModules) {
      expect(canAccessModule(mod, 'sales_rep')).toBe(true);
      expect(canAccessModule(mod, 'company_admin')).toBe(true);
    }

    const adminRestrictedModules = [
      'accounting',
      'finance',
      'payments',
      'reconciliation',
      'employees',
      'branches',
      'reports',
      'analytics',
      'automations',
      'backup',
      'audit',
      'settings',
      'suppliers',
      'purchases',
    ];
    for (const mod of adminRestrictedModules) {
      expect(canAccessModule(mod, 'sales_rep')).toBe(false);
      expect(canAccessModule(mod, 'company_admin')).toBe(true);
      expect(canAccessModule(mod, 'business_owner')).toBe(true);
    }
  });

  it('TEST 23: generates a valid multi-page A4 comprehensive user guide PDF covering all 28 sections', () => {
    expect(APP_GUIDE_SECTIONS.length).toBeGreaterThanOrEqual(28);
    const pdf = buildComprehensiveAppGuidePdf('Acme Demo Retail');
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(4);
    const arr = pdf.output('arraybuffer');
    expect(arr.byteLength).toBeGreaterThan(20000);
  });

  it('TEST 24: enables all 26 application modules across all package tiers while enforcing role-based boundaries', () => {
    expect(ALL_APP_MODULES.length).toBe(26);
    expect(APP_MODULE_DIRECTORY.length).toBe(ALL_APP_MODULES.length);
    for (const tierKey of Object.keys(PACKAGE_TIERS) as Array<keyof typeof PACKAGE_TIERS>) {
      for (const mod of ALL_APP_MODULES) {
        expect(PACKAGE_TIERS[tierKey].modules).toContain(mod);
      }
    }
    for (const mod of ALL_APP_MODULES) {
      expect(canAccessModule(mod, 'business_owner')).toBe(true);
      expect(canAccessModule(mod, 'company_admin')).toBe(true);
    }
  });
});
