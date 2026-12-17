import React, { useEffect, useState } from 'react';
import { collection, doc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { BookOpen, FileDown, HelpCircle, LifeBuoy, Plus } from 'lucide-react';
import { DEMO_TENANT_ID } from '../../constants/erp';
import { db } from '../../database/firebase';
import { localDb } from '../../offline/db';
import { APP_GUIDE_SECTIONS, exportComprehensiveAppGuidePdf } from '../../services/documentService';
import { useAppStore } from '../../store/useAppStore';
import { SupportTicket } from '../../types/erp';
import { formatDate, generateId } from '../../utils/calculations';

const KB_TOPICS = [
  {
    q: 'How does offline POS checkout work without internet?',
    a: 'All sales deduct stock locally in IndexedDB, post balanced double-entry journal lines, and queue an idempotent sync job. When connectivity returns, records sync automatically without duplicate invoices.',
  },
  {
    q: 'How do I reverse a completed sale or journal entry?',
    a: 'Financial records are immutable. Open Sales & Invoices to issue a Refund (which restores stock and writes a reversal journal), or open Accounting -> Journal Ledger and click Reverse.',
  },
  {
    q: 'How do I invite my staff to the business workspace?',
    a: 'Open Employees & HR -> Team Invitations, enter their email and role, and share the generated Invitation ID. They sign in with that verified email and paste the Invitation ID on onboarding.',
  },
  {
    q: 'What happens if the Firebase Spark free-tier daily quota is reached?',
    a: 'Your browser preserves all pending records in IndexedDB, pauses cloud writes gracefully, displays a banner, and lets you export a full JSON backup anytime.',
  },
];

export const HelpSupportPage: React.FC = () => {
  const { activeTenant, activeMembership, firebaseUser, isDemoMode } = useAppStore();
  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('Technical Support');
  const [priority, setPriority] = useState<SupportTicket['priority']>('medium');
  const [description, setDescription] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadTickets = async () => {
    if (!activeTenant) return;
    const local = await localDb.supportTickets.where('tenantId').equals(activeTenant.id).toArray();
    if (!isDemoMode && activeTenant.id !== DEMO_TENANT_ID && firebaseUser?.emailVerified && navigator.onLine) {
      try {
        const snap = await getDocs(
          query(collection(db, 'supportTickets'), where('tenantId', '==', activeTenant.id), limit(50))
        );
        const cloud = snap.docs.map((d) => d.data() as SupportTicket);
        if (cloud.length > 0) {
          await localDb.supportTickets.bulkPut(cloud);
          setTickets(cloud.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
          return;
        }
      } catch {
        // Fallback to local
      }
    }
    setTickets(local.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  };

  useEffect(() => {
    loadTickets();
  }, [activeTenant?.id]);

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    setError('');
    setNotice('');
    const now = new Date().toISOString();
    const ticket: SupportTicket = {
      id: generateId('tkt'),
      tenantId: activeTenant.id,
      tenantName: activeTenant.name,
      subject: subject.trim(),
      category,
      description: description.trim(),
      priority,
      status: 'open',
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await localDb.supportTickets.put(ticket);
      if (!isDemoMode && activeTenant.id !== DEMO_TENANT_ID && firebaseUser?.emailVerified && navigator.onLine) {
        await setDoc(doc(db, 'supportTickets', ticket.id), ticket);
      }
      setSubject('');
      setDescription('');
      setNotice(`Support ticket ${ticket.id} submitted.`);
      await loadTickets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit support ticket.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Help Center, Knowledge Base & Support Tickets
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Operational guides, troubleshooting FAQ, and direct platform support escalation
          </p>
        </div>

        <button
          type="button"
          onClick={() => exportComprehensiveAppGuidePdf(activeTenant?.name)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#246BFD] px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <FileDown className="w-4 h-4" /> Download Comprehensive Guide (PDF)
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Knowledge Base */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#246BFD]" /> Knowledge Base & Quick Guide
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {KB_TOPICS.map((item, i) => (
              <div key={i} className="py-3">
                <div className="font-semibold flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-[#15B88A] shrink-0" />
                  {item.q}
                </div>
                <p className="mt-1 text-slate-500 dark:text-slate-400 leading-relaxed pl-5">{item.a}</p>
              </div>
            ))}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-500">
              Covers all {APP_GUIDE_SECTIONS.length} modules, split payments, customer wallets, receipts &amp; RBAC.
            </span>
            <button
              type="button"
              onClick={() => exportComprehensiveAppGuidePdf(activeTenant?.name)}
              className="inline-flex items-center gap-1 text-[#246BFD] font-semibold hover:underline"
            >
              <FileDown className="w-3.5 h-3.5" /> Save Full Manual PDF
            </button>
          </div>
        </div>

        {/* Submit Support Ticket */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-[#15B88A]" /> Open a Support Ticket
          </h3>
          {notice && (
            <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
              {notice}
            </div>
          )}
          {error && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          <form onSubmit={handleSubmitTicket} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Subject *</label>
              <input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Brief summary of your question or issue" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium mb-1">Category</label>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="Technical Support">Technical Support</option>
                  <option value="Billing & Tier">Billing & Tier</option>
                  <option value="POS Hardware">POS Hardware / Barcode</option>
                  <option value="Data Migration">Data Migration</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Priority</label>
                <select value={priority} onChange={(e) => setPriority(e.target.value as SupportTicket['priority'])} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1">Description *</label>
              <textarea required rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Provide steps or invoice/sync IDs..." className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
            </div>
            <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">
              <Plus className="w-3.5 h-3.5" /> Submit Ticket
            </button>
          </form>
        </div>
      </div>

      {/* Complete 28-Section Platform Manual */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#10213D] dark:text-white">
              Complete Application Guide ({APP_GUIDE_SECTIONS.length} Sections Included in PDF)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every module from POS, Split Payments, Customer Accounts &amp; CRM to Accounting, HR, Backups &amp; RBAC
            </p>
          </div>
          <button
            type="button"
            onClick={() => exportComprehensiveAppGuidePdf(activeTenant?.name)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-[#246BFD] hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <FileDown className="w-3.5 h-3.5" /> Export Complete Guide PDF
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {APP_GUIDE_SECTIONS.map((sec) => (
            <details
              key={sec.title}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3"
            >
              <summary className="cursor-pointer font-semibold text-[#10213D] dark:text-white">
                {sec.title}
              </summary>
              <p className="mt-2 text-slate-600 dark:text-slate-300 leading-relaxed">{sec.intro}</p>
              <ul className="mt-2 space-y-1 list-disc pl-4 text-slate-500 dark:text-slate-400">
                {sec.bullets.map((b, idx) => (
                  <li key={idx}>{b}</li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      </div>

      {/* Ticket History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
          Your Workspace Tickets ({tickets.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Ticket</th>
                <th className="px-4 py-3 font-medium">Subject</th>
                <th className="px-4 py-3 font-medium">Priority</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Admin Response</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {tickets.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">No support tickets submitted yet.</td>
                </tr>
              ) : (
                tickets.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-mono">{t.id}<div className="text-[11px] text-slate-500">{formatDate(t.createdAt)}</div></td>
                    <td className="px-4 py-3 font-semibold">{t.subject}</td>
                    <td className="px-4 py-3 capitalize">{t.priority}</td>
                    <td className="px-4 py-3 capitalize font-medium">{t.status.replace('_', ' ')}</td>
                    <td className="px-4 py-3 text-slate-500">{t.adminResponse || 'Awaiting review'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
