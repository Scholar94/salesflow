import React, { useMemo, useState } from 'react';
import { Award, Gift, Plus, X } from 'lucide-react';
import { appendAuditLog, saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Customer, LoyaltyTransaction } from '../../types/erp';
import { formatCurrency, formatDate, generateId } from '../../utils/calculations';

function resolveLoyaltyTier(points: number): Customer['loyaltyTier'] {
  if (points >= 5000) return 'Platinum';
  if (points >= 2000) return 'Gold';
  if (points >= 500) return 'Silver';
  return 'Bronze';
}

export const LoyaltyPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    customers,
    loyaltyTransactions,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Manager';

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    customerId: customers[0]?.id || '',
    type: 'adjust' as LoyaltyTransaction['type'],
    points: 100,
    description: 'Manual loyalty bonus',
  });

  const stats = useMemo(() => {
    const totalPoints = customers.reduce((s, c) => s + c.loyaltyPoints, 0);
    const tierCounts = { Bronze: 0, Silver: 0, Gold: 0, Platinum: 0 };
    for (const c of customers) {
      const tier = resolveLoyaltyTier(c.loyaltyPoints) || 'Bronze';
      tierCounts[tier]++;
    }
    return { totalPoints, tierCounts };
  }, [customers]);

  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const cust = customers.find((c) => c.id === (form.customerId || customers[0]?.id));
    if (!cust) return;
    const delta = form.type === 'redeem' ? -Math.abs(form.points) : Number(form.points);
    const nextPoints = Math.max(0, cust.loyaltyPoints + delta);
    const now = new Date().toISOString();

    await saveTenantEntity(
      'customers',
      {
        ...cust,
        loyaltyPoints: nextPoints,
        loyaltyTier: resolveLoyaltyTier(nextPoints),
        updatedAt: now,
        updatedBy: userId,
      },
      'set'
    );

    const tx: LoyaltyTransaction = {
      id: generateId('loy'),
      tenantId: activeTenant.id,
      customerId: cust.id,
      customerName: cust.fullName,
      type: form.type,
      points: delta,
      description: form.description.trim() || 'Loyalty points adjustment',
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('loyaltyTransactions', tx, 'set');
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: `Loyalty ${delta >= 0 ? '+' : ''}${delta} pts for ${cust.fullName}`.slice(0, 100),
      entityType: 'customer',
      entityId: cust.id,
    });
    await refreshWorkspaceData();
    setModalOpen(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Loyalty Tiers & Customer Rewards
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Automatic points earning (1 pt per 100 {currency} spent), tier progression, and reward redemptions
          </p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="w-3.5 h-3.5" /> Adjust / Redeem Points
        </button>
      </div>

      {/* Tier Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">Outstanding Points Liability</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#246BFD]">
            {stats.totalPoints.toLocaleString()} pts
          </div>
        </div>
        {(['Bronze', 'Silver', 'Gold', 'Platinum'] as const).map((tier) => (
          <div key={tier} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{tier} Tier</span>
              <Award className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums">{stats.tierCounts[tier]} members</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Top Loyalty Members */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold flex items-center gap-2">
            <Gift className="w-4 h-4 text-[#15B88A]" /> Member Balances & Tiers
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-2.5 font-medium">Customer</th>
                  <th className="px-4 py-2.5 font-medium">Tier</th>
                  <th className="px-4 py-2.5 font-medium text-right">Lifetime Spend</th>
                  <th className="px-4 py-2.5 font-medium text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {[...customers]
                  .sort((a, b) => b.loyaltyPoints - a.loyaltyPoints)
                  .slice(0, 12)
                  .map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5 font-semibold">{c.fullName}</td>
                      <td className="px-4 py-2.5">{c.loyaltyTier || resolveLoyaltyTier(c.loyaltyPoints)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatCurrency(c.totalPurchases, currency)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-[#246BFD]">
                        {c.loyaltyPoints.toLocaleString()}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Points Ledger */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
            Loyalty Points Activity ({loyaltyTransactions.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 font-medium">Customer</th>
                  <th className="px-4 py-2.5 font-medium">Description</th>
                  <th className="px-4 py-2.5 font-medium text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loyaltyTransactions.slice(0, 15).map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-4 py-2.5 font-mono">{formatDate(tx.createdAt)}</td>
                    <td className="px-4 py-2.5 font-medium">{tx.customerName}</td>
                    <td className="px-4 py-2.5 text-slate-500">{tx.description}</td>
                    <td className={`px-4 py-2.5 text-right font-mono tabular-nums font-bold ${tx.points >= 0 ? 'text-[#15B88A]' : 'text-[#DC3545]'}`}>
                      {tx.points >= 0 ? `+${tx.points}` : tx.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Adjust or Redeem Loyalty Points</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleAdjustPoints} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Customer</label>
                <select value={form.customerId || customers[0]?.id || ''} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.fullName} ({c.loyaltyPoints} pts)</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Action</label>
                  <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as LoyaltyTransaction['type'] })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    <option value="adjust">Award Bonus Points</option>
                    <option value="redeem">Redeem Points</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Points</label>
                  <input type="number" min={1} required value={form.points} onChange={(e) => setForm({ ...form, points: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Note</label>
                <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Apply Points</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
