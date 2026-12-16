import React, { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { EXPENSE_CATEGORIES } from '../../constants/erp';
import { recordExpenseEntry } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { ExpenseCategory } from '../../types/erp';
import { formatCurrency, formatDate } from '../../utils/calculations';

export const FinancePage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    branches,
    accounts,
    expenses,
    customers,
    suppliers,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    branchId: branches[0]?.id || '',
    category: 'Rent' as ExpenseCategory,
    description: '',
    amount: 0,
    paymentAccount: 'bank' as 'cash' | 'bank',
    vendor: '',
    date: new Date().toISOString().slice(0, 10),
  });

  const summary = useMemo(() => {
    const cashBal = accounts.find((a) => a.code === '1000')?.balance || 0;
    const bankBal = accounts.find((a) => a.code === '1010')?.balance || 0;
    const ar = customers.reduce((s, c) => s + c.outstandingBalance, 0);
    const ap = suppliers.reduce((s, x) => s + x.outstandingBalance, 0);
    const expTotal = expenses.reduce((s, e) => s + e.amount, 0);
    return { cashBal, bankBal, ar, ap, expTotal };
  }, [accounts, customers, suppliers, expenses]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    await recordExpenseEntry({
      tenantId: activeTenant.id,
      branchId: form.branchId || branches[0]?.id || 'default',
      category: form.category,
      description: form.description,
      amount: form.amount,
      paymentAccount: form.paymentAccount,
      vendor: form.vendor,
      date: form.date,
      userId: firebaseUser?.uid || activeMembership?.userId || 'user',
      userName: activeMembership?.displayName || 'Accountant',
    });
    await refreshWorkspaceData();
    setModalOpen(false);
    setForm({ ...form, description: '', amount: 0, vendor: '' });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Financial Management & Cashbook
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Cashbook, bank balances, operating expenses & receivables/payables control
          </p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="w-3.5 h-3.5" /> Record Expense
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">Cash on Hand (1000)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatCurrency(summary.cashBal, currency)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">Bank Accounts (1010)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatCurrency(summary.bankBal, currency)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">Accounts Receivable</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#15B88A]">{formatCurrency(summary.ar, currency)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">Accounts Payable</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#F59E0B]">{formatCurrency(summary.ap, currency)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">Operating Expenses</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#DC3545]">{formatCurrency(summary.expTotal, currency)}</div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
          Expense Ledger ({expenses.length} entries)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Description</th>
                <th className="px-4 py-3 font-medium">Account</th>
                <th className="px-4 py-3 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {expenses.map((exp) => (
                <tr key={exp.id}>
                  <td className="px-4 py-3 font-mono">{formatDate(exp.date)}</td>
                  <td className="px-4 py-3 font-medium">{exp.category}</td>
                  <td className="px-4 py-3">{exp.description} {exp.vendor ? `· ${exp.vendor}` : ''}</td>
                  <td className="px-4 py-3 capitalize">{exp.paymentAccount}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#DC3545]">
                    {formatCurrency(exp.amount, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Record Operating Expense</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleAddExpense} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Category</label>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as ExpenseCategory })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Paid From</label>
                  <select value={form.paymentAccount} onChange={(e) => setForm({ ...form, paymentAccount: e.target.value as 'cash' | 'bank' })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    <option value="bank">Bank Account</option>
                    <option value="cash">Cash Account</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Description *</label>
                <input required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Amount ({currency}) *</label>
                  <input type="number" min={1} step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Date</label>
                  <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Branch</label>
                <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Post Expense</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
