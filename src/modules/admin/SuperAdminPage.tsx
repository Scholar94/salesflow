import React, { useEffect, useState } from 'react';
import { collection, doc, getDocs, limit, query, setDoc } from 'firebase/firestore';
import { Crown, LifeBuoy, RefreshCw, ShieldAlert } from 'lucide-react';
import { PACKAGE_TIERS } from '../../constants/erp';
import { db } from '../../database/firebase';
import { useAppStore } from '../../store/useAppStore';
import { PackageTier, SupportTicket, Tenant } from '../../types/erp';
import { formatDate } from '../../utils/calculations';

export const SuperAdminPage: React.FC = () => {
  const { platformUser } = useAppStore();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [replyMap, setReplyMap] = useState<Record<string, string>>({});

  const loadPlatformData = async () => {
    if (!platformUser?.isSuperAdmin) return;
    setLoading(true);
    setError('');
    try {
      const [tSnap, tkSnap] = await Promise.all([
        getDocs(query(collection(db, 'tenants'), limit(100))),
        getDocs(query(collection(db, 'supportTickets'), limit(100))),
      ]);
      setTenants(tSnap.docs.map((d) => d.data() as Tenant));
      setTickets(tkSnap.docs.map((d) => d.data() as SupportTicket));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch platform governance collections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlatformData();
  }, [platformUser?.isSuperAdmin]);

  if (!platformUser?.isSuperAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-[#DC3545] mx-auto" />
        <h2 className="text-base font-bold">Super Admin Access Restricted</h2>
        <p className="text-xs text-slate-500">
          This control panel is restricted to verified platform super administrators.
        </p>
      </div>
    );
  }

  const updateTenant = async (t: Tenant, patch: Partial<Tenant>) => {
    const next: Tenant = { ...t, ...patch, updatedAt: new Date().toISOString() };
    await setDoc(doc(db, 'tenants', t.id), next);
    setTenants((prev) => prev.map((x) => (x.id === t.id ? next : x)));
  };

  const resolveTicket = async (tk: SupportTicket, status: SupportTicket['status']) => {
    const next: SupportTicket = {
      ...tk,
      status,
      adminResponse: replyMap[tk.id]?.trim() || tk.adminResponse || 'Reviewed by platform support.',
      updatedAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'supportTickets', tk.id), next);
    setTickets((prev) => prev.map((x) => (x.id === tk.id ? next : x)));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white flex items-center gap-2">
            <Crown className="w-5 h-5 text-amber-500" /> Platform Super Admin Console
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tenant lifecycle management, package tier governance, and support ticket resolution (privacy-bounded)
          </p>
        </div>
        <button
          onClick={loadPlatformData}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
        Privacy Guardrail Active: Super Admin cannot view internal business sales, customer, or ledger subcollections unless a tenant explicitly enables <strong>Support Diagnostic Access</strong> in their Settings.
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Tenant Registry */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
          Registered Business Workspaces ({tenants.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Business</th>
                <th className="px-4 py-3 font-medium">Category & Currency</th>
                <th className="px-4 py-3 font-medium">Package Tier</th>
                <th className="px-4 py-3 font-medium">Support Opt-In</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold">{t.name}</div>
                    <div className="text-[11px] font-mono text-slate-500">{t.id} · {formatDate(t.createdAt)}</div>
                  </td>
                  <td className="px-4 py-3">{t.category} · {t.baseCurrency}</td>
                  <td className="px-4 py-3">
                    <select
                      value={t.packageTier}
                      onChange={(e) => {
                        const tier = e.target.value as PackageTier;
                        updateTenant(t, { packageTier: tier, enabledModules: PACKAGE_TIERS[tier].modules });
                      }}
                      className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px]"
                    >
                      {(Object.keys(PACKAGE_TIERS) as PackageTier[]).map((k) => (
                        <option key={k} value={k}>{PACKAGE_TIERS[k].label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3">{t.supportAccessEnabled ? 'Enabled' : 'Private'}</td>
                  <td className={`px-4 py-3 font-semibold capitalize ${t.status === 'active' ? 'text-[#15B88A]' : 'text-[#DC3545]'}`}>
                    {t.status}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {t.status !== 'active' ? (
                      <button
                        onClick={() => updateTenant(t, { status: 'active' })}
                        className="px-2.5 py-1 rounded bg-[#15B88A] text-white text-[11px] font-medium"
                      >
                        Activate
                      </button>
                    ) : (
                      <button
                        onClick={() => updateTenant(t, { status: 'suspended' })}
                        className="px-2.5 py-1 rounded border border-red-200 text-[#DC3545] text-[11px] font-medium"
                      >
                        Suspend
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Support Queue */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-bold flex items-center gap-2">
          <LifeBuoy className="w-4 h-4 text-[#246BFD]" /> Platform Support Queue ({tickets.length})
        </h3>
        {tickets.length === 0 ? (
          <p className="text-xs text-slate-500">No support tickets across the platform.</p>
        ) : (
          <div className="space-y-3 text-xs">
            {tickets.map((tk) => (
              <div key={tk.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold">{tk.subject}</span>
                    <span className="text-slate-500 ml-2">· {tk.tenantName || tk.tenantId} · {tk.priority.toUpperCase()}</span>
                  </div>
                  <span className="font-semibold capitalize">{tk.status.replace('_', ' ')}</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300">{tk.description}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <input
                    value={replyMap[tk.id] ?? tk.adminResponse ?? ''}
                    onChange={(e) => setReplyMap((p) => ({ ...p, [tk.id]: e.target.value }))}
                    placeholder="Write support response..."
                    className="flex-1 min-w-[200px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5"
                  />
                  <button
                    onClick={() => resolveTicket(tk, 'in_progress')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium"
                  >
                    Mark In Progress
                  </button>
                  <button
                    onClick={() => resolveTicket(tk, 'resolved')}
                    className="px-3 py-1.5 rounded-lg bg-[#15B88A] text-white font-semibold"
                  >
                    Resolve
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
