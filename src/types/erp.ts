export type PackageTier = 'starter' | 'professional' | 'business' | 'enterprise';

export type RoleKey =
  | 'super_admin'
  | 'business_owner'
  | 'company_admin'
  | 'general_manager'
  | 'branch_manager'
  | 'accountant'
  | 'sales_manager'
  | 'sales_rep'
  | 'cashier'
  | 'inventory_manager'
  | 'storekeeper'
  | 'procurement_officer'
  | 'auditor'
  | 'customer_support'
  | 'read_only';

export type PermissionKey =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'export'
  | 'print'
  | 'refund'
  | 'discount'
  | 'finance_access'
  | 'user_management'
  | 'branch_management'
  | 'system_settings'
  | 'view_customer_balances'
  | 'view_customer_debt'
  | 'view_advance_payments'
  | 'view_store_credit'
  | 'create_credit_sales'
  | 'approve_credit_sales'
  | 'override_credit_limits'
  | 'receive_customer_payments'
  | 'issue_store_credit'
  | 'redeem_store_credit'
  | 'record_advance_payments'
  | 'refund_customers'
  | 'reverse_payments'
  | 'reconcile_payments'
  | 'export_account_statements';

export type SaleStatus =
  | 'draft'
  | 'pending'
  | 'completed'
  | 'cancelled'
  | 'refunded'
  | 'partially_refunded';

export type PaymentMethodType =
  | 'cash'
  | 'bank_transfer'
  | 'debit_card'
  | 'credit_card'
  | 'mobile_money'
  | 'customer_credit'
  | 'store_credit'
  | 'advance_payment'
  | 'split'
  | 'custom';

export type PaymentTypeOption = 'full' | 'partial' | 'credit_sale' | 'pay_later' | 'split';

export type CreditStatus =
  | 'active'
  | 'good_standing'
  | 'near_credit_limit'
  | 'over_limit'
  | 'overdue'
  | 'suspended';

export type CreditTerm = 'immediate' | '7d' | '14d' | '30d' | '45d' | '60d' | 'custom';

export type OverpaymentPolicy = 'cash_change' | 'store_credit' | 'advance_deposit';

export type RefundDestination =
  | 'cash'
  | 'bank_transfer'
  | 'pos_card'
  | 'store_credit'
  | 'apply_to_debt'
  | 'authorized_adjustment';

export type PaymentConfirmationStatus =
  | 'cash_collected'
  | 'recorded_unverified'
  | 'verified'
  | 'wallet_applied'
  | 'credit_authorized'
  | 'disputed'
  | 'reversed';

export interface BaseTenantRecord {
  id: string;
  tenantId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy?: string;
  version?: number;
  _syncStatus?: 'synced' | 'pending' | 'failed';
}

