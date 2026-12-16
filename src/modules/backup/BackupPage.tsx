import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, DatabaseBackup, Download, Upload } from 'lucide-react';
import { localDb } from '../../offline/db';
import {
  BackupValidationResult,
  downloadTenantBackupJson,
  restoreTenantBackup,
  validateBackupFile,
} from '../../services/backupService';
import { exportTableToCsv, exportTableToExcel } from '../../services/documentService';
import { appendAuditLog } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { formatDate } from '../../utils/calculations';

export const BackupPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    products,
    customers,
    sales,
    suppliers,
    expenses,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();

  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Admin';

  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [validation, setValidation] = useState<BackupValidationResult | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!activeTenant) return;
    localDb.meta.get(`lastBackup_${activeTenant.id}`).then((m) => {
      setLastBackupAt((m?.value as string) || null);
    });
  }, [activeTenant]);

  const handleDownloadBackup = async () => {
    if (!activeTenant) return;
    setBusy(true);
    setError('');
    setStatusMsg('');
    try {
      await downloadTenantBackupJson(activeTenant.id, activeTenant.name);
      const now = new Date().toISOString();
      setLastBackupAt(now);
      await appendAuditLog({
        tenantId: activeTenant.id,
        userId,
        userName,
        action: 'Exported full tenant JSON backup'.slice(0, 100),
        entityType: 'backup',
      });
      setStatusMsg('Full tenant JSON backup downloaded successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeTenant) return;
    setError('');
    setStatusMsg('');
    const text = await file.text();
    const res = await validateBackupFile(text, activeTenant.id);
    setValidation(res);
    if (!res.valid) {
      setError(res.error || 'Backup validation failed.');
    }
    e.target.value = '';
  };

  const handleConfirmRestore = async () => {
    if (!activeTenant || !validation?.valid || !validation.payload) return;
    setBusy(true);
    setError('');
    setStatusMsg('');
    try {
      const count = await restoreTenantBackup({
        payload: validation.payload,
        targetTenantId: activeTenant.id,
        targetTenantName: activeTenant.name,
        mode: restoreMode,
      });
      await appendAuditLog({
        tenantId: activeTenant.id,
        userId,
        userName,
        action: `Restored ${count} records from backup (${restoreMode})`.slice(0, 100),
        entityType: 'backup',
      });
      await refreshWorkspaceData();
      setValidation(null);
      setStatusMsg(`Safety backup exported first, then restored ${count} records in ${restoreMode} mode.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };

  const daysSinceBackup = lastBackupAt
    ? Math.floor((Date.now() - new Date(lastBackupAt).getTime()) / (1000 * 60 * 60 * 24))
    : null;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
          Backup, Portability & Disaster Recovery
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Zero-lock-in JSON full workspace snapshots, spreadsheet exports, and schema-validated restore with safety guardrails
        </p>
      </div>

      {/* Backup Reminder Banner */}
      <div
        className={`p-4 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 ${
          !lastBackupAt || (daysSinceBackup !== null && daysSinceBackup >= 7)
            ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
            : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
        }`}
      >
        <div>
          <div className="font-bold">
            {lastBackupAt
              ? `Last Full Backup: ${formatDate(lastBackupAt)} (${daysSinceBackup} day(s) ago)`
              : 'No full workspace backup recorded on this browser yet'}
          </div>
          <div className="mt-0.5 opacity-80">
            Regular local JSON backups protect your business against accidental deletion or cloud free-tier quota limits.
          </div>
        </div>
        <button
          onClick={handleDownloadBackup}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#10213D] text-white px-4 py-2 font-semibold hover:bg-slate-800"
        >
          <Download className="w-3.5 h-3.5" /> Download Full JSON Backup
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Export Spreadsheets */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <DatabaseBackup className="w-4 h-4 text-[#246BFD]" /> Dataset Exports (Excel & CSV)
          </h3>
          <p className="text-xs text-slate-500">
            Download individual tables cleanly for offline bookkeeping, tax filing, or spreadsheet migration.
          </p>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <button
              onClick={() =>
                exportTableToExcel(
                  'Products',
                  'sf360-products.xlsx',
                  products.map((p) => ({
                    SKU: p.sku,
                    Barcode: p.barcode,
                    Name: p.name,
                    Category: p.category,
                    Cost: p.costPrice,
                    RetailPrice: p.retailPrice,
                    Stock: p.currentStock,
                  }))
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
            >
              <div className="font-semibold">Products ({products.length})</div>
              <div className="text-[11px] text-slate-500">Excel (.xlsx)</div>
            </button>
            <button
              onClick={() =>
                exportTableToCsv(
                  'sf360-customers.csv',
                  customers.map((c) => ({
                    Name: c.fullName,
                    Phone: c.phone,
                    Email: c.email,
                    Category: c.category,
                    BalanceDue: c.outstandingBalance,
                    TotalSpend: c.totalPurchases,
                  }))
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
            >
              <div className="font-semibold">Customers ({customers.length})</div>
              <div className="text-[11px] text-slate-500">CSV (.csv)</div>
            </button>
            <button
              onClick={() =>
                exportTableToExcel(
                  'Sales',
                  'sf360-sales.xlsx',
                  sales.map((s) => ({
                    Invoice: s.invoiceNumber,
                    Date: s.createdAt,
                    Customer: s.customerName,
                    Total: s.total,
                    Paid: s.amountPaid,
                    Status: s.status,
                  }))
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
            >
              <div className="font-semibold">Sales ({sales.length})</div>
              <div className="text-[11px] text-slate-500">Excel (.xlsx)</div>
            </button>
            <button
              onClick={() =>
                exportTableToCsv(
                  'sf360-suppliers-expenses.csv',
                  [
                    ...suppliers.map((s) => ({ Type: 'Supplier', Name: s.name, Amount: s.outstandingBalance })),
                    ...expenses.map((e) => ({ Type: `Expense:${e.category}`, Name: e.description, Amount: e.amount })),
                  ]
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
            >
              <div className="font-semibold">Suppliers & Expenses</div>
              <div className="text-[11px] text-slate-500">CSV (.csv)</div>
            </button>
          </div>
        </div>

        {/* Restore Backup */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Upload className="w-4 h-4 text-[#15B88A]" /> Validated JSON Restore
          </h3>
          <p className="text-xs text-slate-500">
            Upload a SALESFLOW 360 backup JSON file. Schema integrity, duplicate IDs, and business ownership are verified before applying, and a pre-restore safety backup is automatically downloaded first.
          </p>
          <label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-4 py-3 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 w-full justify-center">
            <Upload className="w-4 h-4" />
            <span>Select SALESFLOW 360 Backup (.json)</span>
            <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
          </label>

          {validation?.valid && validation.payload && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-bold text-[#15B88A]">
                <CheckCircle2 className="w-4 h-4" /> Schema Verified ({validation.payload.appVersion})
              </div>
              <div className="space-y-1">
                <div>Source Business: <strong>{validation.payload.tenantName}</strong> ({validation.payload.tenantId})</div>
                <div>Exported: <span className="font-mono">{formatDate(validation.payload.exportedAt)}</span></div>
                <div>Records Included: <strong className="font-mono">{validation.recordCount}</strong> · Matching IDs: <strong className="font-mono">{validation.duplicateIdsCount}</strong></div>
              </div>
              {validation.ownershipMismatch && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Tenant ownership differs from active workspace ({activeTenant?.name}). Restored records will be re-scoped to your active business.
                  </span>
                </div>
              )}
              <div className="flex items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={restoreMode === 'merge'} onChange={() => setRestoreMode('merge')} />
                  Merge (upsert records)
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={restoreMode === 'replace'} onChange={() => setRestoreMode('replace')} />
                  Replace workspace data
                </label>
              </div>
              <button
                onClick={handleConfirmRestore}
                disabled={busy}
                className="w-full py-2 rounded-lg bg-[#246BFD] text-white font-semibold hover:bg-blue-700 disabled:opacity-50"
              >
                {busy ? 'Restoring...' : 'Export Safety Backup & Confirm Restore'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
