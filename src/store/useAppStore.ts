import { User } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { create } from 'zustand';
import { DEMO_TENANT_ID, SUPER_ADMIN_EMAIL } from '../constants/erp';
import { auth, db, isQuotaError } from '../database/firebase';
import { getOrCreateDeviceId, localDb } from '../offline/db';
import { DEMO_TENANT, ensureDemoWorkspaceSeeded } from '../services/demoSeed';
import { initializeDefaultBranch } from '../services/erpService';
import {
  getSyncStatusSummary,
  processSyncQueue,
  pullTenantFromCloud,
} from '../synchronization/syncEngine';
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
  CustomerPayment,
  CustomPaymentMethod,
  DebtCollection,
  Employee,
  Expense,
  JournalEntry,
  Lead,
  LeaveRequest,
  LoyaltyTransaction,
  NotificationItem,
  OnlineOrder,
  Opportunity,
  PackageTier,
  PaymentAllocation,
  PaymentReconciliation,
  PaymentReferenceRecord,
  PaymentTransaction,
  PlatformUser,
  Product,
  PurchaseOrder,
  RefundTransaction,
  RoleKey,
  Sale,
  StockMovement,
  StockTransfer,
  StoreCreditAccount,
  StoreCreditTransaction,
  Supplier,
  SupplierPayment,
  Tenant,
  TenantMember,
  UserMembership,
  Warehouse,
} from '../types/erp';
import { generateId } from '../utils/calculations';

interface AppState {
  authReady: boolean;
  firebaseUser: User | null;
  platformUser: PlatformUser | null;
  isDemoMode: boolean;
  theme: 'light' | 'dark';
  isOnline: boolean;
  isSyncing: boolean;
  pendingSyncCount: number;
  failedSyncCount: number;
  quotaExceeded: boolean;
  lastSyncAt: string | null;

  tenants: Tenant[];
  activeTenant: Tenant | null;
  activeMembership: TenantMember | null;
  activeBranchId: string; // 'all' or branchId

