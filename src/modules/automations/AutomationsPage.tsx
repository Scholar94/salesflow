import React, { useState } from 'react';
import { MessageSquare, Play, Plus, X, Zap } from 'lucide-react';
import { saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { AutomationRule, NotificationItem } from '../../types/erp';
import { formatCurrency, formatDate, generateId } from '../../utils/calculations';

export const AutomationsPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    automationRules,
    products,
    customers,
    sales,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const [modalOpen, setModalOpen] = useState(false);
  const [lastRunSummary, setLastRunSummary] = useState('');

  const [form, setForm] = useState({
    name: '',
    trigger: 'low_stock' as AutomationRule['trigger'],
    channel: 'in_app' as AutomationRule['channel'],
    thresholdValue: 10,
  });

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const rule: AutomationRule = {
      id: generateId('aut'),
      tenantId: activeTenant.id,
      name: form.name.trim(),
      trigger: form.trigger,
      channel: form.channel,
      thresholdValue: form.thresholdValue,
      isEnabled: true,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('automationRules', rule, 'set');
    await refreshWorkspaceData();
    setModalOpen(false);
    setForm({ name: '', trigger: 'low_stock', channel: 'in_app', thresholdValue: 10 });
  };

  const toggleRule = async (rule: AutomationRule) => {
    await saveTenantEntity(
      'automationRules',
      { ...rule, isEnabled: !rule.isEnabled, updatedAt: new Date().toISOString(), updatedBy: userId },
      'set'
    );
    await refreshWorkspaceData();
  };

  const runChecksNow = async () => {
    if (!activeTenant) return;
    const now = new Date().toISOString();
    let createdCount = 0;

    for (const rule of automationRules.filter((r) => r.isEnabled)) {
      let msg = '';
      let category: NotificationItem['category'] = 'system';
      let route = '/';

      if (rule.trigger === 'low_stock') {
        const low = products.filter((p) => p.currentStock <= p.reorderLevel);
        if (low.length > 0) {
          msg = `${low.length} products require restocking (${low.slice(0, 3).map((x) => x.name).join(', ')}).`;
          category = 'stock';
          route = '/inventory';
        }
      } else if (rule.trigger === 'overdue_payment') {
        const debtors = customers.filter((c) => c.outstandingBalance > 0);
        if (debtors.length > 0) {
          const sum = debtors.reduce((s, c) => s + c.outstandingBalance, 0);
          msg = `${debtors.length} customers owe ${formatCurrency(sum, currency)} in open receivables.`;
          category = 'finance';
          route = '/crm';
        }
      } else if (rule.trigger === 'pending_quotation') {
        const drafts = sales.filter((s) => s.documentType === 'quotation' || s.status === 'draft');
        if (drafts.length > 0) {
          msg = `${drafts.length} open quotations awaiting customer conversion.`;
          category = 'sales';
          route = '/sales';
        }
      } else if (rule.trigger === 'daily_summary') {
        const today = now.slice(0, 10);
        const todaySales = sales.filter((s) => s.createdAt.startsWith(today) && s.status === 'completed');
        msg = `Today summary: ${todaySales.length} completed orders totaling ${formatCurrency(
          todaySales.reduce((a, b) => a + b.total, 0),
          currency
        )}.`;
        category = 'sales';
        route = '/reports';
      }

      if (msg) {
        await saveTenantEntity(
          'notifications',
          {
            id: generateId('ntf'),
            tenantId: activeTenant.id,
            title: `Automation: ${rule.name}`,
            message: msg,
            category,
            severity: 'info',
            isRead: false,
            actionRoute: route,
            createdAt: now,
            updatedAt: now,
            createdBy: userId,
          },
          'set'
        );
        createdCount++;
      }

      await saveTenantEntity(
        'automationRules',
        { ...rule, lastRunAt: now, updatedAt: now, updatedBy: userId },
        'set'
      );
    }

    await refreshWorkspaceData();
    setLastRunSummary(`Evaluated ${automationRules.filter((r) => r.isEnabled).length} active rules · Created ${createdCount} notification(s).`);
  };

  const debtors = customers.filter((c) => c.outstandingBalance > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Automated Notifications & Follow-Up Rules
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Rule-driven in-app alerts and direct user-initiated WhatsApp / Email follow-ups
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={runChecksNow}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#15B88A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-600"
          >
            <Play className="w-3.5 h-3.5" /> Run Checks Now
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="w-3.5 h-3.5" /> New Rule
          </button>
        </div>
      </div>

      {lastRunSummary && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
          {lastRunSummary}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Zap className="w-4 h-4 text-[#246BFD]" /> Configured Rules ({automationRules.length})
          </h3>
          {automationRules.length === 0 ? (
            <p className="text-xs text-slate-500">No automation rules configured yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {automationRules.map((r) => (
                <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold">{r.name}</div>
                    <div className="text-[11px] text-slate-500">
                      Trigger: {r.trigger.replace('_', ' ')} · Channel: {r.channel.replace('_', ' ')}
                      {r.lastRunAt ? ` · Last run: ${formatDate(r.lastRunAt)}` : ''}
                    </div>
                  </div>
                  <button
                    onClick={() => toggleRule(r)}
                    className={`px-3 py-1 rounded text-[11px] font-semibold ${
                      r.isEnabled
                        ? 'bg-[#15B88A] text-white'
                        : 'border border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {r.isEnabled ? 'Enabled' : 'Paused'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Ready-to-Send Customer Follow-ups */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#15B88A]" /> Overdue Balance Outreach
          </h3>
          {debtors.length === 0 ? (
            <p className="text-xs text-slate-500">No overdue customer balances to follow up.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {debtors.map((c) => {
                const msg = encodeURIComponent(
                  `Hello ${c.fullName}, this is a friendly reminder from ${activeTenant?.name || 'us'} regarding your open balance of ${formatCurrency(c.outstandingBalance, currency)}.`
                );
                const cleanPhone = c.phone.replace(/[^0-9]/g, '');
                return (
                  <div key={c.id} className="py-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{c.fullName}</div>
                      <div className="text-[11px] font-mono text-[#DC3545]">
                        Due: {formatCurrency(c.outstandingBalance, currency)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {cleanPhone && (
                        <a
                          href={`https://wa.me/${cleanPhone}?text=${msg}`}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2.5 py-1 rounded bg-[#15B88A] text-white text-[11px] font-medium"
                        >
                          WhatsApp
                        </a>
                      )}
                      {c.email && (
                        <a
                          href={`mailto:${c.email}?subject=Payment Reminder&body=${msg}`}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                        >
                          Email
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Create Automation Rule</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleAddRule} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Rule Name *</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Daily End-of-Day Sales Digest" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Trigger Event</label>
                <select value={form.trigger} onChange={(e) => setForm({ ...form, trigger: e.target.value as AutomationRule['trigger'] })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="low_stock">Low / Out of Stock</option>
                  <option value="overdue_payment">Overdue Customer Payments</option>
                  <option value="pending_quotation">Pending Quotations</option>
                  <option value="daily_summary">Daily Sales Summary</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Delivery Channel</label>
                <select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as AutomationRule['channel'] })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="in_app">In-App Notification Center</option>
                  <option value="whatsapp_link">WhatsApp Outreach Link</option>
                  <option value="email_link">Email Outreach Link</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Rule</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
