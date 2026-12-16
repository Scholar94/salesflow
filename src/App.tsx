/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthAndOnboardingScreen } from './auth/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { auth } from './database/firebase';
import { AppLayout } from './layouts/AppLayout';
import { AccountingPage } from './modules/accounting/AccountingPage';
import { SuperAdminPage } from './modules/admin/SuperAdminPage';
import { AnalyticsPage } from './modules/analytics/AnalyticsPage';
import { AuditDiagnosticsPage } from './modules/audit/AuditDiagnosticsPage';
import { AutomationsPage } from './modules/automations/AutomationsPage';
import { BackupPage } from './modules/backup/BackupPage';
import { BranchesPage } from './modules/branches/BranchesPage';
import { CustomersPage } from './modules/crm/CustomersPage';
import { DashboardPage } from './modules/dashboard/DashboardPage';
import { EmployeesPage } from './modules/employees/EmployeesPage';
import { FinancePage } from './modules/finance/FinancePage';
import { HelpSupportPage } from './modules/help/HelpSupportPage';
import { InventoryPage } from './modules/inventory/InventoryPage';
import { LeadsPage } from './modules/leads/LeadsPage';
import { LoyaltyPage } from './modules/loyalty/LoyaltyPage';
import { CustomerAccountsPage } from './modules/payments/CustomerAccountsPage';
import { PaymentHubPage } from './modules/payments/PaymentHubPage';
import { PipelinePage } from './modules/pipeline/PipelinePage';
import { PosTerminalPage } from './modules/pos/PosTerminalPage';
import { ProductsPage } from './modules/products/ProductsPage';
import { PurchasesPage } from './modules/purchases/PurchasesPage';
import { ReportsPage } from './modules/reports/ReportsPage';
import { SalesHistoryPage } from './modules/sales/SalesHistoryPage';
import { SettingsPage } from './modules/settings/SettingsPage';
import { StorefrontPage } from './modules/storefront/StorefrontPage';
import { SuppliersPage } from './modules/suppliers/SuppliersPage';
import { useAppStore } from './store/useAppStore';
import { PermissionKey, RoleKey } from './types/erp';
import { hasRolePermission } from './utils/calculations';

function checkModuleAccess(
  moduleKey: string,
  role: RoleKey | string | undefined,
  permissions?: PermissionKey[]
): boolean {
  if (!role) return false;
  const hasAny = (...perms: PermissionKey[]) =>
    perms.some((p) => hasRolePermission(role, p, permissions));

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
    case 'settings':
      return hasAny('system_settings');
    case 'audit':
      return hasAny('system_settings', 'user_management', 'finance_access');
    default:
      return true;
  }
}

