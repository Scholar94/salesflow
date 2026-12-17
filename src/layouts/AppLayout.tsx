import React, { useMemo, useState } from 'react';
import { signOut } from 'firebase/auth';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Building,
  Calculator,
  ChevronDown,
  CreditCard,
  Crown,
  DatabaseBackup,
  FileText,
  GitBranch,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  Sun,
  Truck,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { NavLink, useNavigate } from 'react-router-dom';
import { OfflineIndicator, PWAInstallButton } from '../components/PWAComponents';
import { ALL_APP_MODULES, DEMO_TENANT_ID, ROLE_DEFINITIONS } from '../constants/erp';
import { auth } from '../database/firebase';
import { resetDemoWorkspace } from '../services/demoSeed';
import { saveTenantEntity } from '../services/erpService';
import { useAppStore } from '../store/useAppStore';
import { RoleKey } from '../types/erp';
import { canAccessModule, formatCurrency } from '../utils/calculations';

interface NavSection {
  title: string;
  items: { moduleKey: string; label: string; to: string; icon: React.FC<{ className?: string }> }[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Overview',
    items: [{ moduleKey: 'dashboard', label: 'Dashboard', to: '/', icon: LayoutDashboard }],
  },
  {
    title: 'Sales & POS',
    items: [
      { moduleKey: 'pos', label: 'POS Terminal', to: '/pos', icon: ShoppingCart },
      { moduleKey: 'sales', label: 'Sales & Invoices', to: '/sales', icon: FileText },
      { moduleKey: 'storefront', label: 'Online Storefront', to: '/storefront', icon: Store },
    ],
  },
  {
    title: 'CRM & Growth',
    items: [
      { moduleKey: 'crm', label: 'Customers', to: '/crm', icon: Users },
      { moduleKey: 'leads', label: 'Leads', to: '/leads', icon: UserPlus },
      { moduleKey: 'pipeline', label: 'Sales Pipeline', to: '/pipeline', icon: GitBranch },
      { moduleKey: 'loyalty', label: 'Loyalty & Rewards', to: '/loyalty', icon: Award },
    ],
  },
  {
    title: 'Inventory & Supply',
    items: [
      { moduleKey: 'products', label: 'Products & Catalog', to: '/products', icon: Package },
      { moduleKey: 'inventory', label: 'Inventory & Stock', to: '/inventory', icon: Warehouse },
      { moduleKey: 'suppliers', label: 'Suppliers', to: '/suppliers', icon: Truck },
      { moduleKey: 'purchases', label: 'Purchasing & GRN', to: '/purchases', icon: ShoppingBag },
    ],
  },
  {
    title: 'Finance & Teams',
    items: [
      { moduleKey: 'finance', label: 'Finance & Cashbook', to: '/finance', icon: Wallet },
      { moduleKey: 'customer_accounts', label: 'Customer Accounts', to: '/customer-accounts', icon: Users },
      { moduleKey: 'payments', label: 'Payments & Analytics', to: '/payments', icon: CreditCard },
      { moduleKey: 'reconciliation', label: 'Reconciliation', to: '/reconciliation', icon: RefreshCw },
      { moduleKey: 'accounting', label: 'Accounting & Ledger', to: '/accounting', icon: Calculator },
      { moduleKey: 'employees', label: 'Employees & HR', to: '/employees', icon: UserCheck },
      { moduleKey: 'branches', label: 'Branches', to: '/branches', icon: Building },
    ],
  },
  {
    title: 'Intelligence & System',
    items: [
      { moduleKey: 'reports', label: 'Reports & Exports', to: '/reports', icon: BarChart3 },
      { moduleKey: 'analytics', label: 'Smart Analytics', to: '/analytics', icon: Activity },
      { moduleKey: 'automations', label: 'Automations', to: '/automations', icon: Zap },
      { moduleKey: 'backup', label: 'Backup & Restore', to: '/backup', icon: DatabaseBackup },
      { moduleKey: 'audit', label: 'Audit & Diagnostics', to: '/audit', icon: BookOpen },
      { moduleKey: 'settings', label: 'Settings', to: '/settings', icon: Settings },
      { moduleKey: 'help', label: 'Help & Support', to: '/help', icon: HelpCircle },
    ],
  },
];

