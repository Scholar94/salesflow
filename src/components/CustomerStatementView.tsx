import React, { useMemo, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Share2,
} from 'lucide-react';
import {
  exportCustomerStatementPdf,
  exportTableToCsv,
  exportTableToExcel,
  shareDocumentText,
} from '../services/documentService';
import {
  Customer,
  CustomerAccount,
  CustomerAccountTransaction,
  CustomerCreditLimit,
  StoreCreditAccount,
  Tenant,
} from '../types/erp';
import { formatCurrency, formatDate } from '../utils/calculations';

interface CustomerStatementViewProps {
  tenant: Tenant;
  customer: Customer;
  account?: CustomerAccount;
  creditControl?: CustomerCreditLimit;
  storeCredit?: StoreCreditAccount;
  transactions: CustomerAccountTransaction[];
  canExport?: boolean;
}

type PeriodPreset = 'all' | 'today' | 'week' | 'month' | 'last_month' | 'custom';

export const CustomerStatementView: React.FC<CustomerStatementViewProps> = ({
  tenant,
  customer,
  account,
  creditControl,
  storeCredit,
  transactions,
  canExport = true,
}) => {
  const cur = tenant.baseCurrency || 'NGN';
  const [preset, setPreset] = useState<PeriodPreset>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [ledgerFilter, setLedgerFilter] = useState<string>('all');
  const [shareNote, setShareNote] = useState('');

  const outstandingDebt = account?.outstandingDebt ?? customer.outstandingBalance ?? 0;
  const advanceBalance = account?.advanceBalance ?? customer.advanceBalance ?? 0;
  const storeCreditBalance = storeCredit?.availableBalance ?? account?.storeCreditBalance ?? customer.storeCreditBalance ?? 0;
  const creditLimit = creditControl?.creditLimit ?? account?.creditLimit ?? customer.creditLimit ?? 0;
  const availableCredit = account?.availableCredit ?? Math.max(0, creditLimit - outstandingDebt);
  const overdueAmount = account?.overdueAmount ?? customer.overdueAmount ?? 0;
  const creditStatus = account?.creditStatus ?? customer.creditStatus ?? 'good_standing';

  const filteredTx = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return transactions
      .filter((t) => t.customerId === customer.id)
      .filter((t) => ledgerFilter === 'all' || t.ledgerType === ledgerFilter)
      .filter((t) => {
        const ms = new Date(t.transactionDate).getTime();
        if (preset === 'today') return ms >= startOfToday;
        if (preset === 'week') return ms >= startOfToday - 7 * 86400000;
        if (preset === 'month') {
          return ms >= new Date(now.getFullYear(), now.getMonth(), 1).getTime();
        }
        if (preset === 'last_month') {
          const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
          const prevEnd = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
          return ms >= prevStart && ms < prevEnd;
        }
        if (preset === 'custom') {
          const afterStart = !customStart || ms >= new Date(customStart).getTime();
          const beforeEnd = !customEnd || ms <= new Date(customEnd).getTime() + 86400000;
          return afterStart && beforeEnd;
        }
        return true;
      })
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
  }, [transactions, customer.id, ledgerFilter, preset, customStart, customEnd]);

  const effectiveAccount: CustomerAccount = account || {
    id: `cac_${customer.id}`,
    tenantId: tenant.id,
    customerId: customer.id,
    customerName: customer.fullName,
    totalDebits: customer.totalDebits ?? outstandingDebt,
    totalCredits: customer.totalCredits ?? customer.totalPayments ?? 0,
    totalPurchases: customer.totalPurchases,
    totalPayments: customer.totalPayments ?? 0,
    outstandingDebt,
    advanceBalance,
    storeCreditBalance,
    creditLimit,
    availableCredit,
    overdueAmount,
    creditStatus,
    lastPaymentDate: customer.lastPaymentDate,
    lastPurchaseDate: customer.lastPurchaseDate,
    balanceVersion: 1,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
    createdBy: customer.createdBy,
  };

  const handleExportRows = () =>
    filteredTx.map((t) => ({
      Date: formatDate(t.transactionDate),
      TxID: t.id,
      Ledger: t.ledgerType.toUpperCase(),
      Invoice: t.invoiceNumber || '',
      Description: t.description,
      Debit: t.entryDirection === 'debit' ? t.amount : 0,
      Credit: t.entryDirection === 'credit' ? t.amount : 0,
      DebtBalance: t.runningDebtBalance,
      AdvanceBalance: t.runningAdvanceBalance,
      StoreCreditBalance: t.runningStoreCreditBalance,
      Method: t.paymentMethod || '',
      Reference: t.reference || '',
      RecordedBy: t.recordedByName,
    }));

  const handleShare = async () => {
    const summaryText = [
      `${tenant.name} — Customer Account Statement`,
      `Customer: ${customer.fullName}`,
      `Outstanding Debt: ${formatCurrency(outstandingDebt, cur)}`,
      `Advance Deposit Balance: ${formatCurrency(advanceBalance, cur)}`,
      `Available Store Credit: ${formatCurrency(storeCreditBalance, cur)}`,
      `Credit Limit: ${formatCurrency(creditLimit, cur)} (Available: ${formatCurrency(availableCredit, cur)})`,
      `Transactions Shown: ${filteredTx.length}`,
    ].join('\n');
    const res = await shareDocumentText({
      title: `Account Statement - ${customer.fullName}`,
      text: summaryText,
    });
    setShareNote(res === 'shared' ? 'Shared via system share sheet.' : 'Statement summary copied to clipboard.');
    setTimeout(() => setShareNote(''), 3000);
  };

  return (
    <div className="space-y-4">
      {/* 4 Separate Ledger Balance Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 p-3.5">
          <div className="text-[11px] font-semibold text-red-700 dark:text-red-300">
            Outstanding Debt (AR)
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#DC3545]">
            {formatCurrency(outstandingDebt, cur)}
          </div>
          <div className="text-[11px] text-red-600/80 dark:text-red-300/80 mt-0.5">
            Overdue: {formatCurrency(overdueAmount, cur)}
          </div>
        </div>

        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5">
          <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            Credit Limit & Facility
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
            {formatCurrency(creditLimit, cur)}
          </div>
          <div className="text-[11px] text-amber-700/80 dark:text-amber-300/80 mt-0.5">
            Available: {formatCurrency(availableCredit, cur)} · {creditStatus.replace(/_/g, ' ')}
          </div>
        </div>

        <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3.5">
          <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
            Advance Payment Balance
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#246BFD]">
            {formatCurrency(advanceBalance, cur)}
          </div>
          <div className="text-[11px] text-blue-600/80 dark:text-blue-300/80 mt-0.5">
            Held under Customer Deposits (2200)
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5">
          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            Available Store Credit
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#15B88A]">
            {formatCurrency(storeCreditBalance, cur)}
          </div>
          <div className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80 mt-0.5">
            Status: {storeCredit?.status || 'active'}
            {storeCredit?.expiresAt ? ` · Exp ${formatDate(storeCredit.expiresAt)}` : ''}
          </div>
        </div>
      </div>

      {/* Account Totals Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs">
        <div>
          <span className="text-slate-400 block text-[11px]">Total Debits</span>
          <span className="font-mono font-semibold">{formatCurrency(effectiveAccount.totalDebits, cur)}</span>
        </div>
        <div>
          <span className="text-slate-400 block text-[11px]">Total Credits</span>
          <span className="font-mono font-semibold">{formatCurrency(effectiveAccount.totalCredits, cur)}</span>
        </div>
        <div>
          <span className="text-slate-400 block text-[11px]">Total Purchases</span>
          <span className="font-mono font-semibold">{formatCurrency(effectiveAccount.totalPurchases, cur)}</span>
        </div>
        <div>
          <span className="text-slate-400 block text-[11px]">Total Payments</span>
          <span className="font-mono font-semibold">{formatCurrency(effectiveAccount.totalPayments, cur)}</span>
        </div>
        <div>
          <span className="text-slate-400 block text-[11px]">Last Purchase</span>
          <span className="font-medium">
            {effectiveAccount.lastPurchaseDate ? formatDate(effectiveAccount.lastPurchaseDate) : '—'}
          </span>
        </div>
        <div>
          <span className="text-slate-400 block text-[11px]">Last Payment</span>
          <span className="font-medium">
            {effectiveAccount.lastPaymentDate ? formatDate(effectiveAccount.lastPaymentDate) : '—'}
          </span>
        </div>
      </div>

      {/* Filter & Export Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All'],
              ['today', 'Today'],
              ['week', 'This Week'],
              ['month', 'This Month'],
              ['last_month', 'Last Month'],
              ['custom', 'Custom'],
            ] as [PeriodPreset, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPreset(key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium ${
                preset === key
                  ? 'bg-[#10213D] dark:bg-[#246BFD] text-white'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
          <select
            value={ledgerFilter}
            onChange={(e) => setLedgerFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs"
          >
            <option value="all">All Ledgers</option>
            <option value="sale">Sales Invoices</option>
            <option value="debt">Debt & Payments</option>
            <option value="advance">Advance Deposits</option>
            <option value="store_credit">Store Credit</option>
            <option value="refund">Refunds</option>
          </select>
        </div>

        {canExport && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button
              type="button"
              onClick={() =>
                exportCustomerStatementPdf({
                  tenant,
                  customer,
                  account: effectiveAccount,
                  transactions: filteredTx,
                  periodLabel: preset.toUpperCase(),
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FileText className="w-3.5 h-3.5 text-[#DC3545]" /> PDF
            </button>
            <button
              type="button"
              onClick={() =>
                exportTableToExcel(
                  'Statement',
                  `Statement-${customer.fullName.replace(/\s+/g, '_')}`,
                  handleExportRows()
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#15B88A]" /> Excel
            </button>
            <button
              type="button"
              onClick={() =>
                exportTableToCsv(
                  `Statement-${customer.fullName.replace(/\s+/g, '_')}`,
                  handleExportRows()
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5 text-[#246BFD]" /> CSV
            </button>
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#246BFD] text-white text-xs font-medium"
            >
              <Share2 className="w-3.5 h-3.5" /> Share
            </button>
          </div>
        )}
      </div>

      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1"
          />
        </div>
      )}

      {shareNote && (
        <div className="text-xs text-[#15B88A] font-medium">{shareNote}</div>
      )}

      {/* Statement Table */}
      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="py-2.5 px-3">Date</th>
              <th className="py-2.5 px-3">Invoice / Ref</th>
              <th className="py-2.5 px-3">Ledger</th>
              <th className="py-2.5 px-3">Description</th>
              <th className="py-2.5 px-3 text-right">Debit</th>
              <th className="py-2.5 px-3 text-right">Credit</th>
              <th className="py-2.5 px-3 text-right">Debt Bal</th>
              <th className="py-2.5 px-3">Method</th>
              <th className="py-2.5 px-3">Recorded By</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredTx.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-8 text-center text-slate-400">
                  No ledger entries found for the selected filters.
                </td>
              </tr>
            ) : (
              filteredTx.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2 px-3 whitespace-nowrap">{formatDate(tx.transactionDate)}</td>
                  <td className="py-2 px-3 font-mono text-[11px]">
                    {tx.invoiceNumber || tx.reference || tx.id.slice(0, 10)}
                  </td>
                  <td className="py-2 px-3 capitalize">{tx.ledgerType.replace('_', ' ')}</td>
                  <td className="py-2 px-3 max-w-xs truncate">{tx.description}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#DC3545]">
                    {tx.entryDirection === 'debit' ? formatCurrency(tx.amount, cur) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#15B88A]">
                    {tx.entryDirection === 'credit' ? formatCurrency(tx.amount, cur) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                    {formatCurrency(tx.runningDebtBalance, cur)}
                  </td>
                  <td className="py-2 px-3 capitalize">
                    {tx.paymentMethod ? tx.paymentMethod.replace(/_/g, ' ') : '—'}
                  </td>
                  <td className="py-2 px-3">{tx.recordedByName}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