export interface PlatformUser {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  isSuperAdmin: boolean;
  status: 'active' | 'suspended';
  activeTenantId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserMembership {
  tenantId: string;
  tenantName: string;
  userId: string;
  role: RoleKey | string;
  status: 'active' | 'suspended';
  createdAt: string;
}

export interface Tenant {
  id: string;
  name: string;
  category: string;
  ownerId: string;
  status: 'active' | 'pending' | 'suspended';
  packageTier: PackageTier;
  baseCurrency: string;
  country?: string;
  timezone?: string;
  language?: string;
  dateFormat?: string;
  primaryColor?: string;
  accentColor?: string;
  logoUrl?: string;
  address?: string;
  phone?: string;
  email?: string;
  taxId?: string;
  allowNegativeStock?: boolean;
  supportAccessEnabled?: boolean;
  enabledModules?: string[];
  modulesCustomized?: boolean;
  invoicePrefix?: string;
  accountingLockDate?: string;
  monthlyExpenseBudget?: number;
  pipelineStages?: string[];
  overpaymentPolicy?: OverpaymentPolicy;
  defaultStoreCreditExpiryDays?: number;
  requireOnlineWalletVerification?: boolean;
  allowOfflineCashSales?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TenantMember {
  tenantId: string;
  userId: string;
  email?: string;
  displayName?: string;
  role: RoleKey | string;
  branchIds?: string[];
  permissions?: PermissionKey[];
  status: 'active' | 'invited' | 'suspended';
  inviteId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Branch extends BaseTenantRecord {
  name: string;
  code: string;
  address: string;
  city: string;
  country: string;
  phone: string;
  managerName: string;
  isDefault: boolean;
  status: 'active' | 'inactive';
}

export interface Warehouse extends BaseTenantRecord {
  name: string;
  branchId: string;
  location: string;
  capacityNote?: string;
  status: 'active' | 'inactive';
}

export type CustomerCategory =
  | 'Retail'
  | 'Wholesale'
  | 'VIP'
  | 'Corporate'
  | 'Regular'
  | 'Potential'
  | 'Inactive';

export interface Customer extends BaseTenantRecord {
  fullName: string;
  companyName?: string;
  phone: string;
  altPhone?: string;
  email?: string;
  country?: string;
  state?: string;
  city?: string;
  address?: string;
  postalCode?: string;
  category: CustomerCategory;
  source?: string;
  assignedSalesperson?: string;
  notes?: string;
  creditLimit: number;
  outstandingBalance: number;
  advanceBalance?: number;
  storeCreditBalance?: number;
  totalDebits?: number;
  totalCredits?: number;
  totalPayments?: number;
  overdueAmount?: number;
  creditStatus?: CreditStatus;
  creditEnabled?: boolean;
  paymentTerms?: CreditTerm;
  maxOverdueDays?: number;
  lastPaymentDate?: string;
  accountVersion?: number;
  loyaltyPoints: number;
  loyaltyTier?: 'Bronze' | 'Silver' | 'Gold' | 'Platinum';
  totalPurchases: number;
  purchaseCount: number;
  lastPurchaseDate?: string;
  birthday?: string;
  followUpDate?: string;
  status: 'active' | 'archived';
}

export interface CustomerNote extends BaseTenantRecord {
  customerId: string;
  authorName: string;
  type: 'note' | 'call' | 'email' | 'whatsapp' | 'complaint' | 'follow_up';
  content: string;
}

export interface Lead extends BaseTenantRecord {
  contactName: string;
  company?: string;
  phone: string;
  email?: string;
  country?: string;
  source: 'Website' | 'Social media' | 'Referral' | 'Advertisement' | 'Walk-in' | 'Telephone' | 'Email' | 'Exhibition' | 'Other';
  productInterest: string;
  estimatedValue: number;
  assignedSalesperson?: string;
  status: 'new' | 'contacted' | 'qualified' | 'converted' | 'disqualified';
  priority: 'low' | 'medium' | 'high';
  score: number;
  expectedClosingDate?: string;
  followUpDate?: string;
  notes?: string;
}

export type PipelineStage =
  | 'New Lead'
  | 'Contacted'
  | 'Interested'
  | 'Qualified'
  | 'Quotation Sent'
  | 'Negotiation'
  | 'Won'
  | 'Lost';

export interface Opportunity extends BaseTenantRecord {
  title: string;
  customerId?: string;
  customerName: string;
  leadId?: string;
  stage: PipelineStage | string;
  value: number;
  probability: number;
  expectedCloseDate: string;
  assignedSalesperson: string;
  followUpDate?: string;
  lostReason?: string;
  notes?: string;
  convertedSaleId?: string;
}

export interface ProductVariant {
  id: string;
  name: string;
  sku: string;
  size?: string;
  color?: string;
  priceDelta?: number;
  stock: number;
}

export interface Product extends BaseTenantRecord {
  name: string;
  sku: string;
  barcode: string;
  productCode?: string;
  imageUrl?: string;
  description?: string;
  brand?: string;
  category: string;
  unit: string;
  costPrice: number;
  retailPrice: number;
  wholesalePrice: number;
  specialPrice?: number;
  taxRate: number;
  taxInclusive?: boolean;
  reorderLevel: number;
  maxStock: number;
  currentStock: number;
  branchStock?: Record<string, number>;
  supplierId?: string;
  warehouseId?: string;
  batchNumber?: string;
  expiryDate?: string;
  variants?: ProductVariant[];
  status: 'active' | 'inactive' | 'archived';
}

export interface StockMovement extends BaseTenantRecord {
  productId: string;
  productName: string;
  branchId: string;
  warehouseId?: string;
  type: 'sale_out' | 'purchase_in' | 'return_in' | 'adjustment_in' | 'adjustment_out' | 'transfer_in' | 'transfer_out' | 'damaged' | 'expired';
  quantity: number;
  previousStock: number;
  newStock: number;
  unitCost: number;
  referenceType: 'sale' | 'purchase_order' | 'adjustment' | 'transfer' | 'online_order' | 'initial';
  referenceId: string;
  note?: string;
}

export interface StockTransfer extends BaseTenantRecord {
  productId: string;
  productName: string;
  fromBranchId: string;
  toBranchId: string;
  quantity: number;
  status: 'pending' | 'completed' | 'cancelled';
  authorizedBy: string;
  note?: string;
}

export interface Supplier extends BaseTenantRecord {
  name: string;
  company: string;
  contactPerson: string;
  phone: string;
  email?: string;
  address?: string;
  country?: string;
  taxId?: string;
  category: string;
  paymentTerms: string;
  outstandingBalance: number;
  totalSupplied: number;
  notes?: string;
  status: 'active' | 'inactive';
}

export interface PurchaseItem {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  unitCost: number;
  total: number;
}

export interface PurchaseOrder extends BaseTenantRecord {
  poNumber: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  items: PurchaseItem[];
  subtotal: number;
  taxTotal: number;
  total: number;
  amountPaid: number;
  status: 'requested' | 'approved' | 'ordered' | 'received' | 'returned' | 'cancelled';
  expectedDate?: string;
  receivedAt?: string;
  returnedAt?: string;
  returnReason?: string;
  notes?: string;
}

export interface SaleItem {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  discount: number;
  taxRate: number;
  taxAmount: number;
  lineTotal: number;
}

export interface PaymentBreakdown {
  method: PaymentMethodType;
  amount: number;
  reference?: string;
  customMethodName?: string;
  description?: string;
  paymentDate?: string;
  confirmationStatus?: PaymentConfirmationStatus;
}

export interface CustomerReceiptSnapshot {
  companyName?: string;
  phone?: string;
  email?: string;
  address?: string;
  category?: CustomerCategory;
  loyaltyTier?: 'Bronze' | 'Silver' | 'Gold' | 'Platinum';
  loyaltyPointsBefore?: number;
  loyaltyPointsAfter?: number;
  storeCreditBefore: number;
  storeCreditUsed: number;
  storeCreditAdded: number;
  storeCreditAfter: number;
  storeCreditExpiresAt?: string;
  advanceBefore: number;
  advanceUsed: number;
  advanceAdded: number;
  advanceAfter: number;
  advanceReceiptRefs?: string[];
  previousDebt: number;
  debtAdded: number;
  newDebt: number;
  creditLimit: number;
  availableCredit: number;
  overdueAmount: number;
  creditStatus: CreditStatus;
  totalDebits: number;
  totalCredits: number;
  totalPurchases: number;
  totalPayments: number;
}

export interface Sale extends BaseTenantRecord {
  branchId: string;
  registerId: string;
  shiftId?: string;
  invoiceNumber: string;
  documentType: 'receipt' | 'invoice' | 'quotation' | 'proforma';
  idempotencyKey: string;
  customerId?: string;
  customerName?: string;
  cashierId: string;
  cashierName: string;
  currency: string;
  exchangeRate: number;
  items: SaleItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  cogsTotal: number;
  amountPaid: number;
  balanceDue: number;
  refundedAmount?: number;
  paymentMethod: PaymentMethodType;
  paymentStatus?: 'paid' | 'partial' | 'unpaid' | 'overpaid';
  creditTerms?: CreditTerm;
  dueDate?: string;
  overpaymentAmount?: number;
  changeGiven?: number;
  storeCreditUsed?: number;
  advanceUsed?: number;
  creditApprovedBy?: string;
  creditOverrideReason?: string;
  payments: PaymentBreakdown[];
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  customerReceiptSnapshot?: CustomerReceiptSnapshot;
  notes?: string;
  status: SaleStatus;
}

export interface CashShift extends BaseTenantRecord {
  branchId: string;
  registerId: string;
  cashierId: string;
  cashierName: string;
  openingBalance: number;
  cashSalesTotal: number;
  otherSalesTotal: number;
  cashExpensesTotal: number;
  expectedClosingBalance: number;
  actualClosingBalance?: number;
  variance?: number;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt?: string;
  notes?: string;
}

export interface Account extends BaseTenantRecord {
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  balance: number;
  isSystem: boolean;
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
}

export interface JournalEntry extends BaseTenantRecord {
  entryNumber: string;
  date: string;
  description: string;
  sourceType:
    | 'sale'
    | 'refund'
    | 'purchase'
    | 'expense'
    | 'customer_payment'
    | 'supplier_payment'
    | 'advance_deposit'
    | 'advance_refund'
    | 'store_credit_issue'
    | 'store_credit_adjust'
    | 'payment_reversal'
    | 'manual'
    | 'reversal';
  sourceId: string;
  lines: JournalLine[];
  totalDebit: number;
  totalCredit: number;
  isReversal?: boolean;
  reversedEntryId?: string;
}

export type ExpenseCategory =
  | 'Rent'
  | 'Electricity'
  | 'Water'
  | 'Transportation'
  | 'Salaries'
  | 'Internet'
  | 'Marketing'
  | 'Repairs'
  | 'Maintenance'
  | 'Utilities'
  | 'Office supplies'
  | 'Other';

export interface Expense extends BaseTenantRecord {
  branchId: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  paymentAccount: 'cash' | 'bank';
  vendor?: string;
  date: string;
  receiptRef?: string;
}

export interface CustomerPayment extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  saleId?: string;
  amount: number;
  method: PaymentMethodType;
  reference?: string;
  note?: string;
}

export interface SupplierPayment extends BaseTenantRecord {
  supplierId: string;
  supplierName: string;
  purchaseOrderId?: string;
  amount: number;
  method: PaymentMethodType;
  reference?: string;
  note?: string;
}

export interface Employee extends BaseTenantRecord {
  employeeCode: string;
  fullName: string;
  phone: string;
  email: string;
  address?: string;
  department: string;
  jobTitle: string;
  role: RoleKey;
  branchId: string;
  hireDate: string;
  employmentStatus: 'active' | 'on_leave' | 'terminated';
  baseSalary: number;
  commissionRate: number;
  salesTarget: number;
  totalSalesGenerated: number;
  clockedIn?: boolean;
  lastClockIn?: string;
  lastClockOut?: string;
}

export interface LeaveRequest extends BaseTenantRecord {
  employeeId: string;
  employeeName: string;
  leaveType: 'annual' | 'sick' | 'personal' | 'unpaid';
  startDate: string;
  endDate: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
}

export interface LoyaltyTransaction extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  saleId?: string;
  type: 'earn' | 'redeem' | 'adjust' | 'reverse';
  points: number;
  description: string;
}

export interface OnlineOrder extends BaseTenantRecord {
  orderNumber: string;
  customerName: string;
  customerEmail?: string;
  customerPhone: string;
  deliveryAddress: string;
  branchId: string;
  items: SaleItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  couponCode?: string;
  paymentMethod: 'bank_transfer' | 'cash_on_delivery';
  paymentStatus: 'unpaid' | 'pending_verification' | 'verified_paid';
  deliveryStatus: 'pending' | 'packed' | 'shipped' | 'delivered' | 'cancelled';
  paymentReference?: string;
  linkedSaleId?: string;
}

export interface NotificationItem extends BaseTenantRecord {
  title: string;
  message: string;
  category: 'stock' | 'sales' | 'crm' | 'finance' | 'system' | 'order';
  severity: 'info' | 'warning' | 'error' | 'success';
  isRead: boolean;
  actionRoute?: string;
}

export interface AutomationRule extends BaseTenantRecord {
  name: string;
  trigger: 'low_stock' | 'pending_quotation' | 'overdue_payment' | 'birthday' | 'daily_summary' | 'sales_target';
  isEnabled: boolean;
  thresholdValue?: number;
  channel: 'in_app' | 'email_link' | 'whatsapp_link';
  lastRunAt?: string;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  tenantName?: string;
  subject: string;
  category?: string;
  description?: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  adminResponse?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  userId: string;
  userName?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  details?: string;
  deviceId?: string;
  createdAt: string;
}

export interface DeviceRegistration {
  id: string;
  userId: string;
  tenantId: string;
  deviceName: string;
  deviceType: 'desktop' | 'mobile' | 'tablet';
  browser: string;
  status: 'authorized' | 'revoked';
  lastActiveAt: string;
  lastSyncAt?: string;
}

export interface SyncOperation {
  id?: number;
  opId: string;
  idempotencyKey: string;
  tenantId: string;
  collection: string;
  docId: string;
  operation: 'set' | 'update' | 'delete';
  payload: Record<string, unknown>;
  status: 'pending' | 'syncing' | 'synced' | 'failed';
  retryCount: number;
  lastError?: string;
  deviceId: string;
  createdAt: string;
}

export interface Invitation {
  id: string;
  tenantId: string;
  tenantName: string;
  email: string;
  role: RoleKey;
  branchIds?: string[];
  status: 'pending' | 'accepted' | 'revoked';
  createdBy: string;
  createdAt: string;
  acceptedBy?: string;
}

// --- Advanced Payment, Credit, Advance, Store Credit & Reconciliation Collections ---

export interface CustomerAccount extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  totalDebits: number;
  totalCredits: number;
  totalPurchases: number;
  totalPayments: number;
  outstandingDebt: number;
  advanceBalance: number;
  storeCreditBalance: number;
  creditLimit: number;
  availableCredit: number;
  overdueAmount: number;
  creditStatus: CreditStatus;
  lastPaymentDate?: string;
  lastPurchaseDate?: string;
  balanceVersion: number;
}

