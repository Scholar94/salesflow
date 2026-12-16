import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  Plus,
  Printer,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import {
  exportReportPdf,
  exportTableToCsv,
  exportTableToExcel,
} from '../../services/documentService';
import { saveTenantEntity } from '../../services/erpService';
import {
  resolveReconciliationDiscrepancy,
  reversePaymentTransaction,
  runPaymentReconciliation,
  verifyPaymentReference,
} from '../../services/paymentService';
import { useAppStore } from '../../store/useAppStore';
import { CustomPaymentMethod } from '../../types/erp';
import {
  formatCurrency,
  formatDate,
  generateId,
  hasRolePermission,
  roundMoney,
} from '../../utils/calculations';

type HubTab = 'analytics' | 'reconciliation' | 'ledger';
type ReportType =
  | 'payment_method'
  | 'split_payment'
  | 'customer_debt'
  | 'customer_credit'
  | 'advance_payment'
  | 'store_credit'
  | 'refund'
  | 'debt_collection'
  | 'payment_allocation'
  | 'cashier_payment'
  | 'branch_payment';

const REPORT_LABELS: Record<ReportType, string> = {
  payment_method: '1. Payment Method Report',
  split_payment: '2. Split Payment Report',
  customer_debt: '3. Customer Debt Report',
  customer_credit: '4. Customer Credit Report',
  advance_payment: '5. Advance Payment Report',
  store_credit: '6. Store Credit Report',
  refund: '7. Refund Report',
  debt_collection: '8. Debt Collection Report',
  payment_allocation: '9. Payment Allocation Report',
  cashier_payment: '10. Cashier Payment Report',
  branch_payment: '11. Branch Payment Report',
};