function ProtectedModule({
  moduleKey,
  children,
}: {
  moduleKey: string;
  children: React.ReactNode;
}) {
  const { activeMembership, platformUser } = useAppStore();
  if (
    moduleKey === 'super_admin'
      ? !platformUser?.isSuperAdmin
      : !checkModuleAccess(moduleKey, activeMembership?.role, activeMembership?.permissions)
  ) {
    return (
      <div className="max-w-lg mx-auto mt-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-3">
        <div className="text-base font-bold text-[#DC3545]">Access Restricted</div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Your current role (<strong>{activeMembership?.role || 'Member'}</strong>) does not have permission to view this section. Please contact your business administrator.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

function AppShell() {
  const { authReady, activeTenant, initAuthSession, setOnline } = useAppStore();
  const [creatingAnotherBiz, setCreatingAnotherBiz] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      initAuthSession(user);
    });
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      unsub();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [initAuthSession, setOnline]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F3F6FA] dark:bg-[#101827] text-[#10213D] dark:text-white">
        <div className="text-center space-y-3">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="SALESFLOW 360" className="w-12 h-12 rounded-xl mx-auto" />
          <div className="text-sm font-semibold">Initializing SALESFLOW 360...</div>
        </div>
      </div>
    );
  }

  if (!activeTenant || creatingAnotherBiz) {
    return (
      <AuthAndOnboardingScreen
        forceOnboarding={creatingAnotherBiz}
        onCancelOnboarding={creatingAnotherBiz ? () => setCreatingAnotherBiz(false) : undefined}
      />
    );
  }

  return (
    <AppLayout onRequestNewBusiness={() => setCreatingAnotherBiz(true)}>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/pos" element={<ProtectedModule moduleKey="pos"><PosTerminalPage /></ProtectedModule>} />
        <Route path="/sales" element={<ProtectedModule moduleKey="sales"><SalesHistoryPage /></ProtectedModule>} />
        <Route path="/storefront" element={<ProtectedModule moduleKey="storefront"><StorefrontPage /></ProtectedModule>} />
        <Route path="/crm" element={<ProtectedModule moduleKey="crm"><CustomersPage /></ProtectedModule>} />
        <Route path="/leads" element={<ProtectedModule moduleKey="leads"><LeadsPage /></ProtectedModule>} />
        <Route path="/pipeline" element={<ProtectedModule moduleKey="pipeline"><PipelinePage /></ProtectedModule>} />
        <Route path="/loyalty" element={<ProtectedModule moduleKey="loyalty"><LoyaltyPage /></ProtectedModule>} />
        <Route path="/products" element={<ProtectedModule moduleKey="products"><ProductsPage /></ProtectedModule>} />
        <Route path="/inventory" element={<ProtectedModule moduleKey="inventory"><InventoryPage /></ProtectedModule>} />
        <Route path="/suppliers" element={<ProtectedModule moduleKey="suppliers"><SuppliersPage /></ProtectedModule>} />
        <Route path="/purchases" element={<ProtectedModule moduleKey="purchases"><PurchasesPage /></ProtectedModule>} />
        <Route path="/finance" element={<ProtectedModule moduleKey="finance"><FinancePage /></ProtectedModule>} />
        <Route path="/customer-accounts" element={<ProtectedModule moduleKey="customer_accounts"><CustomerAccountsPage /></ProtectedModule>} />
        <Route path="/payments" element={<ProtectedModule moduleKey="payments"><PaymentHubPage initialTab="analytics" /></ProtectedModule>} />
        <Route path="/reconciliation" element={<ProtectedModule moduleKey="reconciliation"><PaymentHubPage initialTab="reconciliation" /></ProtectedModule>} />
        <Route path="/accounting" element={<ProtectedModule moduleKey="accounting"><AccountingPage /></ProtectedModule>} />
        <Route path="/employees" element={<ProtectedModule moduleKey="employees"><EmployeesPage /></ProtectedModule>} />
        <Route path="/branches" element={<ProtectedModule moduleKey="branches"><BranchesPage /></ProtectedModule>} />
        <Route path="/reports" element={<ProtectedModule moduleKey="reports"><ReportsPage /></ProtectedModule>} />
        <Route path="/analytics" element={<ProtectedModule moduleKey="analytics"><AnalyticsPage /></ProtectedModule>} />
        <Route path="/automations" element={<ProtectedModule moduleKey="automations"><AutomationsPage /></ProtectedModule>} />
        <Route path="/backup" element={<ProtectedModule moduleKey="backup"><BackupPage /></ProtectedModule>} />
        <Route path="/audit" element={<ProtectedModule moduleKey="audit"><AuditDiagnosticsPage /></ProtectedModule>} />
        <Route path="/settings" element={<ProtectedModule moduleKey="settings"><SettingsPage /></ProtectedModule>} />
        <Route path="/help" element={<HelpSupportPage />} />
        <Route path="/super-admin" element={<ProtectedModule moduleKey="super_admin"><SuperAdminPage /></ProtectedModule>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppLayout>
  );
}

export default function App() {
  const basename = import.meta.env.BASE_URL.replace(/\/+$/, '') || '/';
  return (
    <ErrorBoundary>
      <BrowserRouter basename={basename}>
        <AppShell />
      </BrowserRouter>
    </ErrorBoundary>
  );
}