export interface CustomerAccountTransaction extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  ledgerType: 'debt' | 'advance' | 'store_credit' | 'sale' | 'refund';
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
  transactionDate: string;
  idempotencyKey: string;
}

export interface CustomerCreditLimit extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  creditEnabled: boolean;
  creditLimit: number;
  paymentTerms: CreditTerm;
  customTermDays?: number;
  maxOverdueDays: number;
  creditStatus: CreditStatus;
  warningThresholdPct: number;
  lastReviewedAt?: string;
  lastReviewedBy?: string;
  notes?: string;
}

export interface CustomerAdvancePayment extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  receiptNumber: string;
  originalAmount: number;
  remainingAmount: number;
  usedAmount: number;
  refundedAmount: number;
  paymentMethod: PaymentMethodType;
  reference?: string;
  orderReference?: string;
  description?: string;
  depositDate: string;
  status: 'active' | 'partially_used' | 'fully_used' | 'refunded' | 'transferred';
  recordedBy: string;
  recordedByName: string;
  idempotencyKey: string;
}

export interface CustomerAdvanceAllocation extends BaseTenantRecord {
  advancePaymentId: string;
  customerId: string;
  saleId?: string;
  invoiceNumber?: string;
  targetOrderId?: string;
  allocationType: 'sale_redemption' | 'order_transfer' | 'deposit_refund';
  amount: number;
  allocatedDate: string;
  recordedBy: string;
  recordedByName: string;
  notes?: string;
  idempotencyKey: string;
}

