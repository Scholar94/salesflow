import React, { useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { Check, Download, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  ALL_APP_MODULES,
  APP_MODULE_DIRECTORY,
  DEMO_TENANT_ID,
  PACKAGE_TIERS,
  ROLE_DEFINITIONS,
  SUPPORTED_CURRENCIES,
} from '../../constants/erp';
import { db } from '../../database/firebase';
import { localDb } from '../../offline/db';
import { downloadTenantBackupJson } from '../../services/backupService';
import { appendAuditLog } from '../../services/erpService';
import { enqueueSyncOperation } from '../../synchronization/syncEngine';
import { useAppStore } from '../../store/useAppStore';
import { OverpaymentPolicy, PackageTier, RoleKey, SupportTicket, Tenant } from '../../types/erp';
import { generateId, hasRolePermission } from '../../utils/calculations';

export const SettingsPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    firebaseUser,
    isDemoMode,
    switchTenant,
  } = useAppStore();

  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Admin';
  const canEditSettings = hasRolePermission(activeMembership?.role, 'system_settings', activeMembership?.permissions);

  const [tab, setTab] = useState<'profile' | 'modules' | 'roles' | 'privacy'>('profile');
  const [policyModal, setPolicyModal] = useState(false);
  const [deleteModal, setDeleteModal] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');
  const [selectedTier, setSelectedTier] = useState<PackageTier>(activeTenant?.packageTier || 'enterprise');
  const [selectedModules, setSelectedModules] = useState<string[]>(() =>
    activeTenant?.modulesCustomized && activeTenant.enabledModules?.length
      ? activeTenant.enabledModules
      : [...ALL_APP_MODULES]
  );

  const [form, setForm] = useState({
    name: activeTenant?.name || '',
    baseCurrency: activeTenant?.baseCurrency || 'NGN',
    country: activeTenant?.country || 'Nigeria',
    timezone: activeTenant?.timezone || 'Africa/Lagos',
    language: activeTenant?.language || 'en',
    dateFormat: activeTenant?.dateFormat || 'YYYY-MM-DD',
    invoicePrefix: activeTenant?.invoicePrefix || 'INV',
    primaryColor: activeTenant?.primaryColor || '#246BFD',
    logoUrl: activeTenant?.logoUrl || '',
    address: activeTenant?.address || '',
    phone: activeTenant?.phone || '',
    email: activeTenant?.email || '',
    taxId: activeTenant?.taxId || '',
    allowNegativeStock: Boolean(activeTenant?.allowNegativeStock),
    supportAccessEnabled: Boolean(activeTenant?.supportAccessEnabled),
    overpaymentPolicy: (activeTenant?.overpaymentPolicy || 'cash_change') as OverpaymentPolicy,
    defaultStoreCreditExpiryDays: activeTenant?.defaultStoreCreditExpiryDays ?? 180,
    requireOnlineWalletVerification: Boolean(activeTenant?.requireOnlineWalletVerification),
    allowOfflineCashSales: activeTenant?.allowOfflineCashSales !== false,
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !canEditSettings) return;
    setError('');
    setSavedMsg('');

    const updated: Tenant = {
      id: activeTenant.id,
      name: form.name.trim() || activeTenant.name,
      category: activeTenant.category,
      ownerId: activeTenant.ownerId,
      status: activeTenant.status,
      packageTier: activeTenant.packageTier,
      baseCurrency: form.baseCurrency,
      country: form.country.trim(),
      timezone: form.timezone.trim(),
      language: form.language,
      dateFormat: form.dateFormat,
      primaryColor: form.primaryColor,
      accentColor: activeTenant.accentColor || '#15B88A',
      ...(form.logoUrl.trim() ? { logoUrl: form.logoUrl.trim() } : {}),
      ...(form.address.trim() ? { address: form.address.trim() } : {}),
      ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
      ...(form.email.trim() ? { email: form.email.trim() } : {}),
      ...(form.taxId.trim() ? { taxId: form.taxId.trim() } : {}),
      allowNegativeStock: form.allowNegativeStock,
      supportAccessEnabled: form.supportAccessEnabled,
      overpaymentPolicy: form.overpaymentPolicy,
      defaultStoreCreditExpiryDays: Math.max(1, Number(form.defaultStoreCreditExpiryDays) || 180),
      requireOnlineWalletVerification: form.requireOnlineWalletVerification,
      allowOfflineCashSales: form.allowOfflineCashSales,
      ...(activeTenant.enabledModules ? { enabledModules: activeTenant.enabledModules } : {}),
      invoicePrefix: form.invoicePrefix.trim() || 'INV',
      createdAt: activeTenant.createdAt,
      updatedAt: new Date().toISOString(),
    };

    try {
      await localDb.tenants.put(updated);
      if (!isDemoMode && activeTenant.id !== DEMO_TENANT_ID && firebaseUser?.emailVerified && navigator.onLine) {
        await setDoc(doc(db, 'tenants', activeTenant.id), updated);
      }
      await appendAuditLog({
        tenantId: activeTenant.id,
        userId,
        userName,
        action: 'Updated workspace configuration & branding'.slice(0, 100),
        entityType: 'tenant',
        entityId: activeTenant.id,
      });
      await switchTenant(activeTenant.id);
      setSavedMsg('Business settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    }
  };

  const handleSaveModules = async (enableAll = false) => {
    if (!activeTenant || !canEditSettings) return;
    setError('');
    setSavedMsg('');
    const modulesToSave = enableAll
      ? [...ALL_APP_MODULES]
      : Array.from(new Set([...selectedModules, 'dashboard', 'settings', 'help']));
    const isAllEnabled = ALL_APP_MODULES.every((m) => modulesToSave.includes(m));
    const updated: Tenant = {
      ...activeTenant,
      packageTier: enableAll ? 'enterprise' : selectedTier,
      enabledModules: modulesToSave,
      modulesCustomized: !isAllEnabled,
      updatedAt: new Date().toISOString(),
    };
    try {
      await localDb.tenants.put(updated);
      if (!isDemoMode && activeTenant.id !== DEMO_TENANT_ID && firebaseUser?.emailVerified && navigator.onLine) {
        await setDoc(doc(db, 'tenants', activeTenant.id), updated);
      }
      await appendAuditLog({
        tenantId: activeTenant.id,
        userId,
        userName,
        action: `Updated workspace modules (${modulesToSave.length}/${ALL_APP_MODULES.length} active)`.slice(0, 100),
        entityType: 'tenant',
        entityId: activeTenant.id,
      });
      if (enableAll) {
        setSelectedTier('enterprise');
        setSelectedModules([...ALL_APP_MODULES]);
      }
      await switchTenant(activeTenant.id);
      setSavedMsg(`Active workspace sections updated (${modulesToSave.length} of ${ALL_APP_MODULES.length} enabled).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update workspace modules.');
    }
  };

  const handleRequestDeletion = async () => {
    if (!activeTenant || !canEditSettings || deleteConfirm !== 'DELETE') return;
    const now = new Date().toISOString();
    const ticket: SupportTicket = {
      id: generateId('del'),
      tenantId: activeTenant.id,
      tenantName: activeTenant.name,
      subject: `GDPR / NDPA Account & Workspace Deletion Request (${activeTenant.name})`,
      category: 'privacy_deletion',
      description: `Requested by ${userName} (${userId}) for tenant ${activeTenant.id}.`,
      priority: 'urgent',
      status: 'open',
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    await localDb.supportTickets.put(ticket);
    await enqueueSyncOperation({
      tenantId: activeTenant.id,
      collectionName: 'supportTickets',
      docId: ticket.id,
      operation: 'set',
      payload: ticket as unknown as Record<string, unknown>,
    });
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: 'Submitted workspace & account deletion request',
      entityType: 'supportTicket',
      entityId: ticket.id,
    });
    setDeleteModal(false);
    setDeleteConfirm('');
    setSavedMsg('Deletion request logged with Platform Compliance. Download a local JSON backup above if needed.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Business Settings, Roles & Privacy
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            White-label branding, currency & tax identity, RBAC permissions matrix, and GDPR/NDPA data governance
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          {(
            [
              ['profile', 'Business & Branding'],
              ['modules', `Modules & Plan (${ALL_APP_MODULES.length})`],
              ['roles', 'Roles & Permissions'],
              ['privacy', 'Privacy & Compliance'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                tab === k ? 'bg-[#246BFD] text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {savedMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4" /> {savedMsg}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {tab === 'profile' && (
        <form onSubmit={handleSave} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-3xl space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium mb-1">Business Display Name</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-medium mb-1">Base Currency</label>
              <select value={form.baseCurrency} onChange={(e) => setForm({ ...form, baseCurrency: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>{c.code} ({c.symbol}) — {c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Country</label>
              <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-medium mb-1">Date Format</label>
              <select value={form.dateFormat} onChange={(e) => setForm({ ...form, dateFormat: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                <option value="MM/DD/YYYY">MM/DD/YYYY</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Preferred Language</label>
              <select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                <option value="en">English (International)</option>
                <option value="fr">Français (French)</option>
                <option value="es">Español (Spanish)</option>
                <option value="pt">Português (Portuguese)</option>
                <option value="ar">العربية (Arabic)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Invoice Prefix</label>
              <input value={form.invoicePrefix} onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono uppercase" />
            </div>
            <div>
              <label className="block font-medium mb-1">Tax / VAT ID</label>
              <input value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} placeholder="TIN / VAT Registration" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-medium mb-1">Phone</label>
              <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-medium mb-1">Business Email</label>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium mb-1">Registered Address</label>
              <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-medium mb-1">Brand Accent Color</label>
              <input type="color" value={form.primaryColor} onChange={(e) => setForm({ ...form, primaryColor: e.target.value })} className="h-9 w-16 rounded border border-slate-200 dark:border-slate-700 cursor-pointer" />
            </div>
            <div>
              <label className="block font-medium mb-1">Logo URL (Optional)</label>
              <input value={form.logoUrl} onChange={(e) => setForm({ ...form, logoUrl: e.target.value })} placeholder="https://..." className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-[#10213D] dark:text-white">
              Payment, Wallet & Offline Policies
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium mb-1">Default Overpayment Policy</label>
                <select
                  value={form.overpaymentPolicy}
                  onChange={(e) =>
                    setForm({ ...form, overpaymentPolicy: e.target.value as OverpaymentPolicy })
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="cash_change">Return Cash Change</option>
                  <option value="advance_deposit">Record as Customer Advance Deposit (2200)</option>
                  <option value="store_credit">Convert to Customer Store Credit (2210)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Default Store Credit Expiry (Days)</label>
                <input
                  type="number"
                  min={1}
                  value={form.defaultStoreCreditExpiryDays}
                  onChange={(e) =>
                    setForm({ ...form, defaultStoreCreditExpiryDays: Math.max(1, Number(e.target.value)) })
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.allowOfflineCashSales}
                onChange={(e) => setForm({ ...form, allowOfflineCashSales: e.target.checked })}
              />
              <span>Allow offline cash sales on POS terminals (queued locally until reconnect)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.requireOnlineWalletVerification}
                onChange={(e) =>
                  setForm({ ...form, requireOnlineWalletVerification: e.target.checked })
                }
              />
              <span>Require online verification before redeeming Store Credit or Advance Balances</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.allowNegativeStock} onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })} />
              <span>Allow negative stock on POS checkout (if disabled, zero-stock sales are blocked)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.supportAccessEnabled} onChange={(e) => setForm({ ...form, supportAccessEnabled: e.target.checked })} />
              <span>Allow Platform Super Admin read-only diagnostic access for support troubleshooting</span>
            </label>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={!canEditSettings}
              className="px-5 py-2.5 rounded-lg bg-[#246BFD] text-white font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              Save Business Settings
            </button>
          </div>
        </form>
      )}

      {tab === 'modules' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-bold text-[#10213D] dark:text-white">
                Workspace Plan &amp; All {ALL_APP_MODULES.length} Application Sections
              </h3>
              <p className="text-slate-500 mt-0.5">
                Every core and advanced section is unlocked by default. Admins can verify or customize sidebar visibility per workspace while role permissions continue to govern staff access.
              </p>
            </div>
            {canEditSettings && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveModules(true)}
                  className="px-3.5 py-2 rounded-lg bg-[#15B88A] text-white font-semibold hover:bg-emerald-600"
                >
                  Enable All {ALL_APP_MODULES.length} Sections
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveModules(false)}
                  className="px-4 py-2 rounded-lg bg-[#246BFD] text-white font-semibold hover:bg-blue-700"
                >
                  Save Module Configuration
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(Object.keys(PACKAGE_TIERS) as PackageTier[]).map((tKey) => {
              const tier = PACKAGE_TIERS[tKey];
              const active = selectedTier === tKey;
              return (
                <button
                  key={tKey}
                  type="button"
                  disabled={!canEditSettings}
                  onClick={() => setSelectedTier(tKey)}
                  className={`text-left p-3.5 rounded-xl border transition-colors ${
                    active
                      ? 'border-[#246BFD] bg-blue-50/50 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="font-bold text-[#10213D] dark:text-white">{tier.label}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{tier.audience}</div>
                  <div className="text-[11px] text-[#15B88A] font-medium mt-1.5">
                    {tier.modules.length} sections included
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {APP_MODULE_DIRECTORY.map((mod) => {
              const locked = mod.key === 'dashboard' || mod.key === 'settings' || mod.key === 'help';
              const checked = locked || selectedModules.includes(mod.key);
              return (
                <label
                  key={mod.key}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border ${
                    checked
                      ? 'border-blue-200 dark:border-blue-900 bg-blue-50/30 dark:bg-blue-950/10'
                      : 'border-slate-200 dark:border-slate-800 opacity-70'
                  } ${canEditSettings && !locked ? 'cursor-pointer' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!canEditSettings || locked}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedModules((prev) => Array.from(new Set([...prev, mod.key])));
                      } else {
                        setSelectedModules((prev) => prev.filter((k) => k !== mod.key));
                      }
                    }}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#10213D] dark:text-white">
                      {mod.label} <span className="text-[10px] text-slate-400 font-normal">· {mod.group}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{mod.description}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
            Enterprise Role-Based Access Control (15 Roles)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Branch Scope</th>
                  <th className="px-4 py-3 font-medium">Granted Capabilities</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(Object.keys(ROLE_DEFINITIONS) as RoleKey[]).map((key) => {
                  const r = ROLE_DEFINITIONS[key];
                  return (
                    <tr key={key}>
                      <td className="px-4 py-3 font-semibold">{r.label}</td>
                      <td className="px-4 py-3 text-slate-500">{r.branchScoped ? 'Assigned Branch' : 'Company-Wide'}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {r.permissions.join(' · ')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'privacy' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-2xl space-y-4 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm">
            <ShieldCheck className="w-4 h-4 text-[#15B88A]" /> GDPR / NDPA Data Governance & Portability
          </div>
          <p className="text-slate-500 leading-relaxed">
            Your business owns 100% of its customer, supplier, stock, and accounting records. Each tenant is cryptographically isolated inside Firestore rules and IndexedDB partitions.
          </p>
          <div className="flex flex-wrap gap-3">
            {canEditSettings && (
              <button
                onClick={() => activeTenant && downloadTenantBackupJson(activeTenant.id, activeTenant.name)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#246BFD] text-white font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Export All Personal & Business Data (JSON)
              </button>
            )}
            <button
              onClick={() => setPolicyModal(true)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-medium"
            >
              View Privacy Policy & Terms
            </button>
            {canEditSettings && (
              <button
                onClick={() => setDeleteModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-200 dark:border-red-900 text-[#DC3545] font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="w-3.5 h-3.5" /> Request Workspace Deletion
              </button>
            )}
          </div>
        </div>
      )}

      {policyModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Privacy Policy & Data Protection</h3>
              <button onClick={() => setPolicyModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              SALESFLOW 360 stores workspace data strictly under your tenant identifier. Super administrators cannot inspect your tenant operational records unless you explicitly enable Support Diagnostic Access above. Audit logs and double-entry journals are append-only for financial integrity.
            </p>
            <div className="flex justify-end pt-2">
              <button onClick={() => setPolicyModal(false)} className="px-4 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Close</button>
            </div>
          </div>
        </div>
      )}

      {deleteModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#DC3545]">Confirm Account & Workspace Deletion Request</h3>
              <button onClick={() => setDeleteModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              This submits an urgent data erasure ticket for <strong>{activeTenant?.name}</strong> under GDPR/NDPA compliance. Type <strong className="font-mono">DELETE</strong> below to confirm.
            </p>
            <input
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder="Type DELETE"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setDeleteModal(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
              <button
                disabled={deleteConfirm !== 'DELETE'}
                onClick={handleRequestDeletion}
                className="px-4 py-2 rounded-lg bg-[#DC3545] text-white font-semibold disabled:opacity-40"
              >
                Submit Deletion Request
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
