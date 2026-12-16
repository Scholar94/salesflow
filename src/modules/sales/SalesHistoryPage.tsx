import React, { useMemo, useState } from 'react';
import { Eye, FileDown, RotateCcw, Search, X } from 'lucide-react';
import { DetailedReceiptModal } from '../../components/DetailedReceiptModal';
import {
  exportRefundCreditNotePdf,
  exportSaleInvoicePdf,
  exportTableToExcel,
} from '../../services/documentService';
import { processAdvancedRefund } from '../../services/paymentService';
import { useAppStore } from '../../store/useAppStore';
import { RefundDestination, RefundTransaction, Sale } from '../../types/erp';
import { formatCurrency, formatDate, hasRolePermission, roundMoney } from '../../utils/calculations';

export const SalesHistoryPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    activeBranchId,
    sales,
    refundTransactions,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // 6-Option Refund Modal State (§12)
  const [refundTarget, setRefundTarget] = useState<Sale | null>(null);
  const [refundAmt, setRefundAmt] = useState<number>(0);
  const [refundDest, setRefundDest] = useState<RefundDestination>('store_credit');
  const [refundRef, setRefundRef] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [lastRefund, setLastRefund] = useState<RefundTransaction | null>(null);
  const [selectedReceiptSale, setSelectedReceiptSale] = useState<Sale | null>(null);

  const canRefund =
    hasRolePermission(activeMembership?.role, 'refund_customers', activeMembership?.permissions) ||
    hasRolePermission(activeMembership?.role, 'refund', activeMembership?.permissions);
  const canExport = hasRolePermission(activeMembership?.role, 'export', activeMembership?.permissions);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (activeBranchId !== 'all' && s.branchId !== activeBranchId) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.invoiceNumber.toLowerCase().includes(q) ||
        (s.customerName || '').toLowerCase().includes(q) ||
        s.cashierName.toLowerCase().includes(q)
      );
    });
  }, [sales, activeBranchId, statusFilter, search]);

  const openRefundModal = (sale: Sale) => {
    const remainingRefundable = roundMoney(Math.max(0, sale.total - (sale.refundedAmount ?? 0)));
    setRefundTarget(sale);
    setRefundAmt(remainingRefundable);
    setRefundDest(sale.balanceDue > 0 && sale.customerId ? 'apply_to_debt' : sale.customerId ? 'store_credit' : 'cash');
    setRefundRef('');
    setRefundReason('');
    setError('');
  };

  const handleConfirmRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !refundTarget) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const res = await processAdvancedRefund({
        tenant: activeTenant,
        sale: refundTarget,
        refundAmount: refundAmt,
        refundDestination: refundDest,
        reference: refundRef,
        reason: refundReason || 'Customer return / refund',
        userId: firebaseUser?.uid || activeMembership?.userId || 'user',
        userName: activeMembership?.displayName || 'Manager',
        userRole: activeMembership?.role,
        userPermissions: activeMembership?.permissions,
      });
      await refreshWorkspaceData();
      setLastRefund(res.refund);
      setRefundTarget(null);
      setFeedback(
        `Processed ${res.refund.refundNumber} for ${refundTarget.invoiceNumber} via ${refundDest.replace(/_/g, ' ')}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refund failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportExcel = () => {
    exportTableToExcel(
      'Sales',
      'sales-transactions',
      filtered.map((s) => ({
        Invoice: s.invoiceNumber,
        Type: s.documentType,
        Date: formatDate(s.createdAt),
        Customer: s.customerName || 'Walk-in',
        Cashier: s.cashierName,
        PaymentMethod: s.paymentMethod,
        Subtotal: s.subtotal,
        Tax: s.taxTotal,
        Total: s.total,
        Paid: s.amountPaid,
        BalanceDue: s.balanceDue,
        Status: s.status,
      }))
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Sales, Invoices & Quotations
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filtered.length} transactions · Split payment breakdown, 6-option refunds & A4/Thermal PDFs
          </p>
        </div>

        {canExport && (
          <button
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <FileDown className="w-3.5 h-3.5" /> Export Excel
          </button>
        )}
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          {lastRefund && activeTenant && (
            <button
              onClick={() => exportRefundCreditNotePdf(lastRefund, activeTenant)}
              className="px-3 py-1 rounded bg-[#246BFD] text-white font-semibold"
            >
              Download Credit Note PDF
            </button>
          )}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice number, customer, cashier..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
        >
          <option value="all">All Statuses</option>
          <option value="completed">Completed</option>
          <option value="partially_refunded">Partially Refunded</option>
          <option value="draft">Draft / Quotation</option>
          <option value="refunded">Refunded</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Document</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Customer</th>
                <th className="px-4 py-3 font-medium">Method</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Total</th>
                <th className="px-4 py-3 font-medium text-right">Due</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    No matching sales records found.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold">{s.invoiceNumber}</div>
                      <div className="text-[11px] text-slate-400 uppercase">{s.documentType}</div>
                    </td>
                    <td className="px-4 py-3 font-mono">{formatDate(s.createdAt)}</td>
                    <td className="px-4 py-3">{s.customerName || 'Walk-in'}</td>
                    <td className="px-4 py-3 capitalize">
                      {s.paymentMethod.replace(/_/g, ' ')}
                      {s.payments?.length > 1 ? ` (${s.payments.length} splits)` : ''}
                    </td>
                    <td className="px-4 py-3 capitalize">
                      <span
                        className={
                          s.status === 'completed'
                            ? 'text-[#15B88A] font-medium'
                            : s.status === 'refunded'
                              ? 'text-[#DC3545] font-medium'
                              : 'text-amber-600 font-medium'
                        }
                      >
                        {s.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                      {formatCurrency(s.total, s.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F59E0B]">
                      {formatCurrency(s.balanceDue, s.currency)}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {activeTenant && (
                        <>
                          <button
                            onClick={() => setSelectedReceiptSale(s)}
                            className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
                          >
                            <Eye className="w-3 h-3" /> View
                          </button>
                          <button
                            onClick={() => exportSaleInvoicePdf(s, activeTenant, 'a4')}
                            className="text-[#246BFD] hover:underline"
                          >
                            A4 PDF
                          </button>
                          <button
                            onClick={() => exportSaleInvoicePdf(s, activeTenant, 'thermal')}
                            className="text-slate-600 dark:text-slate-300 hover:underline"
                          >
                            Receipt
                          </button>
                        </>
                      )}
                      {canRefund && (s.status === 'completed' || s.status === 'partially_refunded') && (
                        <button
                          onClick={() => openRefundModal(s)}
                          className="inline-flex items-center gap-1 text-[#DC3545] hover:underline"
                        >
                          <RotateCcw className="w-3 h-3" /> Refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Refund History Credit Notes */}
      {refundTransactions.length > 0 && activeTenant && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
          <h3 className="font-bold">Processed Refunds & Credit Notes ({refundTransactions.length})</h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {refundTransactions.slice(0, 10).map((r) => (
              <div key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-bold">{r.refundNumber}</span> · {r.invoiceNumber} ·{' '}
                  <span className="capitalize">{r.refundDestination.replace(/_/g, ' ')}</span> ·{' '}
                  <span className="text-slate-400">{r.reason}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold text-[#DC3545]">
                    {formatCurrency(r.refundAmount, activeTenant.baseCurrency)}
                  </span>
                  <button
                    onClick={() => exportRefundCreditNotePdf(r, activeTenant)}
                    className="text-[#246BFD] hover:underline"
                  >
                    Credit Note PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6-Destination Refund Modal (§12) */}
      {refundTarget && activeTenant && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#10213D] dark:text-white">
                Refund {refundTarget.invoiceNumber}
              </h3>
              <button onClick={() => setRefundTarget(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-red-700">
                {error}
              </div>
            )}

            <form onSubmit={handleConfirmRefund} className="space-y-3">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3 flex justify-between">
                <span>Max Refundable Remaining:</span>
                <strong className="font-mono">
                  {formatCurrency(
                    roundMoney(Math.max(0, refundTarget.total - (refundTarget.refundedAmount ?? 0))),
                    refundTarget.currency
                  )}
                </strong>
              </div>

              <div>
                <label className="block font-medium mb-1">Refund Destination (6 Options)</label>
                <select
                  value={refundDest}
                  onChange={(e) => setRefundDest(e.target.value as RefundDestination)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="cash">1. Refund via Cash Drawer (1000)</option>
                  <option value="bank_transfer">2. Bank Transfer Payout Record (1010)</option>
                  <option value="pos_card">3. POS / Card Reversal Record (1020)</option>
                  <option value="store_credit" disabled={!refundTarget.customerId}>
                    4. Convert to Customer Store Credit (2210)
                  </option>
                  <option value="apply_to_debt" disabled={!refundTarget.customerId}>
                    5. Reduce Outstanding Customer Debt (1100)
                  </option>
                  <option value="authorized_adjustment">6. Authorized Return Adjustment</option>
                </select>
              </div>

              <div>
                <label className="block font-medium mb-1">Refund Amount</label>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  max={roundMoney(Math.max(0, refundTarget.total - (refundTarget.refundedAmount ?? 0)))}
                  value={refundAmt}
                  onChange={(e) => setRefundAmt(Math.max(0, Number(e.target.value)))}
                  required
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">External Reference (optional)</label>
                <input
                  type="text"
                  value={refundRef}
                  onChange={(e) => setRefundRef(e.target.value)}
                  placeholder="Transfer / Terminal Reversal Ref"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Reason for Return / Refund *</label>
                <input
                  type="text"
                  required
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Defective item, wrong SKU, order cancelled..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRefundTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || refundAmt <= 0}
                  className="px-5 py-2 rounded-lg bg-[#DC3545] text-white font-semibold disabled:opacity-50"
                >
                  {busy ? 'Processing...' : 'Confirm Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedReceiptSale && activeTenant && (
        <DetailedReceiptModal
          sale={selectedReceiptSale}
          tenant={activeTenant}
          onClose={() => setSelectedReceiptSale(null)}
        />
      )}
    </div>
  );
};