export interface StoreCreditAccount extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  availableBalance: number;
  totalIssued: number;
  totalRedeemed: number;
  totalExpired: number;
  totalReversed: number;
  expiryDays?: number;
  expiresAt?: string;
  status: 'active' | 'frozen' | 'expired';
  balanceVersion: number;
}

export interface StoreCreditTransaction extends BaseTenantRecord {
  storeCreditAccountId: string;
  customerId: string;
  customerName: string;
  type:
    | 'issue_refund'
    | 'issue_promo'
    | 'issue_compensation'
    | 'issue_manual'
    | 'redeem'
    | 'expire'
    | 'reverse'
    | 'overpayment_credit';
  amount: number;
  balanceAfter: number;
  saleId?: string;
  refundId?: string;
  invoiceNumber?: string;
  reason: string;
  approvedBy?: string;
  expiresAt?: string;
  transactionDate: string;
  recordedBy: string;
  recordedByName: string;
  idempotencyKey: string;
}

export interface PaymentTransaction extends BaseTenantRecord {
  transactionNumber: string;
  sourceType: 'pos_sale' | 'debt_collection' | 'advance_deposit' | 'refund';
  sourceId: string;
  invoiceNumber?: string;
  branchId: string;
  cashierId: string;
  cashierName: string;
  customerId?: string;
  customerName?: string;
  totalPayable: number;
  totalAllocated: number;
  cashReceived: number;
  bankTransferReceived: number;
  posCardReceived: number;
  storeCreditUsed: number;
  advanceUsed: number;
  customerDebtCreated: number;
  overpaymentAmount: number;
  changeGiven: number;
  overpaymentPolicyApplied?: OverpaymentPolicy;
  paymentType: PaymentTypeOption;
  paymentStatus: 'paid' | 'partial' | 'unpaid' | 'overpaid';
  transactionDate: string;
  notes?: string;
  idempotencyKey: string;
}