  // Active workspace collections
  branches: Branch[];
  warehouses: Warehouse[];
  customers: Customer[];
  customerAccounts: CustomerAccount[];
  customerAccountTransactions: CustomerAccountTransaction[];
  customerCreditLimits: CustomerCreditLimit[];
  customerAdvancePayments: CustomerAdvancePayment[];
  customerAdvanceAllocations: CustomerAdvanceAllocation[];
  storeCreditAccounts: StoreCreditAccount[];
  storeCreditTransactions: StoreCreditTransaction[];
  paymentTransactions: PaymentTransaction[];
  paymentAllocations: PaymentAllocation[];
  paymentMethods: CustomPaymentMethod[];
  paymentReferences: PaymentReferenceRecord[];
  customerDebtRecords: CustomerDebtRecord[];
  debtCollections: DebtCollection[];
  refundTransactions: RefundTransaction[];
  paymentReconciliations: PaymentReconciliation[];
  creditApprovals: CreditApproval[];
  leads: Lead[];
  opportunities: Opportunity[];
  products: Product[];
  stockMovements: StockMovement[];
  stockTransfers: StockTransfer[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  sales: Sale[];
  cashShifts: CashShift[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  expenses: Expense[];
  customerPayments: CustomerPayment[];
  supplierPayments: SupplierPayment[];
  employees: Employee[];
  leaveRequests: LeaveRequest[];
  loyaltyTransactions: LoyaltyTransaction[];
  onlineOrders: OnlineOrder[];
  notifications: NotificationItem[];
  automationRules: AutomationRule[];
  auditLogs: AuditLog[];

  setTheme: (theme: 'light' | 'dark') => void;
  setOnline: (online: boolean) => void;
  setActiveBranchId: (branchId: string) => void;
  initAuthSession: (user: User | null) => Promise<void>;
  enterDemoMode: () => Promise<void>;
  exitDemoMode: () => Promise<void>;
  switchTenant: (tenantId: string) => Promise<void>;
  createBusinessTenant: (params: {
    name: string;
    category: string;
    baseCurrency: string;
    country: string;
    timezone: string;
    packageTier: PackageTier;
    address?: string;
    phone?: string;
    email?: string;
    logoUrl?: string;
    primaryColor?: string;
    enabledModules?: string[];
  }) => Promise<Tenant>;
  joinBusinessByInvite: (inviteId: string) => Promise<void>;
  refreshWorkspaceData: () => Promise<void>;
  runSyncNow: (pullAfterPush?: boolean) => Promise<void>;
}

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem('sf360_theme');
  if (saved === 'dark' || saved === 'light') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyThemeToDom(theme: 'light' | 'dark') {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  window.localStorage.setItem('sf360_theme', theme);
}

const initialTheme = getInitialTheme();
applyThemeToDom(initialTheme);

export const useAppStore = create<AppState>((set, get) => ({
  authReady: false,
  firebaseUser: null,
  platformUser: null,
  isDemoMode: false,
  theme: initialTheme,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isSyncing: false,
  pendingSyncCount: 0,
  failedSyncCount: 0,
  quotaExceeded: false,
  lastSyncAt: null,

  tenants: [],
  activeTenant: null,
  activeMembership: null,
  activeBranchId: 'all',

  branches: [],
  warehouses: [],
  customers: [],
  customerAccounts: [],
  customerAccountTransactions: [],
  customerCreditLimits: [],
  customerAdvancePayments: [],
  customerAdvanceAllocations: [],
  storeCreditAccounts: [],
  storeCreditTransactions: [],
  paymentTransactions: [],
  paymentAllocations: [],
  paymentMethods: [],
  paymentReferences: [],
  customerDebtRecords: [],
  debtCollections: [],
  refundTransactions: [],
  paymentReconciliations: [],
  creditApprovals: [],
  leads: [],
  opportunities: [],
  products: [],
  stockMovements: [],
  stockTransfers: [],
  suppliers: [],
  purchaseOrders: [],
  sales: [],
  cashShifts: [],
  accounts: [],
  journalEntries: [],
  expenses: [],
  customerPayments: [],
  supplierPayments: [],
  employees: [],
  leaveRequests: [],
  loyaltyTransactions: [],
  onlineOrders: [],
  notifications: [],
  automationRules: [],
  auditLogs: [],

  setTheme: (theme) => {
    applyThemeToDom(theme);
    set({ theme });
  },

  setOnline: (isOnline) => {
    set({ isOnline });
    const tenant = get().activeTenant;
    if (isOnline && tenant && tenant.id !== DEMO_TENANT_ID) {
      get().runSyncNow(false);
    }
  },

  setActiveBranchId: (activeBranchId) => set({ activeBranchId }),

  initAuthSession: async (user) => {
    if (!user) {
      // Check if user explicitly selected demo mode previously
      const wasDemo = typeof window !== 'undefined' && window.localStorage.getItem('sf360_demo') === '1';
      if (wasDemo) {
        await get().enterDemoMode();
        set({ authReady: true, firebaseUser: null, platformUser: null });
        return;
      }
      set({
        authReady: true,
        firebaseUser: null,
        platformUser: null,
        activeTenant: null,
        activeMembership: null,
        tenants: [],
      });
      return;
    }

    const now = new Date().toISOString();
    const isSuper = user.email === SUPER_ADMIN_EMAIL && user.emailVerified;
    let pUser: PlatformUser = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || user.email?.split('@')[0] || 'User',
      photoUrl: user.photoURL || undefined,
      isSuperAdmin: false,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    try {
      const userRef = doc(db, 'platformUsers', user.uid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        pUser = userSnap.data() as PlatformUser;
      } else {
        await setDoc(userRef, pUser);
      }
    } catch (err) {
      console.warn('Offline or Firestore profile read fallback:', err);
    }

    if (isSuper) {
      pUser = { ...pUser, isSuperAdmin: true };
    }

    // Load user's tenant memberships
    const loadedTenants: Tenant[] = [];
    try {
      if (user.emailVerified) {
        const memSnap = await getDocs(
          query(collection(db, 'platformUsers', user.uid, 'memberships'), limit(50))
        );
        for (const mDoc of memSnap.docs) {
          const m = mDoc.data() as UserMembership;
          try {
            const tSnap = await getDoc(doc(db, 'tenants', m.tenantId));
            if (tSnap.exists()) {
              const t = tSnap.data() as Tenant;
              loadedTenants.push(t);
              await localDb.tenants.put(t);
            }
          } catch {
            const cachedT = await localDb.tenants.get(m.tenantId);
            if (cachedT) loadedTenants.push(cachedT);
          }
        }
      }
    } catch (err) {
      if (!isQuotaError(err)) {
        const cached = await localDb.tenants.where('ownerId').equals(user.uid).toArray();
        loadedTenants.push(...cached);
      }
    }

    // Also include any locally cached non-demo tenants owned by this user
    const localTenants = await localDb.tenants.where('ownerId').equals(user.uid).toArray();
    for (const lt of localTenants) {
      if (!loadedTenants.some((t) => t.id === lt.id)) {
        loadedTenants.push(lt);
      }
    }

    // Register current device locally
    await localDb.devices.put({
      id: getOrCreateDeviceId(),
      userId: user.uid,
      tenantId: loadedTenants[0]?.id || 'platform',
      deviceName: typeof navigator !== 'undefined' ? navigator.platform || 'Web Terminal' : 'Web Terminal',
      deviceType:
        typeof window !== 'undefined' && window.innerWidth < 768
          ? 'mobile'
          : typeof window !== 'undefined' && window.innerWidth < 1024
            ? 'tablet'
            : 'desktop',
      browser: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 60) : 'Browser',
      status: 'authorized',
      lastActiveAt: now,
    });

    const preferredId = pUser.activeTenantId || loadedTenants[0]?.id;
    const chosenTenant = loadedTenants.find((t) => t.id === preferredId) || loadedTenants[0] || null;

    set({
      authReady: true,
      firebaseUser: user,
      platformUser: pUser,
      isDemoMode: false,
      tenants: loadedTenants,
      activeTenant: chosenTenant,
    });

    if (chosenTenant) {
      await get().switchTenant(chosenTenant.id);
    }
  },

  enterDemoMode: async () => {
    if (typeof window !== 'undefined') window.localStorage.setItem('sf360_demo', '1');
    await ensureDemoWorkspaceSeeded();
    const demoMembership: TenantMember = {
      tenantId: DEMO_TENANT_ID,
      userId: 'demo_owner',
      email: 'demo@salesflow360.example',
      displayName: 'Demo Business Owner',
      role: 'business_owner',
      status: 'active',
      createdAt: DEMO_TENANT.createdAt,
      updatedAt: new Date().toISOString(),
    };
    set({
      isDemoMode: true,
      activeTenant: DEMO_TENANT,
      activeMembership: demoMembership,
      tenants: [DEMO_TENANT],
      activeBranchId: 'all',
    });
    await get().refreshWorkspaceData();
  },

  exitDemoMode: async () => {
    if (typeof window !== 'undefined') window.localStorage.removeItem('sf360_demo');
    const user = get().firebaseUser;
    if (user) {
      await get().initAuthSession(user);
    } else {
      set({
        isDemoMode: false,
        activeTenant: null,
        activeMembership: null,
        tenants: [],
      });
    }
  },

  switchTenant: async (tenantId) => {
    const { tenants, firebaseUser } = get();
    const target = tenants.find((t) => t.id === tenantId) || (await localDb.tenants.get(tenantId));
    if (!target) return;

    let membership: TenantMember = {
      tenantId: target.id,
      userId: firebaseUser?.uid || 'local_user',
      email: firebaseUser?.email || '',
      displayName: firebaseUser?.displayName || 'Owner',
      role: target.ownerId === firebaseUser?.uid ? 'business_owner' : 'read_only',
      status: 'active',
      createdAt: target.createdAt,
      updatedAt: new Date().toISOString(),
    };

    if (firebaseUser && target.id !== DEMO_TENANT_ID) {
      try {
        const memSnap = await getDoc(doc(db, 'tenants', target.id, 'members', firebaseUser.uid));
        if (memSnap.exists()) {
          membership = memSnap.data() as TenantMember;
        }
      } catch {
        // Fallback to cached local membership
        const cachedMem = await localDb.members.get(`${target.id}_${firebaseUser.uid}`);
        if (cachedMem) membership = cachedMem;
      }
      await localDb.members.put({ ...membership, id: `${target.id}_${membership.userId}` });
    }

    set({
      activeTenant: target,
      activeMembership: membership,
      activeBranchId:
        membership.branchIds && membership.branchIds.length === 1 ? membership.branchIds[0] : 'all',
      isDemoMode: target.id === DEMO_TENANT_ID,
    });

    await get().refreshWorkspaceData();
    if (target.id !== DEMO_TENANT_ID && get().isOnline) {
      await get().runSyncNow(true);
    }
  },

  createBusinessTenant: async (params) => {
    const user = auth.currentUser || get().firebaseUser;
    if (!user) throw new Error('You must sign in before creating a business workspace.');
    const now = new Date().toISOString();
    const tenantId = generateId('biz');

    const tenant: Tenant = {
      id: tenantId,
      name: params.name.trim(),
      category: params.category,
      ownerId: user.uid,
      status: 'active',
      packageTier: params.packageTier,
      baseCurrency: params.baseCurrency,
      country: params.country,
      timezone: params.timezone,
      language: 'en',
      dateFormat: 'YYYY-MM-DD',
      primaryColor: params.primaryColor || '#246BFD',
      accentColor: '#15B88A',
      logoUrl: params.logoUrl || undefined,
      address: params.address || undefined,
      phone: params.phone || undefined,
      email: params.email || user.email || undefined,
      allowNegativeStock: false,
      supportAccessEnabled: false,
      enabledModules: params.enabledModules,
      invoicePrefix: 'INV',
      createdAt: now,
      updatedAt: now,
    };

    const member: TenantMember = {
      tenantId,
      userId: user.uid,
      email: user.email || '',
      displayName: user.displayName || user.email?.split('@')[0] || 'Owner',
      role: 'business_owner',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    const userMem: UserMembership = {
      tenantId,
      tenantName: tenant.name,
      userId: user.uid,
      role: 'business_owner',
      status: 'active',
      createdAt: now,
    };

    await localDb.tenants.put(tenant);
    await localDb.members.put({ ...member, id: `${tenantId}_${user.uid}` });

    if (user.emailVerified && navigator.onLine) {
      await setDoc(doc(db, 'tenants', tenantId), tenant);
      await setDoc(doc(db, 'tenants', tenantId, 'members', user.uid), member);
      await setDoc(doc(db, 'platformUsers', user.uid, 'memberships', tenantId), userMem);
    }

    await initializeDefaultBranch(tenantId, user.uid, params.country, params.country);

    const updatedTenants = [...get().tenants, tenant];
    set({
      tenants: updatedTenants,
      activeTenant: tenant,
      activeMembership: member,
      isDemoMode: false,
    });
    if (typeof window !== 'undefined') window.localStorage.removeItem('sf360_demo');
    await get().refreshWorkspaceData();
    if (navigator.onLine && user.emailVerified) {
      await get().runSyncNow(false);
    }
    return tenant;
  },

  joinBusinessByInvite: async (inviteId) => {
    const user = auth.currentUser || get().firebaseUser;
    if (!user || !user.emailVerified) {
      throw new Error('Verified account required to accept an invitation.');
    }
    const invRef = doc(db, 'invitations', inviteId.trim());
    const invSnap = await getDoc(invRef);
    if (!invSnap.exists()) throw new Error('Invitation code not found.');
    const inv = invSnap.data() as {
      id: string;
      tenantId: string;
      tenantName: string;
      email: string;
      role: RoleKey;
      branchIds?: string[];
      status: string;
    };
    if (inv.status !== 'pending') throw new Error('This invitation has already been used or revoked.');
    if (inv.email.toLowerCase() !== (user.email || '').toLowerCase()) {
      throw new Error(`This invitation is issued to ${inv.email}.`);
    }

    const now = new Date().toISOString();
    const member: TenantMember = {
      tenantId: inv.tenantId,
      userId: user.uid,
      email: user.email || '',
      displayName: user.displayName || user.email?.split('@')[0] || 'Team Member',
      role: inv.role,
      branchIds: inv.branchIds || [],
      inviteId: inv.id,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    await setDoc(doc(db, 'tenants', inv.tenantId, 'members', user.uid), member);
    await setDoc(doc(db, 'platformUsers', user.uid, 'memberships', inv.tenantId), {
      tenantId: inv.tenantId,
      tenantName: inv.tenantName,
      userId: user.uid,
      role: inv.role,
      status: 'active',
      createdAt: now,
    });
    await setDoc(invRef, { ...inv, status: 'accepted', acceptedBy: user.uid });
    await get().initAuthSession(user);
  },

  refreshWorkspaceData: async () => {
    const tenant = get().activeTenant;
    if (!tenant) return;
    const tid = tenant.id;

    const [
      branches,
      warehouses,
      customers,
      customerAccounts,
      customerAccountTransactions,
      customerCreditLimits,
      customerAdvancePayments,
      customerAdvanceAllocations,
      storeCreditAccounts,
      storeCreditTransactions,
      paymentTransactions,
      paymentAllocations,
      paymentMethods,
      paymentReferences,
      customerDebtRecords,
      debtCollections,
      refundTransactions,
      paymentReconciliations,
      creditApprovals,
      leads,
      opportunities,
      products,
      stockMovements,
      stockTransfers,
      suppliers,
      purchaseOrders,
      sales,
      cashShifts,
      accounts,
      journalEntries,
      expenses,
      customerPayments,
      supplierPayments,
      employees,
      leaveRequests,
      loyaltyTransactions,
      onlineOrders,
      notifications,
      automationRules,
      auditLogs,
      syncSummary,
    ] = await Promise.all([
      localDb.branches.where('tenantId').equals(tid).toArray(),
      localDb.warehouses.where('tenantId').equals(tid).toArray(),
      localDb.customers.where('tenantId').equals(tid).toArray(),
      localDb.customerAccounts.where('tenantId').equals(tid).toArray(),
      localDb.customerAccountTransactions.where('tenantId').equals(tid).toArray(),
      localDb.customerCreditLimits.where('tenantId').equals(tid).toArray(),
      localDb.customerAdvancePayments.where('tenantId').equals(tid).toArray(),
      localDb.customerAdvanceAllocations.where('tenantId').equals(tid).toArray(),
      localDb.storeCreditAccounts.where('tenantId').equals(tid).toArray(),
      localDb.storeCreditTransactions.where('tenantId').equals(tid).toArray(),
      localDb.paymentTransactions.where('tenantId').equals(tid).toArray(),
      localDb.paymentAllocations.where('tenantId').equals(tid).toArray(),
      localDb.paymentMethods.where('tenantId').equals(tid).toArray(),
      localDb.paymentReferences.where('tenantId').equals(tid).toArray(),
      localDb.customerDebtRecords.where('tenantId').equals(tid).toArray(),
      localDb.debtCollections.where('tenantId').equals(tid).toArray(),
      localDb.refundTransactions.where('tenantId').equals(tid).toArray(),
      localDb.paymentReconciliations.where('tenantId').equals(tid).toArray(),
      localDb.creditApprovals.where('tenantId').equals(tid).toArray(),
      localDb.leads.where('tenantId').equals(tid).toArray(),
      localDb.opportunities.where('tenantId').equals(tid).toArray(),
      localDb.products.where('tenantId').equals(tid).toArray(),
      localDb.stockMovements.where('tenantId').equals(tid).reverse().sortBy('createdAt'),
      localDb.stockTransfers.where('tenantId').equals(tid).toArray(),
      localDb.suppliers.where('tenantId').equals(tid).toArray(),
      localDb.purchaseOrders.where('tenantId').equals(tid).toArray(),
      localDb.sales.where('tenantId').equals(tid).toArray(),
      localDb.cashShifts.where('tenantId').equals(tid).toArray(),
      localDb.accounts.where('tenantId').equals(tid).toArray(),
      localDb.journalEntries.where('tenantId').equals(tid).toArray(),
      localDb.expenses.where('tenantId').equals(tid).toArray(),
      localDb.customerPayments.where('tenantId').equals(tid).toArray(),
      localDb.supplierPayments.where('tenantId').equals(tid).toArray(),
      localDb.employees.where('tenantId').equals(tid).toArray(),
      localDb.leaveRequests.where('tenantId').equals(tid).toArray(),
      localDb.loyaltyTransactions.where('tenantId').equals(tid).toArray(),
      localDb.onlineOrders.where('tenantId').equals(tid).toArray(),
      localDb.notifications.where('tenantId').equals(tid).toArray(),
      localDb.automationRules.where('tenantId').equals(tid).toArray(),
      localDb.auditLogs.where('tenantId').equals(tid).toArray(),
      getSyncStatusSummary(tid),
    ]);

    sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    journalEntries.sort((a, b) => b.date.localeCompare(a.date));
    auditLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    accounts.sort((a, b) => a.code.localeCompare(b.code));
    customerAccountTransactions.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
    paymentTransactions.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
    debtCollections.sort((a, b) => b.collectionDate.localeCompare(a.collectionDate));
    refundTransactions.sort((a, b) => b.refundDate.localeCompare(a.refundDate));
    storeCreditTransactions.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));

    set({
      branches,
      warehouses,
      customers,
      customerAccounts,
      customerAccountTransactions,
      customerCreditLimits,
      customerAdvancePayments,
      customerAdvanceAllocations,
      storeCreditAccounts,
      storeCreditTransactions,
      paymentTransactions,
      paymentAllocations,
      paymentMethods,
      paymentReferences,
      customerDebtRecords,
      debtCollections,
      refundTransactions,
      paymentReconciliations,
      creditApprovals,
      leads,
      opportunities,
      products,
      stockMovements,
      stockTransfers,
      suppliers,
      purchaseOrders,
      sales,
      cashShifts,
      accounts,
      journalEntries,
      expenses,
      customerPayments,
      supplierPayments,
      employees,
      leaveRequests,
      loyaltyTransactions,
      onlineOrders,
      notifications,
      automationRules,
      auditLogs,
      pendingSyncCount: syncSummary.pendingCount,
      failedSyncCount: syncSummary.failedCount,
      quotaExceeded: syncSummary.quotaExceeded,
      lastSyncAt: syncSummary.lastSyncAt,
    });
  },

  runSyncNow: async (pullAfterPush = true) => {
    const tenant = get().activeTenant;
    if (!tenant || tenant.id === DEMO_TENANT_ID) return;
    if (get().isSyncing) return;

    set({ isSyncing: true });
    try {
      await processSyncQueue(tenant.id);
      if (pullAfterPush) {
        // Do not pull remote snapshots over local data while any writes remain
        // pending or failed. The user can retry sync without risking local edits.
        const syncStatus = await getSyncStatusSummary(tenant.id);
        if (syncStatus.pendingCount === 0 && syncStatus.failedCount === 0 && !syncStatus.quotaExceeded) {
          await pullTenantFromCloud(tenant.id);
        }
      }
      await get().refreshWorkspaceData();
    } finally {
      set({ isSyncing: false });
    }
  },
}));
