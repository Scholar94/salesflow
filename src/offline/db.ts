import Dexie, { Table } from 'dexie';
import {
  Account,
  AuditLog,
  AutomationRule,
  Branch,
  CashShift,
  CreditApproval,
  Customer,
  CustomerAccount,
  CustomerAccountTransaction,
  CustomerAdvanceAllocation,
  CustomerAdvancePayment,
  CustomerCreditLimit,
  CustomerDebtRecord,
  CustomerNote,
  CustomerPayment,
  CustomPaymentMethod,
  DebtCollection,
  DeviceRegistration,
  Employee,
  Expense,
  JournalEntry,
  Lead,
  LeaveRequest,
  LoyaltyTransaction,
  NotificationItem,
  OnlineOrder,
  Opportunity,
  PaymentAllocation,
  PaymentReconciliation,
  PaymentReferenceRecord,
  PaymentTransaction,
  Product,
  PurchaseOrder,
  RefundTransaction,
  Sale,
  StockMovement,
  StockTransfer,
  StoreCreditAccount,
  StoreCreditTransaction,
  Supplier,
  SupplierPayment,
  SupportTicket,
  SyncOperation,
  Tenant,
  TenantMember,
  Warehouse,
} from '../types/erp';

export interface AppMeta {
  key: string;
  value: unknown;
}

class SalesFlow360DB extends Dexie {
  tenants!: Table<Tenant, string>;
  members!: Table<TenantMember & { id: string }, string>;
  branches!: Table<Branch, string>;
  warehouses!: Table<Warehouse, string>;
  customers!: Table<Customer, string>;
  customerNotes!: Table<CustomerNote, string>;
  leads!: Table<Lead, string>;
  opportunities!: Table<Opportunity, string>;
  products!: Table<Product, string>;
  stockMovements!: Table<StockMovement, string>;
  stockTransfers!: Table<StockTransfer, string>;
  suppliers!: Table<Supplier, string>;
  purchaseOrders!: Table<PurchaseOrder, string>;
  sales!: Table<Sale, string>;
  cashShifts!: Table<CashShift, string>;
  accounts!: Table<Account, string>;
  journalEntries!: Table<JournalEntry, string>;
  expenses!: Table<Expense, string>;
  customerPayments!: Table<CustomerPayment, string>;
  supplierPayments!: Table<SupplierPayment, string>;
  employees!: Table<Employee, string>;
  leaveRequests!: Table<LeaveRequest, string>;
  loyaltyTransactions!: Table<LoyaltyTransaction, string>;
  onlineOrders!: Table<OnlineOrder, string>;
  notifications!: Table<NotificationItem, string>;
  automationRules!: Table<AutomationRule, string>;
  supportTickets!: Table<SupportTicket, string>;
  auditLogs!: Table<AuditLog, string>;
  devices!: Table<DeviceRegistration, string>;
  syncQueue!: Table<SyncOperation, number>;
  meta!: Table<AppMeta, string>;

  // Advanced Payment, Debit, Credit, Advance, Store Credit & Reconciliation Tables
  customerAccounts!: Table<CustomerAccount, string>;
  customerAccountTransactions!: Table<CustomerAccountTransaction, string>;
  customerCreditLimits!: Table<CustomerCreditLimit, string>;
  customerAdvancePayments!: Table<CustomerAdvancePayment, string>;
  customerAdvanceAllocations!: Table<CustomerAdvanceAllocation, string>;
  storeCreditAccounts!: Table<StoreCreditAccount, string>;
  storeCreditTransactions!: Table<StoreCreditTransaction, string>;
  paymentTransactions!: Table<PaymentTransaction, string>;
  paymentAllocations!: Table<PaymentAllocation, string>;
  paymentMethods!: Table<CustomPaymentMethod, string>;
  paymentReferences!: Table<PaymentReferenceRecord, string>;
  customerDebtRecords!: Table<CustomerDebtRecord, string>;
  debtCollections!: Table<DebtCollection, string>;
  refundTransactions!: Table<RefundTransaction, string>;
  paymentReconciliations!: Table<PaymentReconciliation, string>;
  creditApprovals!: Table<CreditApproval, string>;

