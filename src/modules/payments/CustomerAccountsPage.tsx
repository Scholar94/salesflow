import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Coins,
  CreditCard,
  FileText,
  Mail,
  MessageCircle,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import { CustomerStatementView } from '../../components/CustomerStatementView';
import {
  exportPaymentReceiptPdf,
  shareDocumentText,
} from '../../services/documentService';
import {
  adjustOrReverseStoreCredit,
  issueStoreCredit,
  recordAdvanceDeposit,
  recordMultiInvoiceDebtCollection,
  refundAdvanceDeposit,
  transferAdvanceBetweenOrders,
  updateCustomerCreditControl,
} from '../../services/paymentService';
import { useAppStore } from '../../store/useAppStore';
import {
  CreditTerm,
  CustomerAdvancePayment,
  DebtCollection,
  DebtCollectionPaymentRow,
  PaymentMethodType,
} from '../../types/erp';
import {
  formatCurrency,
  formatDate,
  hasRolePermission,
  roundMoney,
} from '../../utils/calculations';

type AccountTab = 'statement' | 'debt' | 'advance' | 'store_credit' | 'credit_control';

export const CustomerAccountsPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    activeBranchId,
    branches,
    customers,
    customerAccounts,
    customerAccountTransactions,
    customerCreditLimits,
    customerAdvancePayments,
    customerAdvanceAllocations,
    storeCreditAccounts,
    storeCreditTransactions,
    customerDebtRecords,
    debtCollections,
    creditApprovals,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();

  const cur = activeTenant?.baseCurrency || 'NGN';
  const role = activeMembership?.role;
  const permissions = activeMembership?.permissions;
  const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Staff';
  const branchId = activeBranchId !== 'all' ? activeBranchId : branches[0]?.id || 'default_branch';

  const canReceiveDebt = hasRolePermission(role, 'receive_customer_payments', permissions);
  const canRecordAdvance = hasRolePermission(role, 'record_advance_payments', permissions);
  const canIssueStoreCredit = hasRolePermission(role, 'issue_store_credit', permissions);
  const canOverrideCredit =
    hasRolePermission(role, 'override_credit_limits', permissions) ||
    hasRolePermission(role, 'approve_credit_sales', permissions);
  const canExport = hasRolePermission(role, 'export_account_statements', permissions);

  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string>(customers[0]?.id || '');
  const [tab, setTab] = useState<AccountTab>('statement');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Debt Collection State
  const [allocMode, setAllocMode] = useState<'oldest_first' | 'selected_invoices'>('oldest_first');
  const [selectedInvoiceAmounts, setSelectedInvoiceAmounts] = useState<Record<string, number>>({});
  const [debtRows, setDebtRows] = useState<DebtCollectionPaymentRow[]>([
    { method: 'cash', amount: 0, reference: '' },
  ]);
  const [debtNotes, setDebtNotes] = useState('');
  const [lastCollection, setLastCollection] = useState<DebtCollection | null>(null);

  // Advance Deposit State
  const [advAmount, setAdvAmount] = useState<number>(0);
  const [advMethod, setAdvMethod] = useState<PaymentMethodType>('bank_transfer');
  const [advRef, setAdvRef] = useState('');
  const [advOrderRef, setAdvOrderRef] = useState('');
  const [advDesc, setAdvDesc] = useState('');
  const [lastAdvance, setLastAdvance] = useState<CustomerAdvancePayment | null>(null);
  const [transferTarget, setTransferTarget] = useState<Record<string, string>>({});

  // Store Credit State
  const [scAmount, setScAmount] = useState<number>(0);
  const [scType, setScType] = useState<'issue_promo' | 'issue_compensation' | 'issue_manual'>('issue_promo');
  const [scExpiryDays, setScExpiryDays] = useState<number>(activeTenant?.defaultStoreCreditExpiryDays || 180);
  const [scReason, setScReason] = useState('');
  const [scAdjAmount, setScAdjAmount] = useState<number>(0);
  const [scAdjMode, setScAdjMode] = useState<'reverse' | 'expire'>('reverse');
  const [scAdjReason, setScAdjReason] = useState('');

  // Credit Control State
  const activeCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) || customers[0],
    [customers, selectedId]
  );

  const activeAccount = useMemo(
    () => customerAccounts.find((a) => a.customerId === activeCustomer?.id),
    [customerAccounts, activeCustomer]
  );
  const activeCreditCtrl = useMemo(
    () => customerCreditLimits.find((c) => c.customerId === activeCustomer?.id),
    [customerCreditLimits, activeCustomer]
  );
  const activeStoreCredit = useMemo(
    () => storeCreditAccounts.find((s) => s.customerId === activeCustomer?.id),
    [storeCreditAccounts, activeCustomer]
  );

  const [ccEnabled, setCcEnabled] = useState<boolean>(true);
  const [ccLimit, setCcLimit] = useState<number>(500000);
  const [ccTerms, setCcTerms] = useState<CreditTerm>('30d');
  const [ccCustomDays, setCcCustomDays] = useState<number>(15);
  const [ccMaxOverdue, setCcMaxOverdue] = useState<number>(30);
  const [ccSuspended, setCcSuspended] = useState<boolean>(false);
  const [ccNotes, setCcNotes] = useState('');

  const selectCustomer = (custId: string) => {
    setSelectedId(custId);
    setError('');
    setFeedback('');
    setLastCollection(null);
    setLastAdvance(null);
    const cust = customers.find((c) => c.id === custId);
    const ctrl = customerCreditLimits.find((c) => c.customerId === custId);
    if (cust) {
      setCcEnabled(ctrl?.creditEnabled ?? cust.creditEnabled ?? true);
      setCcLimit(ctrl?.creditLimit ?? cust.creditLimit ?? 0);
      setCcTerms(ctrl?.paymentTerms ?? cust.paymentTerms ?? '30d');
      setCcCustomDays(ctrl?.customTermDays ?? 15);
      setCcMaxOverdue(ctrl?.maxOverdueDays ?? cust.maxOverdueDays ?? 30);
      setCcSuspended((ctrl?.creditStatus ?? cust.creditStatus) === 'suspended');
      setCcNotes(ctrl?.notes || '');
      setDebtRows([{ method: 'cash', amount: cust.outstandingBalance || 0, reference: '' }]);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customers.filter(
      (c) =>
        !q ||
        c.fullName.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.companyName || '').toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const customerOpenDebts = useMemo(
    () =>
      customerDebtRecords
        .filter((d) => d.customerId === activeCustomer?.id && d.remainingDebt > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [customerDebtRecords, activeCustomer]
  );

  const customerAdvances = useMemo(
    () =>
      customerAdvancePayments
        .filter((a) => a.customerId === activeCustomer?.id)
        .sort((a, b) => b.depositDate.localeCompare(a.depositDate)),
    [customerAdvancePayments, activeCustomer]
  );

  const customerAdvAllocs = useMemo(
    () => customerAdvanceAllocations.filter((a) => a.customerId === activeCustomer?.id),
    [customerAdvanceAllocations, activeCustomer]
  );

  const customerScTx = useMemo(
    () =>
      storeCreditTransactions
        .filter((t) => t.customerId === activeCustomer?.id)
        .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate)),
    [storeCreditTransactions, activeCustomer]
  );

  const customerCollections = useMemo(
    () =>
      debtCollections
        .filter((d) => d.customerId === activeCustomer?.id)
        .sort((a, b) => b.collectionDate.localeCompare(a.collectionDate)),
    [debtCollections, activeCustomer]
  );

  const customerApprovals = useMemo(
    () =>
      creditApprovals
        .filter((a) => a.customerId === activeCustomer?.id)
        .sort((a, b) => b.approvalDate.localeCompare(a.approvalDate)),
    [creditApprovals, activeCustomer]
  );

  const totalDebtPaymentEntered = roundMoney(debtRows.reduce((s, r) => s + roundMoney(r.amount), 0));

  const handleCollectDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !activeCustomer) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const selectedAllocations =
        allocMode === 'selected_invoices'
          ? Object.entries(selectedInvoiceAmounts)
              .filter(([, amt]) => Number(amt) > 0)
              .map(([debtRecordId, amount]) => ({ debtRecordId, amount: Number(amount) }))
          : undefined;

      const col = await recordMultiInvoiceDebtCollection({
        tenantId: activeTenant.id,
        branchId,
        customer: activeCustomer,
        paymentRows: debtRows,
        allocationMode: allocMode,
        selectedAllocations,
        notes: debtNotes,
        userId: uid,
        userName,
        userRole: role,
        userPermissions: permissions,
      });
      await refreshWorkspaceData();
      setLastCollection(col);
      setSelectedInvoiceAmounts({});
      setDebtRows([{ method: 'cash', amount: 0, reference: '' }]);
      setDebtNotes('');
      setFeedback(`Debt collection ${col.receiptNumber} recorded (${formatCurrency(col.totalCollected, cur)}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record debt collection.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !activeCustomer) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const adv = await recordAdvanceDeposit({
        tenantId: activeTenant.id,
        branchId,
        customer: activeCustomer,
        amount: advAmount,
        method: advMethod,
        reference: advRef,
        orderReference: advOrderRef,
        description: advDesc,
        userId: uid,
        userName,
        userRole: role,
        userPermissions: permissions,
      });
      await refreshWorkspaceData();
      setLastAdvance(adv);
      setAdvAmount(0);
      setAdvRef('');
      setAdvOrderRef('');
      setAdvDesc('');
      setFeedback(`Advance Deposit ${adv.receiptNumber} recorded under Customer Advances Liability (2200).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record advance deposit.');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueStoreCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !activeCustomer) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const res = await issueStoreCredit({
        tenantId: activeTenant.id,
        customer: activeCustomer,
        amount: scAmount,
        type: scType,
        reason: scReason,
        expiryDays: scExpiryDays,
        userId: uid,
        userName,
        userRole: role,
        userPermissions: permissions,
      });
      await refreshWorkspaceData();
      setScAmount(0);
      setScReason('');
      setFeedback(`Issued ${formatCurrency(res.transaction.amount, cur)} Store Credit.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue store credit.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustStoreCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !activeCustomer) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await adjustOrReverseStoreCredit({
        tenantId: activeTenant.id,
        customer: activeCustomer,
        amount: scAdjAmount,
        mode: scAdjMode,
        reason: scAdjReason,
        userId: uid,
        userName,
        userRole: role,
        userPermissions: permissions,
      });
      await refreshWorkspaceData();
      setScAdjAmount(0);
      setScAdjReason('');
      setFeedback(`Store credit ${scAdjMode} adjustment posted cleanly.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCreditControl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !activeCustomer) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await updateCustomerCreditControl({
        tenantId: activeTenant.id,
        customer: activeCustomer,
        creditEnabled: ccEnabled,
        creditLimit: ccLimit,
        paymentTerms: ccTerms,
        customTermDays: ccCustomDays,
        maxOverdueDays: ccMaxOverdue,
        suspended: ccSuspended,
        notes: ccNotes,
        userId: uid,
        userName,
        userRole: role,
        userPermissions: permissions,
      });
      await refreshWorkspaceData();
      setFeedback(`Updated credit controls & terms for ${activeCustomer.fullName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save credit controls.');
    } finally {
      setBusy(false);
    }
  };

  const debtReminderMessage = activeCustomer
    ? `Hello ${activeCustomer.fullName}, this is a courtesy statement reminder from ${activeTenant?.name}. Outstanding balance: ${formatCurrency(activeCustomer.outstandingBalance, cur)}. Open invoices: ${customerOpenDebts.map((d) => `${d.invoiceNumber} (${formatCurrency(d.remainingDebt, cur)})`).join(', ') || 'See statement'}. Thank you!`
    : '';

  if (!activeTenant) return null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Customer Accounts, Credit, Advances & Debt Recovery
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Strictly separated Customer Debt (1100), Advance Deposits (2200), and Store Credit (2210) wallets
          </p>
        </div>

        {activeCustomer && (
          <div className="flex flex-wrap items-center gap-2">
            {activeCustomer.phone && (
              <a
                href={`https://wa.me/${activeCustomer.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(debtReminderMessage)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#15B88A]" /> WhatsApp Debt Reminder
              </a>
            )}
            {activeCustomer.email && (
              <a
                href={`mailto:${activeCustomer.email}?subject=${encodeURIComponent(`Account Statement Reminder — ${activeTenant.name}`)}&body=${encodeURIComponent(debtReminderMessage)}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50"
              >
                <Mail className="w-3.5 h-3.5 text-[#246BFD]" /> Email Reminder
              </a>
            )}
          </div>
        )}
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Customer Directory Sidebar */}
        <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3">
          <input
            type="text"
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
            placeholder="Filter customer..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <div className="max-h-[540px] overflow-y-auto space-y-1.5">
            {filteredCustomers.map((c) => {
              const selected = c.id === activeCustomer?.id;
              return (
                <button
                  key={c.id}
                  onClick={() => selectCustomer(c.id)}
                  className={`w-full text-left p-2.5 rounded-xl border text-xs transition-colors ${
                    selected
                      ? 'border-[#246BFD] bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="font-bold truncate">{c.fullName}</div>
                  <div className="flex items-center justify-between text-[11px] mt-1">
                    <span className="text-[#DC3545] font-mono">
                      Debt {formatCurrency(c.outstandingBalance, cur)}
                    </span>
                    <span className="text-[#15B88A] font-mono">
                      SC {formatCurrency(c.storeCreditBalance ?? 0, cur)}
                    </span>
                  </div>
                  {(c.advanceBalance ?? 0) > 0 && (
                    <div className="text-[10px] text-[#246BFD] font-mono">
                      Advance: {formatCurrency(c.advanceBalance ?? 0, cur)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Customer Workspace */}
        <div className="lg:col-span-9 space-y-4">
          {!activeCustomer ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-400">
              No customers found. Register customers in CRM first.
            </div>
          ) : (
            <>
              {/* Module Sub-Tabs */}
              <div className="flex flex-wrap gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-1.5">
                {(
                  [
                    ['statement', 'Account Statement', FileText],
                    ['debt', `Debt Recovery (${customerOpenDebts.length})`, Wallet],
                    ['advance', 'Advance Deposits', CreditCard],
                    ['store_credit', 'Store Credit Wallet', Coins],
                    ['credit_control', 'Credit Limit & Approvals', ShieldCheck],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    onClick={() => setTab(key)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                      tab === key
                        ? 'bg-[#246BFD] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {label}
                  </button>
                ))}
              </div>

              {tab === 'statement' && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <CustomerStatementView
                    tenant={activeTenant}
                    customer={activeCustomer}
                    account={activeAccount}
                    creditControl={activeCreditCtrl}
                    storeCredit={activeStoreCredit}
                    transactions={customerAccountTransactions}
                    canExport={canExport}
                  />
                </div>
              )}

              {/* DEBT COLLECTION & MULTI-INVOICE ALLOCATION */}
              {tab === 'debt' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCollectDebt}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold">
                          Multi-Invoice Split Debt Collection — {activeCustomer.fullName}
                        </h3>
                        <p className="text-[11px] text-slate-400">
                          Outstanding AR: <strong className="text-[#DC3545]">{formatCurrency(activeCustomer.outstandingBalance, cur)}</strong> · Settles 1100 Accounts Receivable without duplicating Sales Revenue (4000).
                        </p>
                      </div>
                      <select
                        value={allocMode}
                        onChange={(e) => setAllocMode(e.target.value as 'oldest_first' | 'selected_invoices')}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5"
                      >
                        <option value="oldest_first">Auto Allocate: Oldest Invoice First (FIFO)</option>
                        <option value="selected_invoices">Manual: Select Specific Invoices</option>
                      </select>
                    </div>

                    {/* Open Debt Invoices */}
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                      <table className="w-full text-left">
                        <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                          <tr>
                            <th className="py-2 px-3">Invoice</th>
                            <th className="py-2 px-3">Due Date</th>
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3 text-right">Original Debt</th>
                            <th className="py-2 px-3 text-right">Remaining</th>
                            {allocMode === 'selected_invoices' && (
                              <th className="py-2 px-3 text-right">Allocate Here</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {customerOpenDebts.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-6 text-center text-slate-400">
                                No open unpaid invoices on record.
                              </td>
                            </tr>
                          ) : (
                            customerOpenDebts.map((d) => (
                              <tr key={d.id}>
                                <td className="py-2 px-3 font-mono font-semibold">{d.invoiceNumber}</td>
                                <td className="py-2 px-3">{formatDate(d.dueDate)}</td>
                                <td className="py-2 px-3 capitalize">
                                  <span className={d.status === 'overdue' ? 'text-[#DC3545] font-bold' : ''}>
                                    {d.status} {d.overdueDays > 0 ? `(${d.overdueDays}d)` : ''}
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-right font-mono">
                                  {formatCurrency(d.originalDebtAmount, cur)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold text-[#DC3545]">
                                  {formatCurrency(d.remainingDebt, cur)}
                                </td>
                                {allocMode === 'selected_invoices' && (
                                  <td className="py-2 px-3 text-right">
                                    <input
                                      type="number"
                                      min={0}
                                      max={d.remainingDebt}
                                      value={selectedInvoiceAmounts[d.id] || ''}
                                      onChange={(e) =>
                                        setSelectedInvoiceAmounts((prev) => ({
                                          ...prev,
                                          [d.id]: Math.min(d.remainingDebt, Math.max(0, Number(e.target.value))),
                                        }))
                                      }
                                      placeholder="0"
                                      className="w-28 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-right font-mono"
                                    />
                                  </td>
                                )}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* Split Payment Rows */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">
                          Payment Tender Breakdown (Total: {formatCurrency(totalDebtPaymentEntered, cur)})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDebtRows((prev) => [...prev, { method: 'bank_transfer', amount: 0, reference: '' }])
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Split Method
                        </button>
                      </div>

                      {debtRows.map((row, idx) => (
                        <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <select
                            value={row.method}
                            onChange={(e) =>
                              setDebtRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, method: e.target.value as PaymentMethodType } : r
                                )
                              )
                            }
                            className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                          >
                            <option value="cash">Cash</option>
                            <option value="bank_transfer">Bank Transfer (Recorded)</option>
                            <option value="debit_card">POS / Debit Card (Recorded)</option>
                            <option value="mobile_money">Mobile Money</option>
                          </select>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={row.amount}
                            onChange={(e) =>
                              setDebtRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, amount: Math.max(0, Number(e.target.value)) } : r
                                )
                              )
                            }
                            placeholder="Amount"
                            className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 font-mono text-right"
                          />
                          <input
                            type="text"
                            value={row.reference || ''}
                            onChange={(e) =>
                              setDebtRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, reference: e.target.value } : r))
                              )
                            }
                            placeholder="Reference # (bank/POS)"
                            className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                          />
                          {debtRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setDebtRows((prev) => prev.filter((_, i) => i !== idx))}
                              className="sm:col-span-1 p-2 text-slate-400 hover:text-[#DC3545]"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={debtNotes}
                        onChange={(e) => setDebtNotes(e.target.value)}
                        placeholder="Collection remarks..."
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                      />
                      <button
                        type="submit"
                        disabled={busy || !canReceiveDebt || totalDebtPaymentEntered <= 0}
                        className="px-5 py-2 rounded-lg bg-[#15B88A] text-white font-semibold disabled:opacity-50"
                      >
                        Record Debt Collection
                      </button>
                      {lastCollection && (
                        <button
                          type="button"
                          onClick={() =>
                            exportPaymentReceiptPdf({
                              tenant: activeTenant,
                              customer: activeCustomer,
                              receiptType: 'Debt Collection Receipt',
                              collection: lastCollection,
                            })
                          }
                          className="px-4 py-2 rounded-lg bg-[#246BFD] text-white font-semibold"
                        >
                          Download Receipt PDF
                        </button>
                      )}
                    </div>
                  </form>

                  {/* Collection History */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-xs space-y-2">
                    <h4 className="font-bold">Customer Debt Collection History ({customerCollections.length})</h4>
                    {customerCollections.map((col) => (
                      <div
                        key={col.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800"
                      >
                        <div>
                          <span className="font-mono font-bold">{col.receiptNumber}</span> ·{' '}
                          {formatDate(col.collectionDate)} ·{' '}
                          <span className="text-slate-500">
                            Settled: {col.allocatedInvoices.map((i) => i.invoiceNumber).join(', ') || 'General'}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold text-[#15B88A]">
                            {formatCurrency(col.totalCollected, cur)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              exportPaymentReceiptPdf({
                                tenant: activeTenant,
                                customer: activeCustomer,
                                receiptType: 'Debt Collection Receipt',
                                collection: col,
                              })
                            }
                            className="text-[#246BFD] hover:underline"
                          >
                            PDF Receipt
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ADVANCE PAYMENTS & DEPOSITS (§5) */}
              {tab === 'advance' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleRecordAdvance}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
                  >
                    <h3 className="text-sm font-bold">
                      Record Customer Advance Deposit (Liability Account 2200)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Advance deposits increase Customer Advances Liability (2200) and never inflate Sales Revenue (4000) until redeemed on an invoice.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <input
                        type="number"
                        min={1}
                        step="0.01"
                        value={advAmount || ''}
                        onChange={(e) => setAdvAmount(Math.max(0, Number(e.target.value)))}
                        placeholder={`Amount (${cur})`}
                        required
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                      <select
                        value={advMethod}
                        onChange={(e) => setAdvMethod(e.target.value as PaymentMethodType)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="cash">Cash</option>
                        <option value="bank_transfer">Bank Transfer (Recorded)</option>
                        <option value="debit_card">POS Card (Recorded)</option>
                        <option value="mobile_money">Mobile Money</option>
                      </select>
                      <input
                        type="text"
                        value={advRef}
                        onChange={(e) => setAdvRef(e.target.value)}
                        placeholder="Bank / Slip Reference #"
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                      />
                      <input
                        type="text"
                        value={advOrderRef}
                        onChange={(e) => setAdvOrderRef(e.target.value)}
                        placeholder="Target Order / Quote #"
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={advDesc}
                        onChange={(e) => setAdvDesc(e.target.value)}
                        placeholder="Deposit purpose / custom order notes..."
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                      />
                      <button
                        type="submit"
                        disabled={busy || !canRecordAdvance || advAmount <= 0}
                        className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold disabled:opacity-50"
                      >
                        Record Advance Deposit
                      </button>
                      {lastAdvance && (
                        <button
                          type="button"
                          onClick={() =>
                            exportPaymentReceiptPdf({
                              tenant: activeTenant,
                              customer: activeCustomer,
                              receiptType: 'Advance Deposit Receipt',
                              advance: lastAdvance,
                            })
                          }
                          className="px-4 py-2 rounded-lg border border-[#246BFD] text-[#246BFD] font-semibold"
                        >
                          Print Deposit Receipt
                        </button>
                      )}
                    </div>
                  </form>

                  {/* Active & Historical Advance Deposits */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
                    <h4 className="font-bold">Customer Advance Deposits ({customerAdvances.length})</h4>
                    {customerAdvances.map((adv) => (
                      <div
                        key={adv.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold">{adv.receiptNumber}</span> ·{' '}
                            <span className="capitalize">{adv.status.replace('_', ' ')}</span> ·{' '}
                            {adv.orderReference ? `Order: ${adv.orderReference}` : 'Unassigned'}
                          </div>
                          <div className="font-mono">
                            Orig {formatCurrency(adv.originalAmount, cur)} ·{' '}
                            <strong className="text-[#246BFD]">
                              Rem {formatCurrency(adv.remainingAmount, cur)}
                            </strong>
                          </div>
                        </div>
                        {adv.remainingAmount > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={transferTarget[adv.id] || ''}
                              onChange={(e) =>
                                setTransferTarget((prev) => ({ ...prev, [adv.id]: e.target.value }))
                              }
                              placeholder="New Order / Quote #"
                              className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                if (!transferTarget[adv.id]?.trim()) return;
                                await transferAdvanceBetweenOrders({
                                  tenantId: activeTenant.id,
                                  advance: adv,
                                  customer: activeCustomer,
                                  targetOrderReference: transferTarget[adv.id],
                                  userId: uid,
                                  userName,
                                });
                                await refreshWorkspaceData();
                                setFeedback(`Transferred ${adv.receiptNumber} to ${transferTarget[adv.id]}.`);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50"
                            >
                              <ArrowRightLeft className="w-3 h-3" /> Transfer Order
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await refundAdvanceDeposit({
                                  tenantId: activeTenant.id,
                                  advance: adv,
                                  customer: activeCustomer,
                                  amount: adv.remainingAmount,
                                  refundMethod: 'cash',
                                  reason: 'Customer requested advance deposit refund',
                                  userId: uid,
                                  userName,
                                  userRole: role,
                                  userPermissions: permissions,
                                });
                                await refreshWorkspaceData();
                                setFeedback(`Refunded ${formatCurrency(adv.remainingAmount, cur)} advance deposit.`);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 text-[#DC3545] hover:bg-red-50"
                            >
                              <RotateCcw className="w-3 h-3" /> Refund Remaining
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                exportPaymentReceiptPdf({
                                  tenant: activeTenant,
                                  customer: activeCustomer,
                                  receiptType: 'Advance Deposit Receipt',
                                  advance: adv,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg text-[#246BFD] hover:underline"
                            >
                              PDF Receipt
                            </button>
                          </div>
                        )}
                      </div>
                    ))}

                    {customerAdvAllocs.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                        <div className="font-semibold text-slate-500">Advance Utilization Log</div>
                        {customerAdvAllocs.map((al) => (
                          <div key={al.id} className="flex justify-between text-[11px]">
                            <span>
                              {formatDate(al.allocatedDate)} · {al.allocationType.replace('_', ' ')} ·{' '}
                              {al.invoiceNumber || al.targetOrderId || al.notes}
                            </span>
                            <span className="font-mono font-semibold">{formatCurrency(al.amount, cur)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* STORE CREDIT WALLET (§6) */}
              {tab === 'store_credit' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <form
                      onSubmit={handleIssueStoreCredit}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                    >
                      <h3 className="text-sm font-bold text-[#15B88A]">Issue Store Credit (GL 2210)</h3>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={1}
                          step="0.01"
                          value={scAmount || ''}
                          onChange={(e) => setScAmount(Math.max(0, Number(e.target.value)))}
                          placeholder={`Amount (${cur})`}
                          required
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                        />
                        <select
                          value={scType}
                          onChange={(e) =>
                            setScType(
                              e.target.value as 'issue_promo' | 'issue_compensation' | 'issue_manual'
                            )
                          }
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                        >
                          <option value="issue_promo">Promotional Credit</option>
                          <option value="issue_compensation">Service Compensation</option>
                          <option value="issue_manual">Manual Goodwill Voucher</option>
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block">
                          <span className="text-[11px] text-slate-400">Expiry Days</span>
                          <input
                            type="number"
                            min={1}
                            value={scExpiryDays}
                            onChange={(e) => setScExpiryDays(Math.max(1, Number(e.target.value)))}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[11px] text-slate-400">Reason *</span>
                          <input
                            type="text"
                            required
                            value={scReason}
                            onChange={(e) => setScReason(e.target.value)}
                            placeholder="Reason for store credit"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                          />
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={busy || !canIssueStoreCredit || scAmount <= 0}
                        className="w-full py-2 rounded-lg bg-[#15B88A] text-white font-semibold disabled:opacity-50"
                      >
                        Issue Store Credit
                      </button>
                    </form>

                    <form
                      onSubmit={handleAdjustStoreCredit}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                    >
                      <h3 className="text-sm font-bold text-[#DC3545]">
                        Expire / Reverse Store Credit
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Available Balance:{' '}
                        <strong>{formatCurrency(activeStoreCredit?.availableBalance ?? 0, cur)}</strong>
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={0.01}
                          step="0.01"
                          value={scAdjAmount || ''}
                          onChange={(e) => setScAdjAmount(Math.max(0, Number(e.target.value)))}
                          placeholder="Amount"
                          required
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                        />
                        <select
                          value={scAdjMode}
                          onChange={(e) => setScAdjMode(e.target.value as 'reverse' | 'expire')}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                        >
                          <option value="reverse">Reverse Incorrect Credit</option>
                          <option value="expire">Write-Off Expired Credit</option>
                        </select>
                      </div>
                      <input
                        type="text"
                        required
                        value={scAdjReason}
                        onChange={(e) => setScAdjReason(e.target.value)}
                        placeholder="Mandatory audit reason..."
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                      />
                      <button
                        type="submit"
                        disabled={busy || !canIssueStoreCredit || (activeStoreCredit?.availableBalance ?? 0) <= 0}
                        className="w-full py-2 rounded-lg bg-[#DC3545] text-white font-semibold disabled:opacity-50"
                      >
                        Apply Store Credit Adjustment
                      </button>
                    </form>
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-xs space-y-2">
                    <h4 className="font-bold">Store Credit Audit History ({customerScTx.length})</h4>
                    {customerScTx.map((t) => (
                      <div key={t.id} className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                        <div>
                          <span className="font-semibold capitalize">{t.type.replace('_', ' ')}</span> · {t.reason}
                          <div className="text-[10px] text-slate-400">
                            {formatDate(t.transactionDate)} · By {t.recordedByName}
                          </div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="font-bold">{formatCurrency(t.amount, cur)}</div>
                          <div className="text-[10px] text-slate-400">Bal: {formatCurrency(t.balanceAfter, cur)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* CREDIT LIMIT & OVERRIDE APPROVALS (§9) */}
              {tab === 'credit_control' && (
                <div className="space-y-4 text-xs">
                  <form
                    onSubmit={handleSaveCreditControl}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
                  >
                    <h3 className="text-sm font-bold">
                      Customer Credit Facility & Terms — {activeCustomer.fullName}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-medium mb-1">Credit Limit ({cur})</label>
                        <input
                          type="number"
                          min={0}
                          value={ccLimit}
                          onChange={(e) => setCcLimit(Math.max(0, Number(e.target.value)))}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Allowed Payment Terms</label>
                        <select
                          value={ccTerms}
                          onChange={(e) => setCcTerms(e.target.value as CreditTerm)}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                        >
                          <option value="immediate">Immediate</option>
                          <option value="7d">Net 7 Days</option>
                          <option value="14d">Net 14 Days</option>
                          <option value="30d">Net 30 Days</option>
                          <option value="45d">Net 45 Days</option>
                          <option value="60d">Net 60 Days</option>
                          <option value="custom">Custom Days</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium mb-1">Max Overdue Days</label>
                        <input
                          type="number"
                          min={0}
                          value={ccMaxOverdue}
                          onChange={(e) => setCcMaxOverdue(Math.max(0, Number(e.target.value)))}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={ccEnabled}
                          onChange={(e) => setCcEnabled(e.target.checked)}
                        />
                        Credit Sales Allowed
                      </label>
                      <label className="flex items-center gap-2 text-[#DC3545]">
                        <input
                          type="checkbox"
                          checked={ccSuspended}
                          onChange={(e) => setCcSuspended(e.target.checked)}
                        />
                        Suspend Credit Facility
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={busy || !canOverrideCredit}
                      className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold disabled:opacity-50"
                    >
                      Save Credit Controls
                    </button>
                  </form>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
                    <h4 className="font-bold">Credit Override & Approval Log ({customerApprovals.length})</h4>
                    {customerApprovals.length === 0 ? (
                      <p className="text-slate-400">No credit overrides logged for this customer.</p>
                    ) : (
                      customerApprovals.map((ap) => (
                        <div key={ap.id} className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 flex justify-between">
                          <div>
                            <div className="font-semibold capitalize">
                              {ap.approvalType.replace('_', ' ')} · {ap.invoiceNumber || 'Account'}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Reason: {ap.reason} · Approved by {ap.approvedByName}
                            </div>
                          </div>
                          <div className="text-right font-mono">
                            <div>{formatCurrency(ap.requestedDebtAmount, cur)}</div>
                            <div className="text-[10px] text-slate-400">{formatDate(ap.approvalDate)}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
