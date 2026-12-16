import React, { useMemo, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { Download, Lock, Plus, RotateCcw, X } from 'lucide-react';
import { DEMO_TENANT_ID } from '../../constants/erp';
import { db } from '../../database/firebase';
import { localDb } from '../../offline/db';
import { exportReportPdf, exportTableToExcel } from '../../services/documentService';
import {
  appendAuditLog,
  postJournalEntry,
  reverseJournalEntry,
  saveTenantEntity,
} from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Account, JournalLine, Tenant } from '../../types/erp';
import {
  calculateProfitability,
  formatCurrency,
  formatDate,
  generateId,
  hasRolePermission,
  isJournalBalanced,
  roundMoney,
} from '../../utils/calculations';

type AccountingTab = 'coa' | 'journals' | 'trial_balance' | 'pnl' | 'balance_sheet';

export const AccountingPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    accounts,
    journalEntries,
    sales,
    expenses,
    firebaseUser,
    isDemoMode,
    switchTenant,
    refreshWorkspaceData,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Accountant';
  const canCreate = hasRolePermission(activeMembership?.role, 'create', activeMembership?.permissions);
  const canFinance = hasRolePermission(activeMembership?.role, 'finance_access', activeMembership?.permissions);

  const [tab, setTab] = useState<AccountingTab>('coa');
  const [acctModalOpen, setAcctModalOpen] = useState(false);
  const [jeModalOpen, setJeModalOpen] = useState(false);
  const [error, setError] = useState('');
  const [lockDateInput, setLockDateInput] = useState(activeTenant?.accountingLockDate || '');
  const [budgetInput, setBudgetInput] = useState(activeTenant?.monthlyExpenseBudget || 0);
  const [govSaved, setGovSaved] = useState('');

  const [acctForm, setAcctForm] = useState({
    code: '',
    name: '',
    type: 'asset' as Account['type'],
  });

  const [jeDescription, setJeDescription] = useState('');
  const [jeLines, setJeLines] = useState<JournalLine[]>([
    { accountCode: '1010', accountName: 'Bank Accounts', debit: 0, credit: 0 },
    { accountCode: '3000', accountName: 'Owner Capital', debit: 0, credit: 0 },
  ]);

  const reversedIds = useMemo(() => {
    const set = new Set<string>();
    for (const je of journalEntries) {
      if (je.reversedEntryId) set.add(je.reversedEntryId);
    }
    return set;
  }, [journalEntries]);

  const trialBalance = useMemo(() => {
    const rows = accounts.map((a) => {
      const isDebitNormal = a.type === 'asset' || a.type === 'expense';
      const debit = isDebitNormal ? (a.balance >= 0 ? a.balance : 0) : a.balance < 0 ? Math.abs(a.balance) : 0;
      const credit = !isDebitNormal ? (a.balance >= 0 ? a.balance : 0) : a.balance < 0 ? Math.abs(a.balance) : 0;
      return {
        ...a,
        debit: roundMoney(debit),
        credit: roundMoney(credit),
      };
    });
    const totalDebit = roundMoney(rows.reduce((s, r) => s + r.debit, 0));
    const totalCredit = roundMoney(rows.reduce((s, r) => s + r.credit, 0));
    return { rows, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.05 };
  }, [accounts]);

  const pnl = useMemo(() => {
    const expTotal = expenses.reduce((s, e) => s + e.amount, 0);
    return calculateProfitability({
      completedSales: sales,
      operatingExpensesTotal: expTotal,
    });
  }, [sales, expenses]);

  const balanceSheet = useMemo(() => {
    const assets = accounts.filter((a) => a.type === 'asset');
    const liabilities = accounts.filter((a) => a.type === 'liability');
    const equity = accounts.filter((a) => a.type === 'equity');
    const totalAssets = roundMoney(assets.reduce((s, a) => s + a.balance, 0));
    const totalLiabilities = roundMoney(liabilities.reduce((s, a) => s + a.balance, 0));
    const totalEquityAccounts = roundMoney(equity.reduce((s, a) => s + a.balance, 0));
    const currentNetProfit = pnl.netProfit;
    const totalEquityAndProfit = roundMoney(totalEquityAccounts + currentNetProfit);
    const totalLiabilitiesAndEquity = roundMoney(totalLiabilities + totalEquityAndProfit);
    return {
      assets,
      liabilities,
      equity,
      totalAssets,
      totalLiabilities,
      totalEquityAccounts,
      currentNetProfit,
      totalEquityAndProfit,
      totalLiabilitiesAndEquity,
    };
  }, [accounts, pnl.netProfit]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    setError('');
    if (accounts.some((a) => a.code === acctForm.code.trim())) {
      setError('An account with this code already exists.');
      return;
    }
    const now = new Date().toISOString();
    const newAcct: Account = {
      id: `${activeTenant.id}_acct_${acctForm.code.trim()}`,
      tenantId: activeTenant.id,
      code: acctForm.code.trim(),
      name: acctForm.name.trim(),
      type: acctForm.type,
      balance: 0,
      isSystem: false,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('accounts', newAcct, 'set');
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: `Created account ${newAcct.code} ${newAcct.name}`.slice(0, 100),
      entityType: 'account',
      entityId: newAcct.id,
    });
    await refreshWorkspaceData();
    setAcctModalOpen(false);
    setAcctForm({ code: '', name: '', type: 'asset' });
  };

  const handleSaveGovernance = async () => {
    if (!activeTenant) return;
    const updated: Tenant = {
      ...activeTenant,
      accountingLockDate: lockDateInput || undefined,
      monthlyExpenseBudget: Math.max(0, Number(budgetInput) || 0),
      updatedAt: new Date().toISOString(),
    };
    await localDb.tenants.put(updated);
    if (!isDemoMode && activeTenant.id !== DEMO_TENANT_ID && firebaseUser?.emailVerified && navigator.onLine) {
      await setDoc(doc(db, 'tenants', activeTenant.id), updated);
    }
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: `Updated fiscal controls (lock ${lockDateInput || 'none'}, budget ${budgetInput})`.slice(0, 100),
      entityType: 'tenant',
      entityId: activeTenant.id,
    });
    await switchTenant(activeTenant.id);
    setGovSaved('Period lock & expense budget saved.');
  };

  const handlePostManualJe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    setError('');
    const today = new Date().toISOString().slice(0, 10);
    if (activeTenant.accountingLockDate && today <= activeTenant.accountingLockDate) {
      setError(`Accounting period is locked through ${activeTenant.accountingLockDate}. Unlock period to post.`);
      return;
    }
    const validLines = jeLines.filter((l) => l.debit > 0 || l.credit > 0);
    if (!isJournalBalanced({ lines: validLines })) {
      setError('Debits and Credits must match and include at least 2 lines.');
      return;
    }
    try {
      const je = await postJournalEntry({
        tenantId: activeTenant.id,
        userId,
        description: jeDescription.trim() || 'Manual Journal Entry',
        sourceType: 'manual',
        sourceId: generateId('man'),
        lines: validLines,
      });
      await appendAuditLog({
        tenantId: activeTenant.id,
        userId,
        userName,
        action: `Posted manual journal ${je.entryNumber}`.slice(0, 100),
        entityType: 'journalEntry',
        entityId: je.id,
      });
      await refreshWorkspaceData();
      setJeModalOpen(false);
      setJeDescription('');
      setJeLines([
        { accountCode: accounts[0]?.code || '1010', accountName: accounts[0]?.name || 'Bank Accounts', debit: 0, credit: 0 },
        { accountCode: accounts[6]?.code || '3000', accountName: accounts[6]?.name || 'Owner Capital', debit: 0, credit: 0 },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post journal entry.');
    }
  };

  const handleReverseJe = async (entryId: string) => {
    if (!activeTenant) return;
    const entry = journalEntries.find((j) => j.id === entryId);
    if (!entry) return;
    setError('');
    try {
      await reverseJournalEntry({
        tenantId: activeTenant.id,
        entry,
        userId,
        userName,
      });
      await refreshWorkspaceData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reverse entry.');
    }
  };

  const handleExportStatements = (kind: 'pdf' | 'xlsx') => {
    if (!activeTenant) return;
    if (kind === 'xlsx') {
      exportTableToExcel(
        'Trial Balance',
        `${activeTenant.name}-accounting-ledger.xlsx`,
        trialBalance.rows.map((r) => ({
          Code: r.code,
          Account: r.name,
          Type: r.type,
          Debit: r.debit,
          Credit: r.credit,
          NetBalance: r.balance,
        }))
      );
      return;
    }
    exportReportPdf({
      title: 'Accounting Statements & Trial Balance',
      tenant: activeTenant,
      columns: ['Code', 'Account', 'Type', 'Debit', 'Credit'],
      rows: [
        ...trialBalance.rows.map((r) => [
          r.code,
          r.name,
          r.type.toUpperCase(),
          formatCurrency(r.debit, currency),
          formatCurrency(r.credit, currency),
        ]),
        ['TOTAL', '', '', formatCurrency(trialBalance.totalDebit, currency), formatCurrency(trialBalance.totalCredit, currency)],
      ],
      summaryLines: [
        `Net Sales Revenue: ${formatCurrency(pnl.netSalesRevenue, currency)}`,
        `Cost of Goods Sold: ${formatCurrency(pnl.cogs, currency)}`,
        `Gross Profit: ${formatCurrency(pnl.grossProfit, currency)} (${pnl.grossMarginPct}%)`,
        `Operating Expenses: ${formatCurrency(pnl.operatingExpenses, currency)}`,
        `Net Profit: ${formatCurrency(pnl.netProfit, currency)}`,
      ],
      filename: `${activeTenant.name}-accounting-statements.pdf`,
    });
  };

  const jeDebitSum = roundMoney(jeLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const jeCreditSum = roundMoney(jeLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Double-Entry Accounting & General Ledger
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Chart of accounts, immutable journal entries, trial balance, profit & loss, and balance sheet
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => handleExportStatements('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" /> Excel
          </button>
          <button
            onClick={() => handleExportStatements('pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" /> PDF Statements
          </button>
          {(canCreate || canFinance) && (
            <>
              <button
                onClick={() => {
                  setError('');
                  setAcctModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" /> New Account
              </button>
              <button
                onClick={() => {
                  setError('');
                  setJeModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" /> Manual Journal Entry
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {govSaved && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
          {govSaved}
        </div>
      )}

      {/* Fiscal Period Lock & Monthly Expense Budget */}
      {canFinance && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-end gap-4 text-xs">
          <div>
            <label className="flex items-center gap-1 font-medium text-slate-500 mb-1">
              <Lock className="w-3.5 h-3.5" /> Accounting Period Lock Date
            </label>
            <input
              type="date"
              value={lockDateInput}
              onChange={(e) => setLockDateInput(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-500 mb-1">
              Monthly Operating Expense Budget ({currency})
            </label>
            <input
              type="number"
              min={0}
              value={budgetInput}
              onChange={(e) => setBudgetInput(Number(e.target.value))}
              className="w-44 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 font-mono"
            />
          </div>
          <button
            type="button"
            onClick={handleSaveGovernance}
            className="px-4 py-1.5 rounded-lg bg-[#10213D] dark:bg-[#246BFD] text-white font-semibold"
          >
            Save Controls
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-fit">
        {(
          [
            ['coa', 'Chart of Accounts'],
            ['journals', `Journal Ledger (${journalEntries.length})`],
            ['trial_balance', 'Trial Balance'],
            ['pnl', 'Profit & Loss'],
            ['balance_sheet', 'Balance Sheet'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              tab === key
                ? 'bg-[#246BFD] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'coa' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Account Name</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Origin</th>
                  <th className="px-4 py-3 font-medium text-right">Current Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {accounts.map((acct) => (
                  <tr key={acct.id}>
                    <td className="px-4 py-3 font-mono font-semibold">{acct.code}</td>
                    <td className="px-4 py-3 font-medium">{acct.name}</td>
                    <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">{acct.type}</td>
                    <td className="px-4 py-3 text-slate-500">{acct.isSystem ? 'System' : 'Custom'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                      {formatCurrency(acct.balance, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journals' && (
        <div className="space-y-3">
          {journalEntries.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
              No journal entries posted yet. Completed sales, purchases, expenses, and manual journals post here automatically.
            </div>
          ) : (
            journalEntries.map((je) => {
              const alreadyReversed = reversedIds.has(je.id) || Boolean(je.isReversal);
              return (
                <div
                  key={je.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <span className="font-mono font-bold text-xs text-[#246BFD]">{je.entryNumber}</span>
                      <span className="mx-2 text-slate-300">·</span>
                      <span className="text-xs font-semibold">{je.description}</span>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {formatDate(je.date)} · Source: {je.sourceType.replace('_', ' ')}
                        {je.isReversal && ' · Reversal Entry'}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-mono tabular-nums font-semibold">
                        DR {formatCurrency(je.totalDebit, currency)} / CR {formatCurrency(je.totalCredit, currency)}
                      </span>
                      {!alreadyReversed && (canCreate || canFinance) && (
                        <button
                          onClick={() => handleReverseJe(je.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <RotateCcw className="w-3 h-3" /> Reverse
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2.5 space-y-1 text-xs">
                    {je.lines.map((line, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 py-0.5">
                        <span className="col-span-2 font-mono text-slate-500">{line.accountCode}</span>
                        <span className="col-span-6">{line.accountName}</span>
                        <span className="col-span-2 text-right font-mono tabular-nums">
                          {line.debit > 0 ? formatCurrency(line.debit, currency) : '—'}
                        </span>
                        <span className="col-span-2 text-right font-mono tabular-nums">
                          {line.credit > 0 ? formatCurrency(line.credit, currency) : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'trial_balance' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-bold">Trial Balance</span>
            <span className={trialBalance.balanced ? 'text-[#15B88A] font-semibold' : 'text-[#DC3545] font-semibold'}>
              {trialBalance.balanced ? 'Balanced (Debits = Credits)' : 'Out of Balance — Review Ledger'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Account</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium text-right">Debit</th>
                  <th className="px-4 py-3 font-medium text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {trialBalance.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono">{r.code}</td>
                    <td className="px-4 py-2.5 font-medium">{r.name}</td>
                    <td className="px-4 py-2.5 capitalize text-slate-500">{r.type}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {r.debit > 0 ? formatCurrency(r.debit, currency) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {r.credit > 0 ? formatCurrency(r.credit, currency) : '—'}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 dark:bg-slate-950 font-bold">
                  <td className="px-4 py-3" colSpan={3}>Total</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatCurrency(trialBalance.totalDebit, currency)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatCurrency(trialBalance.totalCredit, currency)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'pnl' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-2xl space-y-4 text-sm">
          <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="font-bold text-base">Profit & Loss Statement (Income Statement)</h2>
            <p className="text-xs text-slate-500">Tax-exclusive revenue less COGS and operating expenses</p>
          </div>
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-600 dark:text-slate-300">Gross Invoiced Sales (incl. tax)</span>
              <span className="font-mono tabular-nums">{formatCurrency(pnl.grossRevenue, currency)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Net Sales Revenue (excl. tax & refunds)</span>
              <span className="font-mono tabular-nums">{formatCurrency(pnl.netSalesRevenue, currency)}</span>
            </div>
            <div className="flex justify-between text-[#DC3545]">
              <span>Less: Cost of Goods Sold (COGS)</span>
              <span className="font-mono tabular-nums">-{formatCurrency(pnl.cogs, currency)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 font-bold">
              <span>Gross Profit ({pnl.grossMarginPct}% Margin)</span>
              <span className="font-mono tabular-nums text-[#15B88A]">{formatCurrency(pnl.grossProfit, currency)}</span>
            </div>
            <div className="flex justify-between text-[#DC3545]">
              <span>Less: Operating Expenses</span>
              <span className="font-mono tabular-nums">-{formatCurrency(pnl.operatingExpenses, currency)}</span>
            </div>
            <div className="flex justify-between pt-3 border-t-2 border-slate-200 dark:border-slate-700 text-base font-bold">
              <span>Net Operating Profit</span>
              <span className={`font-mono tabular-nums ${pnl.netProfit >= 0 ? 'text-[#15B88A]' : 'text-[#DC3545]'}`}>
                {formatCurrency(pnl.netProfit, currency)}
              </span>
            </div>
            {(activeTenant?.monthlyExpenseBudget ?? 0) > 0 && (
              <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                <div className="flex justify-between font-semibold">
                  <span>Monthly Expense Budget</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(activeTenant?.monthlyExpenseBudget || 0, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Budget Variance</span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      (activeTenant?.monthlyExpenseBudget || 0) >= pnl.operatingExpenses
                        ? 'text-[#15B88A]'
                        : 'text-[#DC3545]'
                    }`}
                  >
                    {formatCurrency((activeTenant?.monthlyExpenseBudget || 0) - pnl.operatingExpenses, currency)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'balance_sheet' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold border-b border-slate-200 dark:border-slate-800 pb-2">Assets</h3>
            {balanceSheet.assets.map((a) => (
              <div key={a.id} className="flex justify-between py-1">
                <span>{a.code} · {a.name}</span>
                <span className="font-mono tabular-nums">{formatCurrency(a.balance, currency)}</span>
              </div>
            ))}
            <div className="flex justify-between pt-3 border-t border-slate-200 dark:border-slate-800 font-bold text-sm">
              <span>Total Assets</span>
              <span className="font-mono tabular-nums">{formatCurrency(balanceSheet.totalAssets, currency)}</span>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold border-b border-slate-200 dark:border-slate-800 pb-2">
              Liabilities & Equity
            </h3>
            <div className="font-semibold text-slate-500">Liabilities</div>
            {balanceSheet.liabilities.map((a) => (
              <div key={a.id} className="flex justify-between py-1">
                <span>{a.code} · {a.name}</span>
                <span className="font-mono tabular-nums">{formatCurrency(a.balance, currency)}</span>
              </div>
            ))}
            <div className="flex justify-between pt-1 font-semibold">
              <span>Total Liabilities</span>
              <span className="font-mono tabular-nums">{formatCurrency(balanceSheet.totalLiabilities, currency)}</span>
            </div>

            <div className="font-semibold text-slate-500 pt-2">Equity</div>
            {balanceSheet.equity.map((a) => (
              <div key={a.id} className="flex justify-between py-1">
                <span>{a.code} · {a.name}</span>
                <span className="font-mono tabular-nums">{formatCurrency(a.balance, currency)}</span>
              </div>
            ))}
            <div className="flex justify-between py-1">
              <span>Current Period Net Profit</span>
              <span className="font-mono tabular-nums">{formatCurrency(balanceSheet.currentNetProfit, currency)}</span>
            </div>
            <div className="flex justify-between pt-3 border-t border-slate-200 dark:border-slate-800 font-bold text-sm">
              <span>Total Liabilities & Equity</span>
              <span className="font-mono tabular-nums">{formatCurrency(balanceSheet.totalLiabilitiesAndEquity, currency)}</span>
            </div>
          </div>
        </div>
      )}

      {/* New Account Modal */}
      {acctModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Add Ledger Account</h3>
              <button onClick={() => setAcctModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreateAccount} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Account Code *</label>
                <input
                  required
                  value={acctForm.code}
                  onChange={(e) => setAcctForm({ ...acctForm, code: e.target.value })}
                  placeholder="e.g. 1050"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Account Name *</label>
                <input
                  required
                  value={acctForm.name}
                  onChange={(e) => setAcctForm({ ...acctForm, name: e.target.value })}
                  placeholder="e.g. Mobile Money Clearing"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Account Type</label>
                <select
                  value={acctForm.type}
                  onChange={(e) => setAcctForm({ ...acctForm, type: e.target.value as Account['type'] })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="asset">Asset</option>
                  <option value="liability">Liability</option>
                  <option value="equity">Equity</option>
                  <option value="revenue">Revenue</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAcctModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">
                  Create Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Journal Entry Modal */}
      {jeModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Post Balanced Manual Journal Entry</h3>
              <button onClick={() => setJeModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handlePostManualJe} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium mb-1">Narration / Description *</label>
                <input
                  required
                  value={jeDescription}
                  onChange={(e) => setJeDescription(e.target.value)}
                  placeholder="e.g. Owner capital injection"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-12 gap-2 font-semibold text-slate-500">
                  <span className="col-span-6">Account</span>
                  <span className="col-span-3 text-right">Debit</span>
                  <span className="col-span-3 text-right">Credit</span>
                </div>
                {jeLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={line.accountCode}
                      onChange={(e) => {
                        const acct = accounts.find((a) => a.code === e.target.value);
                        if (!acct) return;
                        setJeLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, accountCode: acct.code, accountName: acct.name } : l))
                        );
                      }}
                      className="col-span-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.code}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.debit}
                      onChange={(e) =>
                        setJeLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, debit: Number(e.target.value) } : l))
                        )
                      }
                      className="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-right font-mono"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.credit}
                      onChange={(e) =>
                        setJeLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, credit: Number(e.target.value) } : l))
                        )
                      }
                      className="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-right font-mono"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setJeLines((prev) => [
                      ...prev,
                      {
                        accountCode: accounts[0]?.code || '1000',
                        accountName: accounts[0]?.name || 'Cash on Hand',
                        debit: 0,
                        credit: 0,
                      },
                    ])
                  }
                  className="text-xs text-[#246BFD] font-medium hover:underline"
                >
                  + Add Line
                </button>
              </div>

              <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <span>
                  Debit: <strong className="font-mono">{formatCurrency(jeDebitSum, currency)}</strong> · Credit:{' '}
                  <strong className="font-mono">{formatCurrency(jeCreditSum, currency)}</strong>
                </span>
                <span className={Math.abs(jeDebitSum - jeCreditSum) < 0.01 && jeDebitSum > 0 ? 'text-[#15B88A] font-semibold' : 'text-[#DC3545] font-semibold'}>
                  {Math.abs(jeDebitSum - jeCreditSum) < 0.01 && jeDebitSum > 0 ? 'Balanced' : 'Unbalanced'}
                </span>
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setJeModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">
                  Post Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
