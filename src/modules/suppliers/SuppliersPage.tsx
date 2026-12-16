import React, { useMemo, useState } from 'react';
import { Plus, Search, Wallet, X } from 'lucide-react';
import { recordSupplierDebtPayment, saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { PaymentMethodType, Supplier } from '../../types/erp';
import { formatCurrency, generateId } from '../../utils/calculations';

export const SuppliersPage: React.FC = () => {
  const { activeTenant, activeMembership, suppliers, firebaseUser, refreshWorkspaceData } =
    useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [paySupplier, setPaySupplier] = useState<Supplier | null>(null);
  const [payAmt, setPayAmt] = useState(0);
  const [payMethod, setPayMethod] = useState<PaymentMethodType>('bank_transfer');
  const [feedback, setFeedback] = useState('');

  const [form, setForm] = useState({
    name: '',
    company: '',
    contactPerson: '',
    phone: '',
    email: '',
    country: 'Nigeria',
    category: 'General Supply',
    paymentTerms: 'Net 30',
    taxId: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.company.toLowerCase().includes(q) ||
        s.phone.includes(q)
    );
  }, [suppliers, search]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    const supplier: Supplier = {
      id: generateId('sup'),
      tenantId: activeTenant.id,
      ...form,
      outstandingBalance: 0,
      totalSupplied: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    };
    await saveTenantEntity('suppliers', supplier, 'set');
    await refreshWorkspaceData();
    setModalOpen(false);
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !paySupplier) return;
    await recordSupplierDebtPayment({
      tenantId: activeTenant.id,
      supplier: paySupplier,
      amount: payAmt,
      method: payMethod,
      userId: firebaseUser?.uid || activeMembership?.userId || 'user',
      userName: activeMembership?.displayName || 'Accountant',
    });
    await refreshWorkspaceData();
    setFeedback(`Recorded payment of ${formatCurrency(payAmt, currency)} to ${paySupplier.company}.`);
    setPaySupplier(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">Supplier Management</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filtered.length} suppliers · Accounts payable & settlement ledger
          </p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="w-3.5 h-3.5" /> Add Supplier
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier name, company, phone..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
          />
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Company / Contact</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Terms</th>
                <th className="px-4 py-3 font-medium text-right">Total Supplied</th>
                <th className="px-4 py-3 font-medium text-right">Payable Balance</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="font-semibold">{s.company || s.name}</div>
                    <div className="text-[11px] text-slate-400">{s.contactPerson} · {s.phone}</div>
                  </td>
                  <td className="px-4 py-3">{s.category}</td>
                  <td className="px-4 py-3">{s.paymentTerms}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatCurrency(s.totalSupplied, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#F59E0B]">
                    {formatCurrency(s.outstandingBalance, currency)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {s.outstandingBalance > 0 && (
                      <button
                        onClick={() => {
                          setPaySupplier(s);
                          setPayAmt(s.outstandingBalance);
                        }}
                        className="inline-flex items-center gap-1 text-[#15B88A] font-semibold hover:underline"
                      >
                        <Wallet className="w-3.5 h-3.5" /> Pay
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Register Supplier</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Company Name *</label>
                <input required value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Contact Person *</label>
                <input required value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value, name: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Phone *</label>
                <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Email</label>
                <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Payment Terms</label>
                <input value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Supplier</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {paySupplier && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Pay Supplier · {paySupplier.company}</h3>
              <button onClick={() => setPaySupplier(null)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handlePay} className="space-y-3">
              <div>
                <label className="block font-medium mb-1">Amount ({currency})</label>
                <input type="number" min={1} max={paySupplier.outstandingBalance} value={payAmt} onChange={(e) => setPayAmt(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Payment Method</label>
                <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethodType)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                </select>
              </div>
              <button type="submit" className="w-full py-2.5 rounded-lg bg-[#15B88A] text-white font-semibold">
                Confirm Supplier Payment
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
