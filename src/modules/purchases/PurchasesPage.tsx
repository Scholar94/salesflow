import React, { useMemo, useState } from 'react';
import { CheckCircle2, CreditCard, PackageCheck, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  receivePurchaseOrder,
  recordSupplierDebtPayment,
  returnPurchaseOrder,
  saveTenantEntity,
} from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { PaymentMethodType, PurchaseItem, PurchaseOrder } from '../../types/erp';
import { formatCurrency, formatDate, generateId, roundMoney } from '../../utils/calculations';

interface DraftPoLine {
  productId: string;
  quantity: number;
  unitCost: number;
}

export const PurchasesPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    purchaseOrders,
    suppliers,
    products,
    branches,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';
  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Procurement';

  const [modalOpen, setModalOpen] = useState(false);
  const [payPo, setPayPo] = useState<PurchaseOrder | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<PaymentMethodType>('bank_transfer');
  const [payRef, setPayRef] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const [supplierId, setSupplierId] = useState('');
  const [branchId, setBranchId] = useState(branches[0]?.id || '');
  const [lines, setLines] = useState<DraftPoLine[]>([]);
  const [notes, setNotes] = useState('');

  const draftTotal = useMemo(
    () => roundMoney(lines.reduce((s, l) => s + l.quantity * l.unitCost, 0)),
    [lines]
  );

  const openCreateModal = () => {
    setError('');
    setSupplierId(suppliers[0]?.id || '');
    setBranchId(branches[0]?.id || '');
    const firstProd = products[0];
    setLines(
      firstProd ? [{ productId: firstProd.id, quantity: 10, unitCost: firstProd.costPrice }] : []
    );
    setNotes('');
    setModalOpen(true);
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    setError('');
    const sup = suppliers.find((s) => s.id === supplierId);
    if (!sup || lines.length === 0) {
      setError('Select a supplier and at least one product line.');
      return;
    }

    const items: PurchaseItem[] = [];
    for (const l of lines) {
      const prod = products.find((p) => p.id === l.productId);
      if (!prod) continue;
      items.push({
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku,
        quantity: Math.max(1, l.quantity),
        unitCost: Math.max(0, l.unitCost),
        total: roundMoney(Math.max(1, l.quantity) * Math.max(0, l.unitCost)),
      });
    }
    if (items.length === 0) return;

    const total = roundMoney(items.reduce((s, i) => s + i.total, 0));
    const now = new Date().toISOString();
    const po: PurchaseOrder = {
      id: generateId('po'),
      tenantId: activeTenant.id,
      poNumber: `PO-${new Date().getFullYear()}-${String(purchaseOrders.length + 1).padStart(4, '0')}`,
      supplierId: sup.id,
      supplierName: sup.company || sup.name,
      branchId: branchId || branches[0]?.id || 'default',
      items,
      subtotal: total,
      taxTotal: 0,
      total,
      amountPaid: 0,
      status: 'requested',
      notes,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };

    await saveTenantEntity('purchaseOrders', po, 'set');
    await refreshWorkspaceData();
    setModalOpen(false);
    setFeedback(`Created multi-line Purchase Order ${po.poNumber} (${items.length} items).`);
  };

  const handleApprove = async (po: PurchaseOrder) => {
    await saveTenantEntity(
      'purchaseOrders',
      { ...po, status: 'approved', updatedAt: new Date().toISOString() },
      'set'
    );
    await refreshWorkspaceData();
  };

  const handleReceive = async (po: PurchaseOrder) => {
    if (!activeTenant) return;
    setError('');
    try {
      await receivePurchaseOrder({
        tenantId: activeTenant.id,
        po,
        userId,
        userName,
      });
      await refreshWorkspaceData();
      setFeedback(`GRN completed for ${po.poNumber}: inventory incremented & Accounts Payable posted.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to receive PO.');
    }
  };

  const handleReturnPo = async (po: PurchaseOrder) => {
    if (!activeTenant) return;
    setError('');
    try {
      await returnPurchaseOrder({
        tenantId: activeTenant.id,
        po,
        userId,
        userName,
        reason: 'Supplier credit / defective batch return',
      });
      await refreshWorkspaceData();
      setFeedback(`Returned ${po.poNumber}: stock reversed & supplier debit/AP adjustment posted.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to return PO.');
    }
  };

  const handleRecordPoPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !payPo) return;
    setError('');
    const sup = suppliers.find((s) => s.id === payPo.supplierId);
    if (!sup) {
      setError('Linked supplier record not found.');
      return;
    }
    try {
      await recordSupplierDebtPayment({
        tenantId: activeTenant.id,
        supplier: sup,
        purchaseOrderId: payPo.id,
        amount: payAmount,
        method: payMethod,
        reference: payRef,
        note: `Payment against ${payPo.poNumber}`,
        userId,
        userName,
      });
      await refreshWorkspaceData();
      setFeedback(`Recorded payment of ${formatCurrency(payAmount, currency)} for ${payPo.poNumber}.`);
      setPayPo(null);
      setPayRef('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record supplier payment.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Purchasing & Procurement (GRN)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Multi-item Purchase Requests → Approval → Goods Received Note → Payments & Returns
          </p>
        </div>
        <button
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="w-3.5 h-3.5" /> New Purchase Request
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">PO Number</th>
                <th className="px-4 py-3 font-medium">Supplier</th>
                <th className="px-4 py-3 font-medium">Items</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Total / Paid</th>
                <th className="px-4 py-3 font-medium text-right">Workflow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {purchaseOrders.map((po) => {
                const unpaid = roundMoney(Math.max(0, po.total - po.amountPaid));
                return (
                  <tr key={po.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono font-semibold">{po.poNumber}</td>
                    <td className="px-4 py-3">{po.supplierName}</td>
                    <td className="px-4 py-3">
                      {po.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}
                    </td>
                    <td className="px-4 py-3 font-mono">{formatDate(po.createdAt)}</td>
                    <td className="px-4 py-3 capitalize font-medium">{po.status}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <div className="font-semibold">{formatCurrency(po.total, currency)}</div>
                      {po.status === 'received' && (
                        <div className={`text-[11px] ${unpaid > 0 ? 'text-[#F59E0B]' : 'text-[#15B88A]'}`}>
                          {unpaid > 0 ? `Due ${formatCurrency(unpaid, currency)}` : 'Paid'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {po.status === 'requested' && (
                        <button
                          onClick={() => handleApprove(po)}
                          className="inline-flex items-center gap-1 text-[#246BFD] font-medium hover:underline"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                      )}
                      {(po.status === 'approved' || po.status === 'ordered') && (
                        <button
                          onClick={() => handleReceive(po)}
                          className="inline-flex items-center gap-1 text-[#15B88A] font-semibold hover:underline"
                        >
                          <PackageCheck className="w-3.5 h-3.5" /> Receive GRN
                        </button>
                      )}
                      {po.status === 'received' && unpaid > 0 && (
                        <button
                          onClick={() => {
                            setPayPo(po);
                            setPayAmount(unpaid);
                          }}
                          className="inline-flex items-center gap-1 text-[#246BFD] font-medium hover:underline"
                        >
                          <CreditCard className="w-3.5 h-3.5" /> Pay
                        </button>
                      )}
                      {po.status === 'received' && (
                        <button
                          onClick={() => handleReturnPo(po)}
                          className="inline-flex items-center gap-1 text-[#DC3545] font-medium hover:underline"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Return
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Multi-Item PO Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Create Multi-Line Purchase Request</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreatePo} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Supplier *</label>
                  <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company || s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Receiving Branch</label>
                  <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Order Line Items</span>
                  <button
                    type="button"
                    onClick={() => {
                      const p = products[0];
                      if (!p) return;
                      setLines((prev) => [...prev, { productId: p.id, quantity: 5, unitCost: p.costPrice }]);
                    }}
                    className="text-[#246BFD] font-medium hover:underline"
                  >
                    + Add Line Item
                  </button>
                </div>

                {lines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={line.productId}
                      onChange={(e) => {
                        const p = products.find((x) => x.id === e.target.value);
                        setLines((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, productId: e.target.value, unitCost: p?.costPrice ?? item.unitCost }
                              : item
                          )
                        );
                      }}
                      className="col-span-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                    >
                      {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={line.quantity}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, quantity: Math.max(1, Number(e.target.value)) } : item
                          )
                        )
                      }
                      className="col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-2 font-mono text-right"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.unitCost}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, unitCost: Math.max(0, Number(e.target.value)) } : item
                          )
                        )
                      }
                      className="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-2 font-mono text-right"
                    />
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-slate-400 hover:text-[#DC3545] flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-between items-center p-3 rounded-lg bg-slate-50 dark:bg-slate-950 font-bold">
                <span>PO Total ({lines.length} lines)</span>
                <span className="font-mono text-[#246BFD]">{formatCurrency(draftTotal, currency)}</span>
              </div>

              <div>
                <label className="block font-medium mb-1">Notes</label>
                <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Submit PO</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PO Payment Modal */}
      {payPo && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Record Supplier Payment · {payPo.poNumber}</h3>
              <button onClick={() => setPayPo(null)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleRecordPoPayment} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Amount ({currency})</label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Payment Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethodType)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                  <option value="debit_card">Debit Card</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Reference</label>
                <input
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Transfer reference (optional)"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPayPo(null)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#15B88A] text-white font-semibold">Record Payment</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
