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
          <img src="/icon.svg" alt="SALESFLOW 360" className="w-12 h-12 rounded-xl mx-auto" />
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
        <Route path="/pos" element={<PosTerminalPage />} />
        <Route path="/sales" element={<SalesHistoryPage />} />
        <Route path="/storefront" element={<StorefrontPage />} />
        <Route path="/crm" element={<CustomersPage />} />
        <Route path="/leads" element={<LeadsPage />} />
        <Route path="/pipeline" element={<PipelinePage />} />
        <Route path="/loyalty" element={<LoyaltyPage />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/suppliers" element={<SuppliersPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/customer-accounts" element={<CustomerAccountsPage />} />
        <Route path="/payments" element={<PaymentHubPage initialTab="analytics" />} />
        <Route path="/reconciliation" element={<PaymentHubPage initialTab="reconciliation" />} />
        <Route path="/accounting" element={<AccountingPage />} />
        <Route path="/employees" element={<EmployeesPage />} />
        <Route path="/branches" element={<BranchesPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/automations" element={<AutomationsPage />} />
        <Route path="/backup" element={<BackupPage />} />
        <Route path="/audit" element={<AuditDiagnosticsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/help" element={<HelpSupportPage />} />
        <Route path="/super-admin" element={<SuperAdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppShell />
      </BrowserRouter>
    </ErrorBoundary>
  );
}