  constructor() {
    super('SalesFlow360DB');
    const v1Stores = {
      tenants: 'id, ownerId, status',
      members: 'id, tenantId, userId, role',
      branches: 'id, tenantId, status',
      warehouses: 'id, tenantId, branchId',
      customers: 'id, tenantId, category, fullName, phone, email',
      customerNotes: 'id, tenantId, customerId',
      leads: 'id, tenantId, status, source',
      opportunities: 'id, tenantId, stage, customerId',
      products: 'id, tenantId, sku, barcode, category, status',
      stockMovements: 'id, tenantId, productId, branchId, createdAt',
      stockTransfers: 'id, tenantId, productId, status',
      suppliers: 'id, tenantId, category, status',
      purchaseOrders: 'id, tenantId, supplierId, status, createdAt',
      sales: 'id, tenantId, branchId, customerId, status, invoiceNumber, idempotencyKey, createdAt',
      cashShifts: 'id, tenantId, branchId, cashierId, status',
      accounts: 'id, tenantId, code, type',
      journalEntries: 'id, tenantId, sourceType, sourceId, date',
      expenses: 'id, tenantId, branchId, category, date',
      customerPayments: 'id, tenantId, customerId, createdAt',
      supplierPayments: 'id, tenantId, supplierId, createdAt',
      employees: 'id, tenantId, branchId, role, employmentStatus',
      leaveRequests: 'id, tenantId, employeeId, status',
      loyaltyTransactions: 'id, tenantId, customerId, saleId',
      onlineOrders: 'id, tenantId, orderNumber, paymentStatus, deliveryStatus',
      notifications: 'id, tenantId, isRead, category, createdAt',
      automationRules: 'id, tenantId, trigger',
      supportTickets: 'id, tenantId, status, priority',
      auditLogs: 'id, tenantId, userId, action, createdAt',
      devices: 'id, userId, tenantId, status',
      syncQueue: '++id, opId, idempotencyKey, tenantId, collection, docId, status, createdAt',
      meta: 'key',
    };

    this.version(1).stores(v1Stores);

    this.version(2).stores({
      ...v1Stores,
      customerAccounts: 'id, tenantId, customerId, creditStatus',
      customerAccountTransactions: 'id, tenantId, customerId, saleId, ledgerType, transactionDate, idempotencyKey',
      customerCreditLimits: 'id, tenantId, customerId, creditStatus',
      customerAdvancePayments: 'id, tenantId, customerId, status, depositDate, idempotencyKey',
      customerAdvanceAllocations: 'id, tenantId, advancePaymentId, customerId, saleId, idempotencyKey',
      storeCreditAccounts: 'id, tenantId, customerId, status',
      storeCreditTransactions: 'id, tenantId, storeCreditAccountId, customerId, saleId, type, transactionDate, idempotencyKey',
      paymentTransactions: 'id, tenantId, sourceType, sourceId, customerId, branchId, cashierId, transactionDate, idempotencyKey',
      paymentAllocations: 'id, tenantId, paymentTransactionId, saleId, debtRecordId, debtCollectionId, customerId, branchId, method, reconciled, paymentDate, idempotencyKey',
      paymentMethods: 'id, tenantId, code, isActive',
      paymentReferences: 'id, tenantId, paymentAllocationId, referenceNumber, verificationStatus',
      customerDebtRecords: 'id, tenantId, customerId, saleId, status, dueDate',
      debtCollections: 'id, tenantId, customerId, branchId, collectionDate, idempotencyKey',
      refundTransactions: 'id, tenantId, saleId, customerId, refundDestination, refundDate, idempotencyKey',
      paymentReconciliations: 'id, tenantId, branchId, reconciliationDate, status',
      creditApprovals: 'id, tenantId, customerId, saleId, approvalType, approvalDate',
    });
  }
}

export const localDb = new SalesFlow360DB();

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server_test_device';
  const existing = window.localStorage.getItem('sf360_device_id');
  if (existing) return existing;
  const created = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  window.localStorage.setItem('sf360_device_id', created);
  return created;
}

export async function clearTenantLocalData(tenantId: string): Promise<void> {
  const tables = [
    localDb.branches,
    localDb.warehouses,
    localDb.customers,
    localDb.customerNotes,
    localDb.leads,
    localDb.opportunities,
    localDb.products,
    localDb.stockMovements,
    localDb.stockTransfers,
    localDb.suppliers,
    localDb.purchaseOrders,
    localDb.sales,
    localDb.cashShifts,
    localDb.accounts,
    localDb.journalEntries,
    localDb.expenses,
    localDb.customerPayments,
    localDb.supplierPayments,
    localDb.employees,
    localDb.leaveRequests,
    localDb.loyaltyTransactions,
    localDb.onlineOrders,
    localDb.notifications,
    localDb.automationRules,
    localDb.auditLogs,
    localDb.customerAccounts,
    localDb.customerAccountTransactions,
    localDb.customerCreditLimits,
    localDb.customerAdvancePayments,
    localDb.customerAdvanceAllocations,
    localDb.storeCreditAccounts,
    localDb.storeCreditTransactions,
    localDb.paymentTransactions,
    localDb.paymentAllocations,
    localDb.paymentMethods,
    localDb.paymentReferences,
    localDb.customerDebtRecords,
    localDb.debtCollections,
    localDb.refundTransactions,
    localDb.paymentReconciliations,
    localDb.creditApprovals,
  ];
  for (const table of tables) {
    await table.where('tenantId').equals(tenantId).delete();
  }
}
