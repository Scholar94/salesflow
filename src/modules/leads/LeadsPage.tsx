import React, { useMemo, useState } from 'react';
import { ArrowRightCircle, Plus, Search, X } from 'lucide-react';
import { saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Customer, Lead, Opportunity } from '../../types/erp';
import { formatCurrency, generateId } from '../../utils/calculations';

const SOURCES: Lead['source'][] = [
  'Website',
  'Social media',
  'Referral',
  'Advertisement',
  'Walk-in',
  'Telephone',
  'Email',
  'Exhibition',
  'Other',
];

export const LeadsPage: React.FC = () => {
  const { activeTenant, activeMembership, leads, customers, firebaseUser, refreshWorkspaceData } =
    useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [feedback, setFeedback] = useState('');

  const [form, setForm] = useState({
    contactName: '',
    company: '',
    phone: '',
    email: '',
    source: 'Website' as Lead['source'],
    productInterest: '',
    estimatedValue: 250000,
    priority: 'medium' as Lead['priority'],
    followUpDate: '',
    notes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (!q) return true;
      return (
        l.contactName.toLowerCase().includes(q) ||
        (l.company || '').toLowerCase().includes(q) ||
        l.productInterest.toLowerCase().includes(q)
      );
    });
  }, [leads, statusFilter, search]);

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    // Duplicate check
    const dup = leads.find(
      (l) =>
        (form.phone && l.phone === form.phone) ||
        (form.email && l.email && l.email.toLowerCase() === form.email.toLowerCase())
    );
    if (dup) {
      setFeedback(`Duplicate warning: Lead "${dup.contactName}" already exists with matching phone or email.`);
    }
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    const score = form.priority === 'high' ? 85 : form.priority === 'medium' ? 60 : 35;

    const lead: Lead = {
      id: generateId('lead'),
      tenantId: activeTenant.id,
      ...form,
      assignedSalesperson: activeMembership?.displayName || 'Sales Rep',
      status: 'new',
      score,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    };
    await saveTenantEntity('leads', lead, 'set');
    await refreshWorkspaceData();
    setModalOpen(false);
  };

  const handleConvertLead = async (lead: Lead) => {
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';

    let existingCust = customers.find((c) => c.phone === lead.phone);
    if (!existingCust) {
      existingCust = {
        id: generateId('cust'),
        tenantId: activeTenant.id,
        fullName: lead.contactName,
        companyName: lead.company,
        phone: lead.phone,
        email: lead.email,
        country: lead.country || activeTenant.country,
        category: 'Potential',
        source: lead.source,
        creditLimit: 100000,
        outstandingBalance: 0,
        loyaltyPoints: 0,
        totalPurchases: 0,
        purchaseCount: 0,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        createdBy: uid,
      };
      await saveTenantEntity('customers', existingCust, 'set');
    }

    const opp: Opportunity = {
      id: generateId('opp'),
      tenantId: activeTenant.id,
      title: `${lead.company || lead.contactName} — ${lead.productInterest}`.slice(0, 120),
      customerId: existingCust.id,
      customerName: existingCust.fullName,
      leadId: lead.id,
      stage: 'Qualified',
      value: lead.estimatedValue,
      probability: 50,
      expectedCloseDate: lead.expectedClosingDate || now.slice(0, 10),
      assignedSalesperson: lead.assignedSalesperson || 'Sales Team',
      notes: lead.notes,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    };
    await saveTenantEntity('opportunities', opp, 'set');
    await saveTenantEntity('leads', { ...lead, status: 'converted', updatedAt: now }, 'set');
    await refreshWorkspaceData();
    setFeedback(`Converted "${lead.contactName}" into a Customer and Sales Pipeline Opportunity.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">Lead Management</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filtered.length} leads · Source tracking, duplicate detection & pipeline conversion
          </p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="w-3.5 h-3.5" /> New Lead
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200">
          {feedback}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search leads..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
        >
          <option value="all">All Statuses</option>
          <option value="new">New</option>
          <option value="contacted">Contacted</option>
          <option value="qualified">Qualified</option>
          <option value="converted">Converted</option>
          <option value="disqualified">Disqualified</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Interest</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium text-right">Est. Value</th>
                <th className="px-4 py-3 font-medium text-right">Score</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="font-semibold">{l.contactName}</div>
                    <div className="text-[11px] text-slate-400">{l.company || l.phone}</div>
                  </td>
                  <td className="px-4 py-3">{l.productInterest}</td>
                  <td className="px-4 py-3">{l.source}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatCurrency(l.estimatedValue, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{l.score}/100</td>
                  <td className="px-4 py-3 capitalize">{l.status}</td>
                  <td className="px-4 py-3 text-right">
                    {l.status !== 'converted' && (
                      <button
                        onClick={() => handleConvertLead(l)}
                        className="inline-flex items-center gap-1 text-[#15B88A] font-semibold hover:underline"
                      >
                        <ArrowRightCircle className="w-3.5 h-3.5" /> Convert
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
              <h3 className="text-base font-bold">Create New Lead</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreateLead} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Contact Name *</label>
                <input required value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Company</label>
                <input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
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
                <label className="block font-medium mb-1">Source</label>
                <select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value as Lead['source'] })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Est. Value ({currency})</label>
                <input type="number" value={form.estimatedValue} onChange={(e) => setForm({ ...form, estimatedValue: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Product Interest *</label>
                <input required value={form.productInterest} onChange={(e) => setForm({ ...form, productInterest: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Lead</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
