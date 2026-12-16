import React, { useEffect, useState } from 'react';
import { Activity, BookOpen, RefreshCw, ShieldAlert, Smartphone } from 'lucide-react';
import { APP_VERSION } from '../../constants/erp';
import { testConnection } from '../../database/firebase';
import { localDb } from '../../offline/db';
import { retryFailedSyncOperations } from '../../synchronization/syncEngine';
import { useAppStore } from '../../store/useAppStore';
import { DeviceRegistration, SyncOperation } from '../../types/erp';
import { formatDate } from '../../utils/calculations';

export const AuditDiagnosticsPage: React.FC = () => {
  const {
    activeTenant,
    auditLogs,
    isOnline,
    isSyncing,
    pendingSyncCount,
    failedSyncCount,
    quotaExceeded,
    lastSyncAt,
    runSyncNow,
    refreshWorkspaceData,
  } = useAppStore();

  const [tab, setTab] = useState<'audit' | 'diagnostics' | 'devices'>('audit');
  const [cloudReachable, setCloudReachable] = useState<boolean | null>(null);
  const [failedOps, setFailedOps] = useState<SyncOperation[]>([]);
  const [devices, setDevices] = useState<DeviceRegistration[]>([]);
  const [search, setSearch] = useState('');

  const loadDiagnostics = async () => {
    const reachable = await testConnection();
    setCloudReachable(reachable);
    const devs = await localDb.devices.toArray();
    setDevices(devs);
    if (activeTenant) {
      const ops = await localDb.syncQueue
        .where('tenantId')
        .equals(activeTenant.id)
        .and((o) => o.status === 'failed' || o.status === 'pending')
        .toArray();
      setFailedOps(ops);
    }
  };

  useEffect(() => {
    loadDiagnostics();
  }, [activeTenant, pendingSyncCount, failedSyncCount]);

  const handleRetryFailed = async () => {
    if (!activeTenant) return;
    await retryFailedSyncOperations(activeTenant.id);
    await runSyncNow(true);
    await loadDiagnostics();
  };

  const toggleDeviceStatus = async (dev: DeviceRegistration) => {
    await localDb.devices.put({
      ...dev,
      status: dev.status === 'authorized' ? 'revoked' : 'authorized',
    });
    await loadDiagnostics();
  };

  const filteredLogs = auditLogs.filter(
    (l) =>
      l.action.toLowerCase().includes(search.toLowerCase()) ||
      (l.userName || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Immutable Audit Logs & Diagnostics
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tamper-evident user activity trail, offline sync queue inspector, and authorized terminal registry
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          {(
            [
              ['audit', `Audit Trail (${auditLogs.length})`],
              ['diagnostics', 'Sync Diagnostics'],
              ['devices', `Terminals (${devices.length})`],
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

      {tab === 'audit' && (
        <div className="space-y-3">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter audit trail by action or user..."
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2 text-xs focus:outline-none"
          />
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Timestamp</th>
                    <th className="px-4 py-3 font-medium">User</th>
                    <th className="px-4 py-3 font-medium">Action</th>
                    <th className="px-4 py-3 font-medium">Entity</th>
                    <th className="px-4 py-3 font-medium">Device</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-500">No audit entries recorded yet.</td>
                    </tr>
                  ) : (
                    filteredLogs.slice(0, 100).map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-2.5 font-mono text-[11px]">{new Date(log.createdAt).toLocaleString()}</td>
                        <td className="px-4 py-2.5 font-medium">{log.userName || log.userId}</td>
                        <td className="px-4 py-2.5">{log.action}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">{log.entityType || '—'}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">{log.deviceId || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'diagnostics' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 flex items-center justify-between">
                <span>Platform Build</span>
                <BookOpen className="w-3.5 h-3.5 text-[#246BFD]" />
              </div>
              <div className="mt-1 text-lg font-bold font-mono">v{APP_VERSION}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 flex items-center justify-between">
                <span>Network & Cloud</span>
                <Activity className="w-3.5 h-3.5 text-[#15B88A]" />
              </div>
              <div className="mt-1 text-lg font-bold">
                {isOnline ? (cloudReachable ? 'Connected' : 'Checking...') : 'Offline Mode'}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 flex items-center justify-between">
                <span>Queue Status</span>
                <RefreshCw className="w-3.5 h-3.5 text-amber-500" />
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums">
                {pendingSyncCount} pending · {failedSyncCount} failed
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 flex items-center justify-between">
                <span>Free-Tier Quota</span>
                <ShieldAlert className="w-3.5 h-3.5 text-[#15B88A]" />
              </div>
              <div className="mt-1 text-lg font-bold">
                {quotaExceeded ? 'Quota Reached (Paused)' : 'Healthy'}
              </div>
              <div className="text-[11px] text-slate-500">
                Last Sync: {lastSyncAt ? formatDate(lastSyncAt) : 'Not synced yet'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleRetryFailed}
              disabled={isSyncing || !isOnline}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              Retry Failed Operations & Sync
            </button>
            <button
              onClick={refreshWorkspaceData}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              Refresh Local Cache
            </button>
          </div>

          {failedOps.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <h3 className="text-xs font-bold mb-2">Pending / Failed Sync Operations</h3>
              <div className="space-y-2 text-xs">
                {failedOps.map((op) => (
                  <div key={op.opId} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 flex justify-between gap-2">
                    <span className="font-mono">{op.collection}/{op.docId} ({op.operation})</span>
                    <span className="text-[#DC3545]">{op.lastError || op.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'devices' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#246BFD]" /> Registered Browser Terminals
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Device ID</th>
                  <th className="px-4 py-3 font-medium">Type & Platform</th>
                  <th className="px-4 py-3 font-medium">Last Active</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3 font-mono">{d.id}</td>
                    <td className="px-4 py-3 capitalize">{d.deviceType} · {d.deviceName}</td>
                    <td className="px-4 py-3 font-mono">{formatDate(d.lastActiveAt)}</td>
                    <td className={`px-4 py-3 font-semibold capitalize ${d.status === 'authorized' ? 'text-[#15B88A]' : 'text-[#DC3545]'}`}>
                      {d.status}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => toggleDeviceStatus(d)}
                        className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                      >
                        {d.status === 'authorized' ? 'Revoke' : 'Authorize'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