export interface PaymentAllocation extends BaseTenantRecord {
  paymentTransactionId: string;
  saleId?: string;
  debtRecordId?: string;
  debtCollectionId?: string;
  customerId?: string;
  branchId: string;
  method: PaymentMethodType;
  customMethodName?: string;
  amount: number;
  reference?: string;
  description?: string;
  paymentDate: string;
  confirmationStatus: PaymentConfirmationStatus;
  recordedBy: string;
  recordedByName: string;
  reconciled: boolean;
  reconciledAt?: string;
  reconciledBy?: string;
  idempotencyKey: string;
}

export interface CustomPaymentMethod extends BaseTenantRecord {
  name: string;
  code: string;
  accountCode: string;
  requiresReference: boolean;
  isActive: boolean;
  description?: string;
}

export interface PaymentReferenceRecord extends BaseTenantRecord {
  paymentAllocationId: string;
  paymentTransactionId?: string;
  method: PaymentMethodType;
  referenceNumber: string;
  amount: number;
  customerId?: string;
  customerName?: string;
  cashierId: string;
  cashierName: string;
  branchId: string;
  verificationStatus: 'recorded_unverified' | 'verified' | 'disputed' | 'duplicate_flagged';
  verifiedBy?: string;
  verifiedAt?: string;
  notes?: string;
}