export const AppLayout: React.FC<{
  children: React.ReactNode;
  onRequestNewBusiness: () => void;
}> = ({ children, onRequestNewBusiness }) => {
  const {
    platformUser,
    activeTenant,
    activeMembership,
    tenants,
    branches,
    activeBranchId,
    setActiveBranchId,
    switchTenant,
    isDemoMode,
    exitDemoMode,
    refreshWorkspaceData,
    theme,
    setTheme,
    isOnline,
    isSyncing,
    pendingSyncCount,
    failedSyncCount,
    quotaExceeded,
    runSyncNow,
    notifications,
    products,
    customers,
    sales,
  } = useAppStore();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const navigate = useNavigate();

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { products: [], customers: [], sales: [] };
    return {
      products: products
        .filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode.includes(q))
        .slice(0, 4),
      customers: customers
        .filter((c) => c.fullName.toLowerCase().includes(q) || c.phone.includes(q))
        .slice(0, 4),
      sales: sales
        .filter((s) => s.invoiceNumber.toLowerCase().includes(q) || (s.customerName || '').toLowerCase().includes(q))
        .slice(0, 4),
    };
  }, [searchQuery, products, customers, sales]);

  const handleMarkAllRead = async () => {
    for (const n of notifications.filter((x) => !x.isRead)) {
      await saveTenantEntity('notifications', { ...n, isRead: true }, 'set');
    }
    await refreshWorkspaceData();
  };

  const handleResetDemo = async () => {
    await resetDemoWorkspace();
    await refreshWorkspaceData();
  };

  const roleLabel =
    ROLE_DEFINITIONS[(activeMembership?.role as RoleKey) || 'business_owner']?.label ||
    activeMembership?.role ||
    'Member';

  const allowedModules = useMemo(() => {
    if (activeTenant?.modulesCustomized && activeTenant.enabledModules?.length) {
      return new Set<string>([...activeTenant.enabledModules, 'dashboard', 'settings', 'help']);
    }
    return new Set<string>(ALL_APP_MODULES);
  }, [activeTenant]);

  const roleKey = (activeMembership?.role as RoleKey) || 'business_owner';
  const isBranchScopedRole = Boolean(
    ROLE_DEFINITIONS[roleKey]?.branchScoped && activeMembership?.branchIds && activeMembership.branchIds.length > 0
  );
  const visibleBranches = useMemo(() => {
    if (!isBranchScopedRole) return branches;
    const allowedIds = new Set(activeMembership?.branchIds || []);
    return branches.filter((b) => allowedIds.has(b.id));
  }, [branches, isBranchScopedRole, activeMembership?.branchIds]);

  const visibleSections = useMemo(
    () =>
      NAV_SECTIONS.map((sec) => ({
        ...sec,
        items: sec.items.filter(
          (item) =>
            allowedModules.has(item.moduleKey) &&
            canAccessModule(item.moduleKey, activeMembership?.role, activeMembership?.permissions)
        ),
      })).filter((sec) => sec.items.length > 0),
    [allowedModules, activeMembership?.role, activeMembership?.permissions]
  );

  return (
    <div className="min-h-screen flex bg-[#F3F6FA] dark:bg-[#101827] text-[#10213D] dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#10213D] text-slate-200 flex flex-col border-r border-slate-800 transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="SALESFLOW 360" className="w-8 h-8 rounded-lg shrink-0" />
            <span className="font-display font-bold text-base tracking-tight text-white truncate">
              SALESFLOW 360
            </span>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-slate-300 hover:text-white"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Business Switcher */}
        <div className="p-3 border-b border-white/10 space-y-2 shrink-0">
          <label className="block text-[11px] font-medium text-slate-400 px-1">
            Active Business Workspace
          </label>
          <div className="flex items-center gap-1.5">
            <select
              value={activeTenant?.id || ''}
              onChange={(e) => switchTenant(e.target.value)}
              className="flex-1 min-w-0 bg-white/10 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white focus:outline-none"
            >
              {tenants.map((t) => (
                <option key={t.id} value={t.id} className="text-slate-900">
                  {t.name}
                </option>
              ))}
            </select>
            {!isDemoMode && (
              <button
                onClick={onRequestNewBusiness}
                title="Create or Join Another Business"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
          </div>
          {visibleBranches.length > 0 && (
            <select
              value={isBranchScopedRole && activeBranchId === 'all' ? visibleBranches[0]?.id || 'all' : activeBranchId}
              onChange={(e) => setActiveBranchId(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              {!isBranchScopedRole && (
                <option value="all" className="text-slate-900">
                  All Branches (Consolidated)
                </option>
              )}
              {visibleBranches.map((b) => (
                <option key={b.id} value={b.id} className="text-slate-900">
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {platformUser?.isSuperAdmin && (
            <div>
              <div className="px-2.5 mb-1.5 text-[11px] font-medium text-amber-300">
                Platform Administration
              </div>
              <NavLink
                to="/super-admin"
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-[#246BFD] text-white'
                      : 'text-amber-200 hover:bg-white/10'
                  }`
                }
              >
                <Crown className="w-4 h-4 shrink-0" />
                <span>Super Admin Console</span>
              </NavLink>
            </div>
          )}

          {visibleSections.map((sec) => (
            <div key={sec.title}>
              <div className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-400">
                {sec.title}
              </div>
              <div className="space-y-0.5">
                {sec.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setSidebarOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-[#246BFD] text-white'
                            : 'text-slate-300 hover:bg-white/10 hover:text-white'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-white/10 shrink-0">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {activeMembership?.displayName || platformUser?.displayName || 'Demo User'}
              </div>
              <div className="text-[11px] text-slate-400 truncate">{roleLabel}</div>
            </div>
            <button
              onClick={() => (isDemoMode ? exitDemoMode() : signOut(auth))}
              title={isDemoMode ? 'Exit Demo Mode' : 'Sign Out'}
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <button
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors w-44 sm:w-72 text-left"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Search products, customers, invoices...</span>
            </button>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <PWAInstallButton compact />

            {canAccessModule('pos', activeMembership?.role, activeMembership?.permissions) && (
              <button
                onClick={() => navigate('/pos')}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-[#15B88A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 transition-colors whitespace-nowrap shrink-0"
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                Quick POS
              </button>
            )}

            {!isDemoMode && (
              <button
                onClick={() => runSyncNow(true)}
                disabled={!isOnline || isSyncing}
                title={
                  isOnline
                    ? `Sync now (${pendingSyncCount} pending, ${failedSyncCount} failed)`
                    : 'Offline — changes saved locally'
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {isOnline ? (
                  <Wifi className="w-3.5 h-3.5 text-[#15B88A]" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 text-amber-500" />
                )}
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden md:inline font-mono tabular-nums">
                  {pendingSyncCount > 0 ? `${pendingSyncCount} queued` : isOnline ? 'Synced' : 'Offline'}
                </span>
              </button>
            )}

            <div className="relative">
              <button
                onClick={() => setNotifOpen(!notifOpen)}
                className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-[#DC3545] text-white text-[10px] font-bold flex items-center justify-center px-1">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl z-50 p-4">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-bold">Notifications ({unreadCount} unread)</span>
                    <button
                      onClick={handleMarkAllRead}
                      className="text-xs text-[#246BFD] hover:underline"
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="mt-2 max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500">No notifications yet.</p>
                    ) : (
                      notifications.slice(0, 8).map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            setNotifOpen(false);
                            if (n.actionRoute) navigate(n.actionRoute);
                          }}
                          className={`w-full text-left py-2.5 px-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                            n.isRead ? 'opacity-60' : ''
                          }`}
                        >
                          <div className="text-xs font-semibold">{n.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {n.message}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Demo Mode & Quota Banners */}
        {isDemoMode && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 no-print">
            <span>
              <strong>Demonstration Mode</strong> · Sample retail business isolated from production financial records.
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-medium"
              >
                <RotateCcw className="w-3 h-3" /> Reset Demo Data
              </button>
              <button
                onClick={exitDemoMode}
                className="px-2.5 py-1 rounded bg-[#10213D] text-white font-medium"
              >
                Exit Demo & Sign In
              </button>
            </div>
          </div>
        )}

        {quotaExceeded && (
          <div className="bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-red-800 dark:text-red-200 no-print">
            <span>
              Cloud free-tier daily quota reached. Pending transactions are safely preserved locally.
            </span>
            <button
              onClick={() => navigate('/backup')}
              className="px-2.5 py-1 rounded bg-red-700 text-white font-medium"
            >
              Export Local Backup
            </button>
          </div>
        )}

        {/* Active Page Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Global Search Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-20 p-4"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search products, SKU, barcodes, customers, or invoices..."
                className="flex-1 bg-transparent text-sm focus:outline-none text-[#10213D] dark:text-white"
              />
              <button
                onClick={() => setSearchOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-600"
              >
                ESC
              </button>
            </div>
            <div className="p-4 max-h-80 overflow-y-auto space-y-4 text-xs">
              {searchQuery.trim() === '' ? (
                <p className="text-slate-500 text-center py-6">
                  Type to search across {products.length} products, {customers.length} customers, and {sales.length} transactions.
                </p>
              ) : (
                <>
                  {searchResults.products.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-500 mb-1.5">Products</div>
                      {searchResults.products.map((p) => (
                        <button
                          key={p.id}
                          onClick={() => {
                            setSearchOpen(false);
                            navigate('/products');
                          }}
                          className="w-full flex items-center justify-between py-2 px-2 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <span>{p.name} · {p.sku}</span>
                          <span className="font-mono tabular-nums">
                            {formatCurrency(p.retailPrice, activeTenant?.baseCurrency)} ({p.currentStock} in stock)
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.customers.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-500 mb-1.5">Customers</div>
                      {searchResults.customers.map((c) => (
                        <button
                          key={c.id}
                          onClick={() => {
                            setSearchOpen(false);
                            navigate('/crm');
                          }}
                          className="w-full flex items-center justify-between py-2 px-2 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <span>{c.fullName} · {c.phone}</span>
                          <span className="text-slate-500">{c.category}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.sales.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-500 mb-1.5">Invoices & Sales</div>
                      {searchResults.sales.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            setSearchOpen(false);
                            navigate('/sales');
                          }}
                          className="w-full flex items-center justify-between py-2 px-2 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <span className="font-mono">{s.invoiceNumber} · {s.customerName}</span>
                          <span className="font-mono tabular-nums">{formatCurrency(s.total, s.currency)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
};