export const PaymentHubPage: React.FC<{ initialTab?: HubTab }> = ({ initialTab = 'analytics' }) => {
  const {
    activeTenant,
    activeMembership,
    activeBranchId,
    branches,
    customers,
    customerCreditLimits,
    customerAdvancePayments,
    storeCreditAccounts,
    storeCreditTransactions,
    paymentTransactions,
    paymentAllocations,
    paymentMethods,
    paymentReferences,
    customerDebtRecords,
    debtCollections,
    refundTransactions,
    paymentReconciliations,
    sales,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();

  const cur = activeTenant?.baseCurrency || 'NGN';
  const role = activeMembership?.role;
  const permissions = activeMembership?.permissions;
  const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Manager';

  const canReconcile = hasRolePermission(role, 'reconcile_payments', permissions);
  const canReverse = hasRolePermission(role, 'reverse_payments', permissions);
  const canManageMethods =
    hasRolePermission(role, 'system_settings', permissions) ||
    hasRolePermission(role, 'finance_access', permissions);

  const [tab, setTab] = useState<HubTab>(initialTab);
  const [reportType, setReportType] = useState<ReportType>('payment_method');
  const [branchFilter, setBranchFilter] = useState<string>(activeBranchId);
  const [startDate, setStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Custom Payment Method State
  const [newMethodName, setNewMethodName] = useState('');
  const [newMethodCode, setNewMethodCode] = useState('');
  const [newMethodRequiresRef, setNewMethodRequiresRef] = useState(true);

  const matchScope = (branchId?: string, dateIso?: string) => {
    if (branchFilter !== 'all' && branchId && branchId !== branchFilter) return false;
    if (dateIso) {
      const ms = new Date(dateIso).getTime();
      const sMs = startDate ? new Date(startDate).getTime() : 0;
      const eMs = endDate ? new Date(endDate).getTime() + 86400000 : Infinity;
      if (ms < sMs || ms > eMs) return false;
    }
    return true;
  };

  // All 12 Required Financial KPIs (§15)
  const kpis = useMemo(() => {
    const scopedAllocs = paymentAllocations.filter(
      (a) => a.confirmationStatus !== 'reversed' && matchScope(a.branchId, a.paymentDate)
    );
    const scopedRefunds = refundTransactions.filter((r) => matchScope(r.branchId, r.refundDate));
    const scopedCollections = debtCollections.filter((c) => matchScope(c.branchId, c.collectionDate));

    const cashReceived = roundMoney(scopedAllocs.filter((a) => a.method === 'cash').reduce((s, a) => s + a.amount, 0));
    const bankTransfersReceived = roundMoney(
      scopedAllocs.filter((a) => a.method === 'bank_transfer' || a.method === 'mobile_money').reduce((s, a) => s + a.amount, 0)
    );
    const posCardReceived = roundMoney(
      scopedAllocs.filter((a) => a.method === 'debit_card' || a.method === 'credit_card').reduce((s, a) => s + a.amount, 0)
    );
    const storeCreditIssued = roundMoney(
      storeCreditTransactions
        .filter((t) => t.type.startsWith('issue_') || t.type === 'overpayment_credit')
        .reduce((s, t) => s + t.amount, 0)
    );
    const storeCreditRedeemed = roundMoney(
      scopedAllocs.filter((a) => a.method === 'store_credit').reduce((s, a) => s + a.amount, 0)
    );
    const advancesCollected = roundMoney(
      customerAdvancePayments.reduce((s, a) => s + a.originalAmount, 0)
    );
    const advancesUsed = roundMoney(
      scopedAllocs.filter((a) => a.method === 'advance_payment').reduce((s, a) => s + a.amount, 0)
    );
    const creditSalesIssued = roundMoney(
      scopedAllocs.filter((a) => a.method === 'customer_credit').reduce((s, a) => s + a.amount, 0)
    );
    const debtRecovered = roundMoney(scopedCollections.reduce((s, c) => s + c.totalCollected, 0));
    const overdueDebt = roundMoney(
      customerDebtRecords
        .filter((d) => d.remainingDebt > 0 && (d.status === 'overdue' || new Date(d.dueDate).getTime() < Date.now()))
        .reduce((s, d) => s + d.remainingDebt, 0)
    );
    const refundsIssued = roundMoney(scopedRefunds.reduce((s, r) => s + r.refundAmount, 0));
    const unreconciledAmount = roundMoney(
      scopedAllocs.filter((a) => !a.reconciled).reduce((s, a) => s + a.amount, 0)
    );

    return {
      cashReceived,
      bankTransfersReceived,
      posCardReceived,
      storeCreditIssued,
      storeCreditRedeemed,
      advancesCollected,
      advancesUsed,
      creditSalesIssued,
      debtRecovered,
      overdueDebt,
      refundsIssued,
      unreconciledAmount,
    };
  }, [
    paymentAllocations,
    refundTransactions,
    debtCollections,
    storeCreditTransactions,
    customerAdvancePayments,
    customerDebtRecords,
    branchFilter,
    startDate,
    endDate,
  ]);

  // Dynamic Dataset for the 11 Reports
  const reportData = useMemo((): { columns: string[]; rows: (string | number)[][] } => {
    const scopedAllocs = paymentAllocations.filter(
      (a) => a.confirmationStatus !== 'reversed' && matchScope(a.branchId, a.paymentDate)
    );
    const branchName = (bId: string) => branches.find((b) => b.id === bId)?.name || bId;

    switch (reportType) {
      case 'payment_method': {
        const grouped = new Map<string, { count: number; total: number }>();
        for (const a of scopedAllocs) {
          const k = a.customMethodName || a.method.replace(/_/g, ' ').toUpperCase();
          const curVal = grouped.get(k) || { count: 0, total: 0 };
          grouped.set(k, { count: curVal.count + 1, total: roundMoney(curVal.total + a.amount) });
        }
        return {
          columns: ['Method', 'Count', 'Total Amount'],
          rows: Array.from(grouped.entries()).map(([m, v]) => [m, v.count, formatCurrency(v.total, cur)]),
        };
      }
      case 'split_payment': {
        const splits = paymentTransactions.filter(
          (p) => (p.paymentType === 'split' || p.paymentType === 'partial') && matchScope(p.branchId, p.transactionDate)
        );
        return {
          columns: ['Tx #', 'Invoice', 'Customer', 'Total', 'Cash', 'Transfer', 'Card', 'Credit'],
          rows: splits.map((p) => [
            p.transactionNumber,
            p.invoiceNumber || '—',
            p.customerName || 'Walk-in',
            formatCurrency(p.totalPayable, cur),
            formatCurrency(p.cashReceived, cur),
            formatCurrency(p.bankTransferReceived, cur),
            formatCurrency(p.posCardReceived, cur),
            formatCurrency(p.customerDebtCreated, cur),
          ]),
        };
      }
      case 'customer_debt': {
        return {
          columns: ['Customer', 'Invoice', 'Original Debt', 'Paid', 'Remaining', 'Due Date', 'Status'],
          rows: customerDebtRecords.map((d) => [
            d.customerName,
            d.invoiceNumber,
            formatCurrency(d.originalDebtAmount, cur),
            formatCurrency(d.amountPaid, cur),
            formatCurrency(d.remainingDebt, cur),
            formatDate(d.dueDate),
            d.status.toUpperCase(),
          ]),
        };
      }
      case 'customer_credit': {
        return {
          columns: ['Customer', 'Credit Limit', 'Outstanding Debt', 'Available Credit', 'Terms', 'Status'],
          rows: customers.map((c) => {
            const ctrl = customerCreditLimits.find((x) => x.customerId === c.id);
            const limit = ctrl?.creditLimit ?? c.creditLimit ?? 0;
            return [
              c.fullName,
              formatCurrency(limit, cur),
              formatCurrency(c.outstandingBalance, cur),
              formatCurrency(Math.max(0, limit - c.outstandingBalance), cur),
              ctrl?.paymentTerms || c.paymentTerms || '30d',
              (ctrl?.creditStatus || c.creditStatus || 'active').toUpperCase(),
            ];
          }),
        };
      }
      case 'advance_payment': {
        return {
          columns: ['Receipt #', 'Customer', 'Original', 'Used', 'Refunded', 'Remaining', 'Status'],
          rows: customerAdvancePayments.map((a) => [
            a.receiptNumber,
            a.customerName,
            formatCurrency(a.originalAmount, cur),
            formatCurrency(a.usedAmount, cur),
            formatCurrency(a.refundedAmount, cur),
            formatCurrency(a.remainingAmount, cur),
            a.status.toUpperCase(),
          ]),
        };
      }
      case 'store_credit': {
        return {
          columns: ['Customer', 'Issued', 'Redeemed', 'Expired/Rev', 'Available', 'Status'],
          rows: storeCreditAccounts.map((s) => [
            s.customerName,
            formatCurrency(s.totalIssued, cur),
            formatCurrency(s.totalRedeemed, cur),
            formatCurrency(s.totalExpired + s.totalReversed, cur),
            formatCurrency(s.availableBalance, cur),
            s.status.toUpperCase(),
          ]),
        };
      }
      case 'refund': {
        return {
          columns: ['Credit Note', 'Invoice', 'Customer', 'Destination', 'Amount', 'Date', 'Processed By'],
          rows: refundTransactions.map((r) => [
            r.refundNumber,
            r.invoiceNumber,
            r.customerName || 'Walk-in',
            r.refundDestination.replace(/_/g, ' ').toUpperCase(),
            formatCurrency(r.refundAmount, cur),
            formatDate(r.refundDate),
            r.processedByName,
          ]),
        };
      }
      case 'debt_collection': {
        return {
          columns: ['Receipt #', 'Customer', 'Mode', 'Invoices', 'Collected', 'Date', 'Recorded By'],
          rows: debtCollections.map((d) => [
            d.receiptNumber,
            d.customerName,
            d.allocationMode,
            d.allocatedInvoices.map((i) => i.invoiceNumber).join(', ') || 'General',
            formatCurrency(d.totalCollected, cur),
            formatDate(d.collectionDate),
            d.recordedByName,
          ]),
        };
      }
      case 'payment_allocation': {
        return {
          columns: ['Date', 'Method', 'Amount', 'Reference', 'Status', 'Reconciled', 'Recorded By'],
          rows: scopedAllocs.map((a) => [
            formatDate(a.paymentDate),
            a.customMethodName || a.method.replace(/_/g, ' ').toUpperCase(),
            formatCurrency(a.amount, cur),
            a.reference || '—',
            a.confirmationStatus.replace(/_/g, ' '),
            a.reconciled ? 'YES' : 'NO',
            a.recordedByName,
          ]),
        };
      }
      case 'cashier_payment': {
        const grouped = new Map<string, { count: number; total: number }>();
        for (const a of scopedAllocs) {
          const curVal = grouped.get(a.recordedByName) || { count: 0, total: 0 };
          grouped.set(a.recordedByName, { count: curVal.count + 1, total: roundMoney(curVal.total + a.amount) });
        }
        return {
          columns: ['Cashier / Staff', 'Allocations Count', 'Total Value Processed'],
          rows: Array.from(grouped.entries()).map(([name, v]) => [name, v.count, formatCurrency(v.total, cur)]),
        };
      }
      case 'branch_payment': {
        const grouped = new Map<string, { count: number; total: number }>();
        for (const a of scopedAllocs) {
          const bn = branchName(a.branchId);
          const curVal = grouped.get(bn) || { count: 0, total: 0 };
          grouped.set(bn, { count: curVal.count + 1, total: roundMoney(curVal.total + a.amount) });
        }
        return {
          columns: ['Branch', 'Allocations Count', 'Total Value'],
          rows: Array.from(grouped.entries()).map(([bn, v]) => [bn, v.count, formatCurrency(v.total, cur)]),
        };
      }
    }
  }, [
    reportType,
    paymentAllocations,
    paymentTransactions,
    customerDebtRecords,
    customers,
    customerCreditLimits,
    customerAdvancePayments,
    storeCreditAccounts,
    refundTransactions,
    debtCollections,
    branches,
    branchFilter,
    startDate,
    endDate,
    cur,
  ]);

  const handleRunReconciliation = async () => {
    if (!activeTenant) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const rec = await runPaymentReconciliation({
        tenantId: activeTenant.id,
        branchId: branchFilter,
        periodStart: startDate,
        periodEnd: endDate,
        userId: uid,
        userName,
        userRole: role,
        userPermissions: permissions,
      });
      await refreshWorkspaceData();
      setFeedback(
        `Reconciliation completed: ${rec.discrepancyCount} open discrepancy item(s) flagged.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reconciliation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustomMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !canManageMethods || !newMethodName.trim()) return;
    const now = new Date().toISOString();
    const rec: CustomPaymentMethod = {
      id: generateId('pm'),
      tenantId: activeTenant.id,
      name: newMethodName.trim(),
      code: (newMethodCode || newMethodName.slice(0, 6)).toUpperCase(),
      requiresReference: newMethodRequiresRef,
      accountCode: '1010',
      isActive: true,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    };
    await saveTenantEntity('paymentMethods', rec, 'set');
    await refreshWorkspaceData();
    setNewMethodName('');
    setNewMethodCode('');
    setFeedback(`Added custom payment method "${rec.name}".`);
  };

  if (!activeTenant) return null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Payment Intelligence, Reports & Reconciliation Centre
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            12 Real-time Payment KPIs · 11 Financial Reports · Bank & Terminal Manual Verification & Discrepancy Audit
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          {(
            [
              ['analytics', 'KPIs & 11 Reports'],
              ['reconciliation', 'Reconciliation & Verification'],
              ['ledger', 'Payment Ledger & Methods'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium ${
                tab === k ? 'bg-[#246BFD] text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs">
        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
        >
          <option value="all">All Branches</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
        />
        <span className="text-slate-400">to</span>
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
        />
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {/* TAB 1: ANALYTICS KPIs & 11 REPORTS */}
      {tab === 'analytics' && (
        <div className="space-y-5">
          {/* 12 KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
            {[
              ['Cash Received', kpis.cashReceived, 'text-[#15B88A]'],
              ['Bank Transfers', kpis.bankTransfersReceived, 'text-[#246BFD]'],
              ['POS / Card', kpis.posCardReceived, 'text-[#246BFD]'],
              ['Store Credit Issued', kpis.storeCreditIssued, 'text-emerald-600'],
              ['Store Credit Redeemed', kpis.storeCreditRedeemed, 'text-emerald-600'],
              ['Advances Collected', kpis.advancesCollected, 'text-blue-600'],
              ['Advances Used', kpis.advancesUsed, 'text-blue-600'],
              ['Credit Sales Issued', kpis.creditSalesIssued, 'text-amber-600'],
              ['Debt Recovered', kpis.debtRecovered, 'text-[#15B88A]'],
              ['Overdue Debt', kpis.overdueDebt, 'text-[#DC3545]'],
              ['Refunds Issued', kpis.refundsIssued, 'text-[#DC3545]'],
              ['Unreconciled Amt', kpis.unreconciledAmount, 'text-amber-700'],
            ].map(([label, val, color]) => (
              <div
                key={String(label)}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3"
              >
                <div className="text-[11px] text-slate-500">{label}</div>
                <div className={`mt-1 text-sm font-bold font-mono tabular-nums ${color}`}>
                  {formatCurrency(Number(val), cur)}
                </div>
              </div>
            ))}
          </div>

          {/* 11 Reports Center */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#246BFD]" />
                <select
                  value={reportType}
                  onChange={(e) => setReportType(e.target.value as ReportType)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-bold"
                >
                  {(Object.keys(REPORT_LABELS) as ReportType[]).map((rk) => (
                    <option key={rk} value={rk}>
                      {REPORT_LABELS[rk]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
                <button
                  onClick={() =>
                    exportReportPdf({
                      title: REPORT_LABELS[reportType],
                      tenant: activeTenant,
                      columns: reportData.columns,
                      rows: reportData.rows,
                      filename: `SF360-${reportType}`,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <FileDown className="w-3.5 h-3.5 text-[#DC3545]" /> PDF
                </button>
                <button
                  onClick={() =>
                    exportTableToExcel(
                      reportType,
                      `SF360-${reportType}`,
                      reportData.rows.map((r) => {
                        const obj: Record<string, string | number> = {};
                        reportData.columns.forEach((col, i) => {
                          obj[col] = r[i];
                        });
                        return obj;
                      })
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#15B88A]" /> Excel
                </button>
                <button
                  onClick={() =>
                    exportTableToCsv(
                      `SF360-${reportType}`,
                      reportData.rows.map((r) => {
                        const obj: Record<string, string | number> = {};
                        reportData.columns.forEach((col, i) => {
                          obj[col] = r[i];
                        });
                        return obj;
                      })
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#246BFD] text-white"
                >
                  CSV
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    {reportData.columns.map((c) => (
                      <th key={c} className="py-2.5 px-3 font-medium">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {reportData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={reportData.columns.length} className="py-8 text-center text-slate-400">
                        No matching records for this report period.
                      </td>
                    </tr>
                  ) : (
                    reportData.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        {row.map((cell, ci) => (
                          <td key={ci} className="py-2 px-3">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: RECONCILIATION & MANUAL BANK/CARD VERIFICATION (§13) */}
      {tab === 'reconciliation' && (
        <div className="space-y-5 text-xs">
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                Zero-gateway internal ledger: Cash, bank transfer, and POS/card tenders are recorded locally as{' '}
                <strong>Recorded (Unverified)</strong> until verified against your bank statement or terminal batch slip.
              </span>
            </div>
            <button
              type="button"
              disabled={busy || !canReconcile}
              onClick={handleRunReconciliation}
              className="px-4 py-2 rounded-lg bg-[#246BFD] text-white font-semibold shrink-0 disabled:opacity-50"
            >
              Run Period Reconciliation
            </button>
          </div>

          {/* Reference Verification Queue */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold">
              Recorded Bank Transfer & POS Reference Queue ({paymentReferences.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Method</th>
                    <th className="py-2 px-3">Reference #</th>
                    <th className="py-2 px-3">Customer</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paymentReferences.map((ref) => (
                    <tr key={ref.id}>
                      <td className="py-2 px-3">{formatDate(ref.createdAt)}</td>
                      <td className="py-2 px-3 capitalize">{ref.method.replace('_', ' ')}</td>
                      <td className="py-2 px-3 font-mono font-semibold">{ref.referenceNumber}</td>
                      <td className="py-2 px-3">{ref.customerName || 'Walk-in'}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">
                        {formatCurrency(ref.amount, cur)}
                      </td>
                      <td className="py-2 px-3 capitalize">
                        <span
                          className={
                            ref.verificationStatus === 'verified'
                              ? 'text-[#15B88A] font-semibold'
                              : ref.verificationStatus === 'disputed' ||
                                  ref.verificationStatus === 'duplicate_flagged'
                                ? 'text-[#DC3545] font-semibold'
                                : 'text-amber-600 font-semibold'
                          }
                        >
                          {ref.verificationStatus.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right space-x-2">
                        {ref.verificationStatus !== 'verified' && canReconcile && (
                          <>
                            <button
                              onClick={async () => {
                                await verifyPaymentReference({
                                  tenantId: activeTenant.id,
                                  refRecord: ref,
                                  verificationStatus: 'verified',
                                  userId: uid,
                                  userName,
                                  userRole: role,
                                  userPermissions: permissions,
                                });
                                await refreshWorkspaceData();
                                setFeedback(`Verified reference ${ref.referenceNumber}.`);
                              }}
                              className="text-[#15B88A] font-semibold hover:underline"
                            >
                              Verify
                            </button>
                            <button
                              onClick={async () => {
                                await verifyPaymentReference({
                                  tenantId: activeTenant.id,
                                  refRecord: ref,
                                  verificationStatus: 'disputed',
                                  userId: uid,
                                  userName,
                                  userRole: role,
                                  userPermissions: permissions,
                                });
                                await refreshWorkspaceData();
                                setFeedback(`Flagged reference ${ref.referenceNumber} as disputed.`);
                              }}
                              className="text-[#DC3545] hover:underline"
                            >
                              Dispute
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Reconciliation Runs & Discrepancy Resolution */}
          <div className="space-y-3">
            {paymentReconciliations.map((rec) => (
              <div
                key={rec.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm">
                      Reconciliation · {rec.periodStart} to {rec.periodEnd}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Expected: {formatCurrency(rec.expectedTotal, cur)} · Recorded:{' '}
                      {formatCurrency(rec.recordedTotal, cur)} · Open Discrepancies:{' '}
                      <strong className={rec.discrepancyCount > 0 ? 'text-[#DC3545]' : 'text-[#15B88A]'}>
                        {rec.discrepancyCount}
                      </strong>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 font-semibold uppercase">
                    {rec.status}
                  </span>
                </div>

                {rec.discrepancies.length > 0 && (
                  <div className="space-y-1.5">
                    {rec.discrepancies.map((d) => (
                      <div
                        key={d.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                      >
                        <div>
                          <span className="font-semibold uppercase text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 mr-2">
                            {d.category.replace(/_/g, ' ')}
                          </span>
                          <span>{d.description}</span>
                          {d.resolved && (
                            <span className="ml-2 text-[#15B88A] font-semibold">
                              (Resolved by {d.resolvedBy}: {d.resolutionNote})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold">{formatCurrency(d.amount, cur)}</span>
                          {!d.resolved && canReconcile && (
                            <button
                              onClick={async () => {
                                await resolveReconciliationDiscrepancy({
                                  reconciliation: rec,
                                  discrepancyId: d.id,
                                  resolutionNote: 'Verified manually by finance manager',
                                  userId: uid,
                                  userName,
                                });
                                await refreshWorkspaceData();
                              }}
                              className="px-2.5 py-1 rounded bg-[#15B88A] text-white font-semibold"
                            >
                              Resolve
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: PAYMENT TRANSACTIONS & CUSTOM PAYMENT METHODS */}
      {tab === 'ledger' && (
        <div className="space-y-5 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold">Configurable Payment Methods</h3>
            {canManageMethods && (
              <form onSubmit={handleAddCustomMethod} className="flex flex-wrap items-center gap-2">
                <input
                  required
                  value={newMethodName}
                  onChange={(e) => setNewMethodName(e.target.value)}
                  placeholder="Method Name (e.g. Corporate Cheque, Voucher)"
                  className="flex-1 min-w-[200px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
                <input
                  value={newMethodCode}
                  onChange={(e) => setNewMethodCode(e.target.value)}
                  placeholder="Code (e.g. CHQ)"
                  className="w-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono uppercase"
                />
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={newMethodRequiresRef}
                    onChange={(e) => setNewMethodRequiresRef(e.target.checked)}
                  />
                  Require Ref #
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#246BFD] text-white font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Method
                </button>
              </form>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              {paymentMethods.map((pm) => (
                <button
                  key={pm.id}
                  disabled={!canManageMethods}
                  onClick={async () => {
                    if (!canManageMethods) return;
                    await saveTenantEntity('paymentMethods', { ...pm, isActive: !pm.isActive }, 'set');
                    await refreshWorkspaceData();
                  }}
                  className={`px-3 py-1.5 rounded-lg border font-medium disabled:cursor-default ${
                    pm.isActive
                      ? 'border-[#15B88A] bg-emerald-50 dark:bg-emerald-950/30 text-[#15B88A]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-400 line-through'
                  }`}
                >
                  {pm.name} ({pm.code})
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">Tx #</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Source</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3 text-right">Payable</th>
                  <th className="py-2.5 px-3 text-right">Cash</th>
                  <th className="py-2.5 px-3 text-right">Transfer</th>
                  <th className="py-2.5 px-3 text-right">Card</th>
                  <th className="py-2.5 px-3 text-right">Debt</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paymentTransactions.map((pt) => (
                  <tr key={pt.id}>
                    <td className="py-2 px-3 font-mono font-semibold">{pt.transactionNumber}</td>
                    <td className="py-2 px-3">{formatDate(pt.transactionDate)}</td>
                    <td className="py-2 px-3 capitalize">
                      {pt.sourceType.replace('_', ' ')} {pt.invoiceNumber ? `(${pt.invoiceNumber})` : ''}
                    </td>
                    <td className="py-2 px-3">{pt.customerName || 'Walk-in'}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatCurrency(pt.totalPayable, cur)}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatCurrency(pt.cashReceived, cur)}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatCurrency(pt.bankTransferReceived, cur)}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatCurrency(pt.posCardReceived, cur)}</td>
                    <td className="py-2 px-3 text-right font-mono text-[#DC3545]">
                      {formatCurrency(pt.customerDebtCreated, cur)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {canReverse && (
                        <button
                          onClick={async () => {
                            await reversePaymentTransaction({
                              tenantId: activeTenant.id,
                              paymentTransaction: pt,
                              reason: 'Manual payment reversal from Payment Ledger',
                              userId: uid,
                              userName,
                              userRole: role,
                              userPermissions: permissions,
                            });
                            await refreshWorkspaceData();
                            setFeedback(`Marked allocations of ${pt.transactionNumber} as reversed.`);
                          }}
                          className="inline-flex items-center gap-1 text-[#DC3545] hover:underline"
                        >
                          <RotateCcw className="w-3 h-3" /> Reverse
                        </button>
                      )}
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
