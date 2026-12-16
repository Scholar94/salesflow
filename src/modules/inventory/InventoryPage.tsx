import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, PackagePlus, Search, X } from 'lucide-react';
import { adjustProductStock, executeBranchStockTransfer } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Product, StockMovement } from '../../types/erp';
import { formatCurrency, formatDate } from '../../utils/calculations';

export const InventoryPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    branches,
    products,
    stockMovements,
    stockTransfers,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';

  const [tab, setTab] = useState<'levels' | 'movements' | 'transfers'>('levels');
  const [search, setSearch] = useState('');
  const [adjProduct, setAdjProduct] = useState<Product | null>(null);
  const [adjType, setAdjType] = useState<StockMovement['type']>('adjustment_in');
  const [adjQty, setAdjQty] = useState(1);
  const [adjBranchId, setAdjBranchId] = useState(branches[0]?.id || 'default');
  const [adjNote, setAdjNote] = useState('');
  const [transferOpen, setTransferOpen] = useState(false);
  const [trfForm, setTrfForm] = useState({
    productId: '',
    fromBranchId: branches[0]?.id || '',
    toBranchId: branches[1]?.id || branches[0]?.id || '',
    quantity: 1,
    note: '',
  });
  const [feedback, setFeedback] = useState('');

  const valuation = useMemo(() => {
    const costVal = products.reduce((s, p) => s + Math.max(0, p.currentStock) * p.costPrice, 0);
    const retailVal = products.reduce((s, p) => s + Math.max(0, p.currentStock) * p.retailPrice, 0);
    const lowCount = products.filter((p) => p.currentStock > 0 && p.currentStock <= p.reorderLevel).length;
    const outCount = products.filter((p) => p.currentStock <= 0).length;
    return { costVal, retailVal, lowCount, outCount };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
    );
  }, [products, search]);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !adjProduct) return;
    const isOut = adjType === 'adjustment_out' || adjType === 'damaged' || adjType === 'expired';
    const delta = isOut ? -Math.abs(adjQty) : Math.abs(adjQty);
    try {
      await adjustProductStock({
        tenantId: activeTenant.id,
        product: adjProduct,
        branchId: adjBranchId || branches[0]?.id || 'default',
        delta,
        type: adjType,
        note: adjNote || 'Manual stock adjustment',
        allowNegative: Boolean(activeTenant.allowNegativeStock),
        userId: firebaseUser?.uid || activeMembership?.userId || 'user',
        userName: activeMembership?.displayName || 'Inventory Manager',
      });
      await refreshWorkspaceData();
      setAdjProduct(null);
      setFeedback(`Updated stock for ${adjProduct.name}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Stock adjustment failed.');
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const prod = products.find((p) => p.id === trfForm.productId);
    if (!prod) return;
    try {
      await executeBranchStockTransfer({
        tenantId: activeTenant.id,
        product: prod,
        fromBranchId: trfForm.fromBranchId,
        toBranchId: trfForm.toBranchId,
        quantity: trfForm.quantity,
        note: trfForm.note,
        userId: firebaseUser?.uid || activeMembership?.userId || 'user',
        userName: activeMembership?.displayName || 'Inventory Manager',
      });
      await refreshWorkspaceData();
      setTransferOpen(false);
      setFeedback(`Transferred ${trfForm.quantity} units of ${prod.name}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Transfer failed.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Inventory & Warehouse Control
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Cost Valuation {formatCurrency(valuation.costVal, currency)} · Retail Value{' '}
            {formatCurrency(valuation.retailVal, currency)} · {valuation.lowCount} low · {valuation.outCount} out of stock
          </p>
        </div>

        <button
          onClick={() => {
            setTrfForm({
              productId: products[0]?.id || '',
              fromBranchId: branches[0]?.id || '',
              toBranchId: branches[1]?.id || branches[0]?.id || '',
              quantity: 1,
              note: '',
            });
            setTransferOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" /> Branch Transfer
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200">
          {feedback}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          {(
            [
              ['levels', 'Stock Levels & Alerts'],
              ['movements', 'Movement Ledger'],
              ['transfers', 'Branch Transfers'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === k
                  ? 'bg-[#10213D] dark:bg-[#246BFD] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter SKU or item..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
      </div>

      {tab === 'levels' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 font-medium text-right">On Hand</th>
                  <th className="px-4 py-3 font-medium text-right">Reorder At</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Stock Value</th>
                  <th className="px-4 py-3 font-medium text-right">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredProducts.map((p) => {
                  const status =
                    p.currentStock <= 0
                      ? 'Out of Stock'
                      : p.currentStock <= p.reorderLevel
                        ? 'Reorder Needed'
                        : 'Healthy';
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="font-semibold">{p.name}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{p.sku}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                        {p.currentStock} {p.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{p.reorderLevel}</td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            status === 'Out of Stock'
                              ? 'text-[#DC3545] font-semibold'
                              : status === 'Reorder Needed'
                                ? 'text-[#F59E0B] font-semibold'
                                : 'text-[#15B88A]'
                          }
                        >
                          {status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatCurrency(Math.max(0, p.currentStock) * p.costPrice, currency)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => {
                            setAdjProduct(p);
                            setAdjQty(1);
                            setAdjNote('');
                          }}
                          className="inline-flex items-center gap-1 text-[#246BFD] hover:underline font-medium"
                        >
                          <PackagePlus className="w-3.5 h-3.5" /> Adjust
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'movements' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Movement</th>
                  <th className="px-4 py-3 font-medium text-right">Delta</th>
                  <th className="px-4 py-3 font-medium text-right">New Balance</th>
                  <th className="px-4 py-3 font-medium">Reference / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {stockMovements.slice(0, 60).map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5 font-mono">{formatDate(m.createdAt)}</td>
                    <td className="px-4 py-2.5 font-medium">{m.productName}</td>
                    <td className="px-4 py-2.5 capitalize">{m.type.replace('_', ' ')}</td>
                    <td className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${m.quantity >= 0 ? 'text-[#15B88A]' : 'text-[#DC3545]'}`}>
                      {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{m.newStock}</td>
                    <td className="px-4 py-2.5 text-slate-500">{m.note || m.referenceType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'transfers' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">From Branch</th>
                  <th className="px-4 py-3 font-medium">To Branch</th>
                  <th className="px-4 py-3 font-medium text-right">Qty</th>
                  <th className="px-4 py-3 font-medium">Authorized By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {stockTransfers.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 font-mono">{formatDate(t.createdAt)}</td>
                    <td className="px-4 py-2.5 font-medium">{t.productName}</td>
                    <td className="px-4 py-2.5">{branches.find((b) => b.id === t.fromBranchId)?.name || t.fromBranchId}</td>
                    <td className="px-4 py-2.5">{branches.find((b) => b.id === t.toBranchId)?.name || t.toBranchId}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{t.quantity}</td>
                    <td className="px-4 py-2.5">{t.authorizedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adjProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Adjust Stock · {adjProduct.name}</h3>
              <button onClick={() => setAdjProduct(null)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleAdjustSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Adjustment Type</label>
                <select value={adjType} onChange={(e) => setAdjType(e.target.value as StockMovement['type'])} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="adjustment_in">Stock Count Surplus / Add (+)</option>
                  <option value="adjustment_out">Stock Count Shrinkage / Remove (-)</option>
                  <option value="damaged">Damaged Stock (-)</option>
                  <option value="expired">Expired Stock (-)</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Quantity</label>
                  <input type="number" min={1} required value={adjQty} onChange={(e) => setAdjQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Branch</label>
                  <select value={adjBranchId} onChange={(e) => setAdjBranchId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Audit Reason / Note *</label>
                <input required value={adjNote} onChange={(e) => setAdjNote(e.target.value)} placeholder="e.g. Monthly cycle count variance" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAdjProduct(null)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Apply Adjustment</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {transferOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Branch Stock Transfer</h3>
              <button onClick={() => setTransferOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleTransferSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Product</label>
                <select value={trfForm.productId} onChange={(e) => setTrfForm({ ...trfForm, productId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.currentStock} total)</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">From Branch</label>
                  <select value={trfForm.fromBranchId} onChange={(e) => setTrfForm({ ...trfForm, fromBranchId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">To Branch</label>
                  <select value={trfForm.toBranchId} onChange={(e) => setTrfForm({ ...trfForm, toBranchId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Quantity</label>
                <input type="number" min={1} required value={trfForm.quantity} onChange={(e) => setTrfForm({ ...trfForm, quantity: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setTransferOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Transfer Stock</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
