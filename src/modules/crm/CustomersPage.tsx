import React, { useMemo, useRef, useState } from 'react';
import {
  FileDown,
  FileUp,
  Mail,
  MessageCircle,
  Plus,
  Search,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { DetailedReceiptModal } from '../../components/DetailedReceiptModal';
import { localDb } from '../../offline/db';
import { exportTableToExcel, parseCsvText } from '../../services/documentService';
import { saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Customer, CustomerCategory, CustomerNote, PaymentMethodType, Sale } from '../../types/erp';
import { formatCurrency, formatDate, generateId, hasRolePermission } from '../../utils/calculations';

const CATEGORIES: CustomerCategory[] = [
  'Retail',
  'Wholesale',
  'VIP',
  'Corporate',
  'Regular',
  'Potential',
  'Inactive',
];

export const CustomersPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    customers,
    sales,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const role = activeMembership?.role;
  const permissions = activeMembership?.permissions;
  const canExport = hasRolePermission(role, 'export', permissions);
  const canImport =
    hasRolePermission(role, 'approve', permissions) ||
    hasRolePermission(role, 'system_settings', permissions);
  const canArchive =
    hasRolePermission(role, 'delete', permissions) ||
    hasRolePermission(role, 'approve', permissions) ||
    hasRolePermission(role, 'system_settings', permissions);
  const canCollectDebt = hasRolePermission(role, 'receive_customer_payments', permissions);
  const canSetCreditLimit =
    hasRolePermission(role, 'override_credit_limits', permissions) ||
    hasRolePermission(role, 'approve_credit_sales', permissions) ||
    hasRolePermission(role, 'finance_access', permissions) ||
    hasRolePermission(role, 'system_settings', permissions);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [showArchived, setShowArchived] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [notes, setNotes] = useState<CustomerNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<PaymentMethodType>('cash');
  const [feedback, setFeedback] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    fullName: '',
    companyName: '',
    phone: '',
    email: '',
    country: 'Nigeria',
    city: '',
    address: '',
    category: 'Retail' as CustomerCategory,
    creditLimit: 100000,
    birthday: '',
    notes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (!showArchived && c.status === 'archived') return false;
      if (categoryFilter !== 'All' && c.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        (c.companyName || '').toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      );
    });
  }, [customers, showArchived, categoryFilter, search]);

  const openAdd = () => {
    setEditing(null);
    setForm({
      fullName: '',
      companyName: '',
      phone: '',
      email: '',
      country: activeTenant?.country || 'Nigeria',
      city: '',
      address: '',
      category: 'Retail',
      creditLimit: 100000,
      birthday: '',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setForm({
      fullName: c.fullName,
      companyName: c.companyName || '',
      phone: c.phone,
      email: c.email || '',
      country: c.country || '',
      city: c.city || '',
      address: c.address || '',
      category: c.category,
      creditLimit: c.creditLimit,
      birthday: c.birthday || '',
      notes: c.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    const safeCreditLimit = canSetCreditLimit
      ? Number(form.creditLimit) || 0
      : editing
        ? editing.creditLimit
        : 0;
    const record: Customer = editing
      ? {
          ...editing,
          ...form,
          creditLimit: safeCreditLimit,
          updatedAt: now,
          updatedBy: uid,
        }
      : {
          id: generateId('cust'),
          tenantId: activeTenant.id,
          ...form,
          creditLimit: safeCreditLimit,
          outstandingBalance: 0,
          loyaltyPoints: 0,
          loyaltyTier: 'Bronze',
          totalPurchases: 0,
          purchaseCount: 0,
          status: 'active',
          createdAt: now,
          updatedAt: now,
          createdBy: uid,
        };
    await saveTenantEntity('customers', record, 'set');
    await refreshWorkspaceData();
    setModalOpen(false);
  };

  const openProfile = async (c: Customer) => {
    setSelectedCustomer(c);
    setPayAmount(c.outstandingBalance);
    const cNotes = await localDb.customerNotes
      .where('customerId')
      .equals(c.id)
      .reverse()
      .sortBy('createdAt');
    setNotes(cNotes);
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !selectedCustomer || !newNote.trim()) return;
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    const note: CustomerNote = {
      id: generateId('cnote'),
      tenantId: activeTenant.id,
      customerId: selectedCustomer.id,
      authorName: activeMembership?.displayName || 'Staff',
      type: 'note',
      content: newNote.trim(),
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    };
    await saveTenantEntity('customerNotes', note, 'set');
    setNotes((prev) => [note, ...prev]);
    setNewNote('');
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !selectedCustomer || payAmount <= 0) return;
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    const branchId = activeCustomerBranchId(activeTenant.id);
    const { recordMultiInvoiceDebtCollection } = await import('../../services/paymentService');
    await recordMultiInvoiceDebtCollection({
      tenantId: activeTenant.id,
      branchId,
      customer: selectedCustomer,
      paymentRows: [{ method: payMethod, amount: payAmount }],
      allocationMode: 'oldest_first',
      userId: uid,
      userName: activeMembership?.displayName || 'Staff',
      userRole: activeMembership?.role,
      userPermissions: activeMembership?.permissions,
    });
    await refreshWorkspaceData();
    const refreshed = await localDb.customers.get(selectedCustomer.id);
    if (refreshed) {
      setSelectedCustomer(refreshed);
      setPayAmount(refreshed.outstandingBalance);
    }
    setFeedback(`Recorded payment of ${formatCurrency(payAmount, currency)} against receivables.`);
  };

  function activeCustomerBranchId(fallbackTenantId: string) {
    return useAppStore.getState().activeBranchId !== 'all'
      ? useAppStore.getState().activeBranchId
      : useAppStore.getState().branches[0]?.id || `${fallbackTenantId}_br`;
  }

  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeTenant) return;
    const text = await file.text();
    const rows = parseCsvText(text);
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    let count = 0;
    for (const r of rows) {
      const name = r.fullName || r.name || r.Name;
      if (!name) continue;
      const c: Customer = {
        id: generateId('cust'),
        tenantId: activeTenant.id,
        fullName: name,
        companyName: r.company || r.companyName || '',
        phone: r.phone || r.Phone || '',
        email: r.email || r.Email || '',
        city: r.city || '',
        country: r.country || activeTenant.country || 'Nigeria',
        category: (CATEGORIES.includes(r.category as CustomerCategory) ? r.category : 'Retail') as CustomerCategory,
        creditLimit: Number(r.creditLimit) || 50000,
        outstandingBalance: 0,
        loyaltyPoints: 0,
        totalPurchases: 0,
        purchaseCount: 0,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        createdBy: uid,
      };
      await saveTenantEntity('customers', c, 'set');
      count++;
    }
    await refreshWorkspaceData();
    setFeedback(`Imported ${count} customers from CSV.`);
  };

  const customerSales = useMemo(
    () => (selectedCustomer ? sales.filter((s) => s.customerId === selectedCustomer.id) : []),
    [selectedCustomer, sales]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Customer Relationship Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filtered.length} customers · Credit tracking, lifetime value & communication logs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canImport && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv"
                onChange={handleCsvImport}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileUp className="w-3.5 h-3.5" /> Import CSV
              </button>
            </>
          )}
          {canExport && (
            <button
              onClick={() =>
                exportTableToExcel(
                  'Customers',
                  'customers-directory',
                  filtered.map((c) => ({
                    Name: c.fullName,
                    Company: c.companyName || '',
                    Phone: c.phone,
                    Email: c.email || '',
                    Category: c.category,
                    City: c.city || '',
                    TotalPurchases: c.totalPurchases,
                    OutstandingBalance: c.outstandingBalance,
                    LoyaltyPoints: c.loyaltyPoints,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FileDown className="w-3.5 h-3.5" /> Export Excel
            </button>
          )}
          <button
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="w-3.5 h-3.5" /> Add Customer
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, company, phone, email..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
        >
          <option value="All">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          Show Archived
        </label>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Customer</th>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium text-right">Total Purchases</th>
                <th className="px-4 py-3 font-medium text-right">Debt Balance</th>
                <th className="px-4 py-3 font-medium text-right">Advance / Credit</th>
                <th className="px-4 py-3 font-medium text-right">Loyalty Pts</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-[#10213D] dark:text-white">{c.fullName}</div>
                    {c.companyName && <div className="text-[11px] text-slate-400">{c.companyName}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <div>{c.phone}</div>
                    {c.email && <div className="text-[11px] text-slate-400">{c.email}</div>}
                  </td>
                  <td className="px-4 py-3">{c.category}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatCurrency(c.totalPurchases, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#DC3545] font-semibold">
                    {formatCurrency(c.outstandingBalance, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[11px]">
                    <div className="text-[#246BFD]">Adv: {formatCurrency(c.advanceBalance ?? 0, currency)}</div>
                    <div className="text-[#15B88A]">SC: {formatCurrency(c.storeCreditBalance ?? 0, currency)}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15B88A]">
                    {c.loyaltyPoints}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                    <button onClick={() => openProfile(c)} className="text-[#246BFD] hover:underline">
                      Profile
                    </button>
                    <button onClick={() => openEdit(c)} className="text-slate-600 dark:text-slate-300 hover:underline">
                      Edit
                    </button>
                    {canArchive && (
                      <button
                        onClick={async () => {
                          await saveTenantEntity(
                            'customers',
                            { ...c, status: c.status === 'active' ? 'archived' : 'active' },
                            'set'
                          );
                          await refreshWorkspaceData();
                        }}
                        className="text-slate-400 hover:text-[#DC3545]"
                      >
                        {c.status === 'active' ? 'Archive' : 'Restore'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">{editing ? 'Edit Customer' : 'Register Customer'}</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Full Name *</label>
                <input
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Company</label>
                <input
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Category</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value as CustomerCategory })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Phone *</label>
                <input
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">City</label>
                <input
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Credit Limit ({currency})</label>
                <input
                  type="number"
                  disabled={!canSetCreditLimit}
                  value={canSetCreditLimit ? form.creditLimit : editing ? editing.creditLimit : 0}
                  onChange={(e) => setForm({ ...form, creditLimit: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono disabled:opacity-60"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Address</label>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">
                  Save Customer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 360 Customer Profile Drawer */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex justify-end">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 h-full overflow-y-auto p-6 space-y-6 border-l border-slate-200 dark:border-slate-800">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[#10213D] text-white flex items-center justify-center">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold">{selectedCustomer.fullName}</h3>
                  <p className="text-xs text-slate-500">
                    {selectedCustomer.category} · {selectedCustomer.phone} {selectedCustomer.email ? `· ${selectedCustomer.email}` : ''}
                  </p>
                </div>
              </div>
              <button onClick={() => setSelectedCustomer(null)}><X className="w-5 h-5" /></button>
            </div>

            {/* User-Initiated Free Communication Links */}
            <div className="flex flex-wrap gap-2">
              {selectedCustomer.phone && (
                <a
                  href={`https://wa.me/${selectedCustomer.phone.replace(/[^0-9]/g, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-[#15B88A]" /> Open WhatsApp
                </a>
              )}
              {selectedCustomer.email && (
                <a
                  href={`mailto:${selectedCustomer.email}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Mail className="w-3.5 h-3.5 text-[#246BFD]" /> Send Email
                </a>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Lifetime Value</div>
                <div className="mt-1 font-bold font-mono tabular-nums">{formatCurrency(selectedCustomer.totalPurchases, currency)}</div>
              </div>
              <div className="p-3 rounded-lg bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60">
                <div className="text-red-700 dark:text-red-300">Debt Balance</div>
                <div className="mt-1 font-bold font-mono tabular-nums text-[#DC3545]">{formatCurrency(selectedCustomer.outstandingBalance, currency)}</div>
              </div>
              <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60">
                <div className="text-blue-700 dark:text-blue-300">Advance Deposit</div>
                <div className="mt-1 font-bold font-mono tabular-nums text-[#246BFD]">{formatCurrency(selectedCustomer.advanceBalance ?? 0, currency)}</div>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60">
                <div className="text-emerald-700 dark:text-emerald-300">Store Credit</div>
                <div className="mt-1 font-bold font-mono tabular-nums text-[#15B88A]">{formatCurrency(selectedCustomer.storeCreditBalance ?? 0, currency)}</div>
              </div>
            </div>

            <Link
              to="/customer-accounts"
              onClick={() => setSelectedCustomer(null)}
              className="block w-full text-center py-2 rounded-lg bg-[#10213D] dark:bg-[#246BFD] text-white text-xs font-semibold"
            >
              Open Full Statement, Advance Deposits & Store Credit Wallets
            </Link>

            {canCollectDebt && selectedCustomer.outstandingBalance > 0 && (
              <form onSubmit={handleRecordPayment} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <div className="font-semibold flex items-center gap-1.5">
                  <Wallet className="w-4 h-4 text-[#15B88A]" /> Record Customer Debt Repayment
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={selectedCustomer.outstandingBalance}
                    value={payAmount}
                    onChange={(e) => setPayAmount(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethodType)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="cash">Cash</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="debit_card">Debit Card</option>
                  </select>
                </div>
                <button type="submit" className="w-full py-2 rounded-lg bg-[#15B88A] text-white font-semibold">
                  Confirm Payment & Update Ledger
                </button>
              </form>
            )}

            <div className="space-y-2 text-xs">
              <div className="font-semibold">Purchase History ({customerSales.length})</div>
              {customerSales.length === 0 ? (
                <p className="text-slate-500">No purchases recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {customerSales.map((s) => (
                    <div key={s.id} className="p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-medium">{s.invoiceNumber}</span>
                        <span className="text-slate-400"> · {formatDate(s.createdAt)}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono tabular-nums font-semibold">
                          {formatCurrency(s.total, s.currency)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setReceiptSale(s)}
                          className="text-[#246BFD] hover:underline font-medium"
                        >
                          Receipt
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2 text-xs">
              <div className="font-semibold">Activity & Communication Notes</div>
              <form onSubmit={handleAddNote} className="flex gap-2">
                <input
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="Log follow-up, call summary, or complaint..."
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
                <button type="submit" className="px-3 py-2 rounded-lg bg-[#246BFD] text-white font-medium">
                  Add
                </button>
              </form>
              <div className="space-y-2 pt-1">
                {notes.map((n) => (
                  <div key={n.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">{n.authorName} · {formatDate(n.createdAt)}</div>
                    <div className="mt-1">{n.content}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {receiptSale && activeTenant && (
        <DetailedReceiptModal
          sale={receiptSale}
          tenant={activeTenant}
          onClose={() => setReceiptSale(null)}
        />
      )}
    </div>
  );
};