export interface CustomerDebtRecord extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  saleId: string;
  invoiceNumber: string;
  branchId: string;
  originalDebtAmount: number;
  amountPaid: number;
  remainingDebt: number;
  creditTerms: CreditTerm;
  dueDate: string;
  overdueDays: number;
  status: 'open' | 'partial' | 'paid' | 'overdue' | 'written_off';
  lastPaymentDate?: string;
}

export interface DebtCollectionInvoiceAllocation {
  debtRecordId: string;
  saleId: string;
  invoiceNumber: string;
  amount: number;
}

export interface DebtCollectionPaymentRow {
  method: PaymentMethodType;
  customMethodName?: string;
  amount: number;
  reference?: string;
}

export interface DebtCollection extends BaseTenantRecord {
  receiptNumber: string;
  customerId: string;
  customerName: string;
  branchId: string;
  totalCollected: number;
  allocationMode: 'selected_invoices' | 'oldest_first';
  allocatedInvoices: DebtCollectionInvoiceAllocation[];
  paymentRows: DebtCollectionPaymentRow[];
  collectionDate: string;
  recordedBy: string;
  recordedByName: string;
  notes?: string;
  idempotencyKey: string;
}

export interface RefundTransaction extends BaseTenantRecord {
  refundNumber: string;
  saleId: string;
  invoiceNumber: string;
  branchId: string;
  customerId?: string;
  customerName?: string;
  refundAmount: number;
  refundDestination: RefundDestination;
  reference?: string;
  reason: string;
  itemsReturnedCount: number;
  storeCreditTxId?: string;
  debtReducedAmount?: number;
  processedBy: string;
  processedByName: string;
  approvedBy?: string;
  refundDate: string;
  status: 'completed' | 'reversed';
  idempotencyKey: string;
}

export interface ReconciliationDiscrepancy {
  id: string;
  category:
    | 'unallocated_payment'
    | 'missing_reference'
    | 'duplicate_reference'
    | 'unverified_transfer'
    | 'overpayment'
    | 'unsettled_sale'
    | 'cashier_variance';
  severity: 'low' | 'medium' | 'high';
  referenceId: string;
  description: string;
  amount: number;
  resolved: boolean;
  resolvedBy?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface PaymentReconciliation extends BaseTenantRecord {
  branchId: string;
  reconciliationDate: string;
  periodStart: string;
  periodEnd: string;
  expectedTotal: number;
  recordedTotal: number;
  cashTotal: number;
  bankTransferTotal: number;
  posCardTotal: number;
  storeCreditTotal: number;
  advanceUsedTotal: number;
  creditDebtTotal: number;
  refundTotal: number;
  discrepancyCount: number;
  discrepancies: ReconciliationDiscrepancy[];
  status: 'open' | 'resolved';
  reconciledBy: string;
  reconciledByName: string;
}

export interface CreditApproval extends BaseTenantRecord {
  customerId: string;
  customerName: string;
  saleId?: string;
  invoiceNumber?: string;
  requestedDebtAmount: number;
  creditLimitAtTime: number;
  projectedTotalDebt: number;
  overLimitBy: number;
  approvalType: 'limit_override' | 'overdue_override' | 'advance_refund' | 'store_credit_adjustment';
  decision: 'approved' | 'rejected';
  reason: string;
  requestedBy: string;
  requestedByName: string;
  approvedBy: string;
  approvedByName: string;
  approvalDate: string;
}
