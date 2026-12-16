import React, { useEffect, useState } from 'react';
import {
  Check,
  CreditCard,
  FileText,
  Printer,
  Receipt,
  Share2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import {
  buildDetailedReceiptText,
  exportSaleInvoicePdf,
  generateQrDataUrl,
  ReceiptCustomerContext,
  ResolvedSaleReceiptDetails,
  resolveSaleReceiptDetails,
  shareDocumentText,
} from '../services/documentService';
import { Sale, Tenant } from '../types/erp';
import { formatCurrency, formatDate } from '../utils/calculations';

interface DetailedReceiptModalProps {
  sale: Sale;
  tenant: Tenant;
  context?: ReceiptCustomerContext;
  onClose: () => void;
}

export const DetailedReceiptModal: React.FC<DetailedReceiptModalProps> = ({
  sale,
  tenant,
  context,
  onClose,
}) => {
  const [details, setDetails] = useState<ResolvedSaleReceiptDetails | null>(null);
  const [qrUrl, setQrUrl] = useState<string>('');
  const [shareNote, setShareNote] = useState<string>('');
  const [exporting, setExporting] = useState<'a4' | 'thermal' | null>(null);

  useEffect(() => {
    let mounted = true;
    resolveSaleReceiptDetails(sale, context).then((d) => {
      if (mounted) setDetails(d);
    });
    generateQrDataUrl(`SF360:${tenant.id}:${sale.invoiceNumber}:${sale.total}`).then((url) => {
      if (mounted) setQrUrl(url);
    });
    return () => {
      mounted = false;
    };
  }, [sale, tenant.id, context]);

  const handleShare = async () => {
    const resolved = details || (await resolveSaleReceiptDetails(sale, context));
    const text = buildDetailedReceiptText(sale, tenant, resolved);
    const res = await shareDocumentText({
      title: `${sale.documentType.toUpperCase()} ${sale.invoiceNumber} — ${resolved.customerName}`,
      text,
    });
    setShareNote(res === 'shared' ? 'Shared' : 'Copied to clipboard');
    setTimeout(() => setShareNote(''), 3000);
  };

  const handlePdf = async (format: 'a4' | 'thermal') => {
    setExporting(format);
    try {
      await exportSaleInvoicePdf(sale, tenant, format, context);
    } finally {
      setExporting(null);
    }
  };

  const cur = sale.currency;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header Bar */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between print:hidden">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#246BFD]" />
            <h3 className="text-sm sm:text-base font-bold text-[#10213D] dark:text-white">
              Detailed Customer Receipt · {sale.invoiceNumber}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
            aria-label="Close receipt"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Receipt Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Store & Transaction Header */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-base font-bold text-[#10213D] dark:text-white">{tenant.name}</div>
              {details?.branchName && (
                <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Branch: {details.branchName}
                </div>
              )}
              {tenant.address && <div className="text-[11px] text-slate-500">{tenant.address}</div>}
              {(tenant.phone || tenant.email) && (
                <div className="text-[11px] text-slate-500">
                  {tenant.phone || ''}
                  {tenant.phone && tenant.email ? ' · ' : ''}
                  {tenant.email || ''}
                </div>
              )}
              <div className="pt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                <span>
                  <strong className="uppercase">{sale.documentType}:</strong>{' '}
                  <span className="font-mono">{sale.invoiceNumber}</span>
                </span>
                <span>
                  <strong>Date:</strong> {formatDate(sale.createdAt)}
                </span>
                <span>
                  <strong>Cashier:</strong> {sale.cashierName}
                </span>
                <span>
                  <strong>Status:</strong>{' '}
                  <span className="uppercase font-semibold text-[#15B88A]">
                    {(sale.paymentStatus || sale.status).replace(/_/g, ' ')}
                  </span>
                </span>
                {sale.dueDate && (
                  <span className="text-amber-600 font-medium">
                    <strong>Due:</strong> {formatDate(sale.dueDate)} ({sale.creditTerms || 'net'})
                  </span>
                )}
              </div>
            </div>
            {qrUrl && (
              <div className="shrink-0 flex flex-col items-center">
                <img src={qrUrl} alt="Receipt QR Verification" className="w-20 h-20 rounded border border-slate-200 bg-white p-1" />
                <span className="text-[10px] text-slate-400 mt-1 font-mono">VERIFIED</span>
              </div>
            )}
          </div>

          {/* Customer Information */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-bold text-[#10213D] dark:text-white uppercase tracking-wide text-[11px]">
                <User className="w-3.5 h-3.5 text-[#246BFD]" />
                Customer Information
              </div>
              {details?.isRegisteredCustomer && (
                <span className="text-[11px] font-medium text-[#246BFD]">
                  {details.category || 'Regular'}
                  {details.loyaltyTier ? ` · ${details.loyaltyTier} Tier` : ''}
                  {details.loyaltyPointsAfter !== undefined ? ` · ${details.loyaltyPointsAfter} pts` : ''}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
              <div>
                <span className="text-slate-500">Full Name: </span>
                <span className="font-semibold text-[#10213D] dark:text-white">
                  {details?.customerName || sale.customerName || 'Walk-in Customer'}
                </span>
              </div>
              {details?.companyName && (
                <div>
                  <span className="text-slate-500">Company: </span>
                  <span className="font-medium">{details.companyName}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">Phone: </span>
                <span className="font-mono">{details?.phone || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500">Email: </span>
                <span>{details?.email || '—'}</span>
              </div>
              <div className="sm:col-span-2">
                <span className="text-slate-500">Address: </span>
                <span>{details?.address || 'Walk-in / No address on file'}</span>
              </div>
              {((sale.loyaltyPointsEarned ?? 0) > 0 || (sale.loyaltyPointsRedeemed ?? 0) > 0) && (
                <div className="sm:col-span-2 text-emerald-600 dark:text-emerald-400">
                  Loyalty Activity: +{sale.loyaltyPointsEarned ?? 0} earned
                  {(sale.loyaltyPointsRedeemed ?? 0) > 0 ? ` · -${sale.loyaltyPointsRedeemed} redeemed` : ''}
                </div>
              )}
            </div>
          </div>

          {/* Detailed Products Purchased */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 font-bold text-[#10213D] dark:text-white uppercase tracking-wide text-[11px]">
              Products Bought ({sale.items.length} items)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left text-[11px]">
                    <th className="px-3 py-2 font-medium">Product & SKU</th>
                    <th className="px-3 py-2 font-medium text-right">Qty</th>
                    <th className="px-3 py-2 font-medium text-right">Unit Price</th>
                    <th className="px-3 py-2 font-medium text-right">Disc.</th>
                    <th className="px-3 py-2 font-medium text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {sale.items.map((i, idx) => (
                    <tr key={`${i.productId}_${idx}`}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-[#10213D] dark:text-white">{i.productName}</div>
                        <div className="text-[10px] font-mono text-slate-400">SKU: {i.sku}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{i.quantity}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {formatCurrency(i.unitPrice, cur)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                        {i.discount > 0 ? `-${formatCurrency(i.discount, cur)}` : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                        {formatCurrency(i.lineTotal, cur)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals & Payment Breakdown */}
            <div className="p-4 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="font-bold text-[11px] uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Payment Method Breakdown
                </div>
                {sale.payments && sale.payments.length > 0 ? (
                  sale.payments.map((p, idx) => (
                    <div key={idx} className="flex items-start justify-between text-[11px] gap-2">
                      <div>
                        <span className="capitalize font-medium">
                          {(p.customMethodName || p.method).replace(/_/g, ' ')}
                        </span>
                        {p.reference && <span className="text-slate-400 font-mono"> · Ref: {p.reference}</span>}
                        {p.confirmationStatus && (
                          <div className="text-[10px] text-slate-400 capitalize">
                            {p.confirmationStatus.replace(/_/g, ' ')}
                          </div>
                        )}
                      </div>
                      <span className="font-mono tabular-nums font-medium">
                        {formatCurrency(p.amount, cur)}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="flex justify-between text-[11px]">
                    <span className="capitalize">{sale.paymentMethod.replace(/_/g, ' ')}</span>
                    <span className="font-mono">{formatCurrency(sale.amountPaid, cur)}</span>
                  </div>
                )}
              </div>

              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-500">Subtotal:</span>
                  <span className="font-mono tabular-nums">{formatCurrency(sale.subtotal, cur)}</span>
                </div>
                {sale.discountTotal > 0 && (
                  <div className="flex justify-between text-emerald-600">
                    <span>Total Discount:</span>
                    <span className="font-mono tabular-nums">-{formatCurrency(sale.discountTotal, cur)}</span>
                  </div>
                )}
                {sale.taxTotal > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Tax:</span>
                    <span className="font-mono tabular-nums">{formatCurrency(sale.taxTotal, cur)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold pt-1 border-t border-slate-200 dark:border-slate-800 text-[#10213D] dark:text-white">
                  <span>Total Payable:</span>
                  <span className="font-mono tabular-nums">{formatCurrency(sale.total, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Amount Paid:</span>
                  <span className="font-mono tabular-nums font-medium">{formatCurrency(sale.amountPaid, cur)}</span>
                </div>
                {(sale.changeGiven ?? 0) > 0 && (
                  <div className="flex justify-between text-blue-600">
                    <span>Cash Change Returned:</span>
                    <span className="font-mono tabular-nums">{formatCurrency(sale.changeGiven ?? 0, cur)}</span>
                  </div>
                )}
                {sale.balanceDue > 0 && (
                  <div className="flex justify-between font-bold text-[#DC3545]">
                    <span>Charged to Customer Account:</span>
                    <span className="font-mono tabular-nums">{formatCurrency(sale.balanceDue, cur)}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Store Credit, Advance Payments & Debit/Credit Account Information */}
          {details?.isRegisteredCustomer && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Store Credit */}
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/20 p-3.5 space-y-1.5 text-[11px]">
                <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300 uppercase">
                  <Wallet className="w-3.5 h-3.5" /> Store Credit
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Before Sale:</span>
                  <span className="font-mono">{formatCurrency(details.storeCreditBefore, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Used Here:</span>
                  <span className="font-mono">{formatCurrency(details.storeCreditUsed, cur)}</span>
                </div>
                {details.storeCreditAdded > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Added (Overpay):</span>
                    <span className="font-mono">+{formatCurrency(details.storeCreditAdded, cur)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold pt-1 border-t border-emerald-200 dark:border-emerald-900">
                  <span>Remaining Credit:</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-300">
                    {formatCurrency(details.storeCreditAfter, cur)}
                  </span>
                </div>
                {details.storeCreditLiveBalance !== details.storeCreditAfter && (
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>Current Live Bal:</span>
                    <span className="font-mono">{formatCurrency(details.storeCreditLiveBalance, cur)}</span>
                  </div>
                )}
                <div className="text-[10px] text-slate-500 pt-0.5">
                  Issued: {formatCurrency(details.storeCreditTotalIssued, cur)} · Redeemed:{' '}
                  {formatCurrency(details.storeCreditTotalRedeemed, cur)}
                  {details.storeCreditExpiresAt ? ` · Exp ${formatDate(details.storeCreditExpiresAt)}` : ''}
                </div>
              </div>

              {/* Advance Payments */}
              <div className="rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/70 dark:bg-blue-950/20 p-3.5 space-y-1.5 text-[11px]">
                <div className="flex items-center gap-1.5 font-bold text-blue-800 dark:text-blue-300 uppercase">
                  <CreditCard className="w-3.5 h-3.5" /> Advance Payments
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Before Sale:</span>
                  <span className="font-mono">{formatCurrency(details.advanceBefore, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Applied Here:</span>
                  <span className="font-mono">{formatCurrency(details.advanceUsed, cur)}</span>
                </div>
                {details.advanceAdded > 0 && (
                  <div className="flex justify-between text-blue-700">
                    <span>Added (Overpay):</span>
                    <span className="font-mono">+{formatCurrency(details.advanceAdded, cur)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold pt-1 border-t border-blue-200 dark:border-blue-900">
                  <span>Remaining Advance:</span>
                  <span className="font-mono text-blue-700 dark:text-blue-300">
                    {formatCurrency(details.advanceAfter, cur)}
                  </span>
                </div>
                {details.advanceLiveBalance !== details.advanceAfter && (
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>Current Live Bal:</span>
                    <span className="font-mono">{formatCurrency(details.advanceLiveBalance, cur)}</span>
                  </div>
                )}
                {details.advanceReceipts.length > 0 ? (
                  <div className="text-[10px] text-slate-500 pt-0.5 space-y-0.5">
                    {details.advanceReceipts.slice(0, 3).map((adv) => (
                      <div key={adv.receiptNumber} className="flex justify-between">
                        <span className="font-mono">{adv.receiptNumber}</span>
                        <span className="font-mono">{formatCurrency(adv.remainingAmount, cur)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  details.advanceReceiptRefs.length > 0 && (
                    <div className="text-[10px] text-slate-500 pt-0.5">
                      Refs: {details.advanceReceiptRefs.join(', ')}
                    </div>
                  )
                )}
              </div>

              {/* Debit & Credit Account */}
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 space-y-1.5 text-[11px]">
                <div className="flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300 uppercase">
                  <FileText className="w-3.5 h-3.5" /> Debit & Credit Account
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Previous Debt:</span>
                  <span className="font-mono">{formatCurrency(details.previousDebt, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Charged on Sale:</span>
                  <span className="font-mono">{formatCurrency(details.debtAddedOnSale, cur)}</span>
                </div>
                <div className="flex justify-between font-bold pt-1 border-t border-amber-200 dark:border-amber-900">
                  <span>Total Debt After:</span>
                  <span className="font-mono text-[#DC3545]">
                    {formatCurrency(details.debtAfterSale, cur)}
                  </span>
                </div>
                {details.liveOutstandingDebt !== details.debtAfterSale && (
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>Current Live Debt:</span>
                    <span className="font-mono font-semibold">{formatCurrency(details.liveOutstandingDebt, cur)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">Credit Limit:</span>
                  <span className="font-mono">{formatCurrency(details.creditLimit, cur)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Available Credit:</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(details.liveAvailableCredit, cur)}
                  </span>
                </div>
                {details.overdueAmount > 0 && (
                  <div className="flex justify-between text-[#DC3545] font-semibold">
                    <span>Overdue Debt:</span>
                    <span className="font-mono">{formatCurrency(details.overdueAmount, cur)}</span>
                  </div>
                )}
                <div className="text-[10px] text-slate-500 uppercase pt-0.5">
                  Status: {details.creditStatus.replace(/_/g, ' ')}
                </div>
              </div>
            </div>
          )}

          {/* Lifetime Debit/Credit Totals & Open Debt Invoices */}
          {details?.isRegisteredCustomer && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-[11px] space-y-1.5 bg-slate-50 dark:bg-slate-950">
              <div className="flex flex-wrap justify-between gap-2 text-slate-600 dark:text-slate-300">
                <span>
                  Lifetime Purchases: <strong className="font-mono">{formatCurrency(details.totalPurchases, cur)}</strong>
                </span>
                <span>
                  Direct Payments: <strong className="font-mono">{formatCurrency(details.totalPayments, cur)}</strong>
                </span>
                <span>
                  Total Debits: <strong className="font-mono">{formatCurrency(details.totalDebits, cur)}</strong>
                </span>
                <span>
                  Total Credits: <strong className="font-mono">{formatCurrency(details.totalCredits, cur)}</strong>
                </span>
              </div>
              {details.openDebtInvoices.length > 0 && (
                <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-200 dark:border-slate-800">
                  <strong>Open Debt Invoices:</strong>{' '}
                  {details.openDebtInvoices
                    .slice(0, 4)
                    .map((d) => `${d.invoiceNumber} (${formatCurrency(d.remainingDebt, cur)}, due ${formatDate(d.dueDate)})`)
                    .join(' · ')}
                </div>
              )}
            </div>
          )}

          {sale.notes && (
            <div className="text-[11px] text-slate-500 px-1">
              <strong>Notes:</strong> {sale.notes}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2 print:hidden">
          <button
            onClick={() => handlePdf('thermal')}
            disabled={exporting !== null}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            {exporting === 'thermal' ? 'Generating...' : 'Thermal PDF'}
          </button>
          <button
            onClick={() => handlePdf('a4')}
            disabled={exporting !== null}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            {exporting === 'a4' ? 'Generating...' : 'A4 PDF'}
          </button>
          <button
            onClick={handleShare}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {shareNote ? <Check className="w-3.5 h-3.5 text-[#15B88A]" /> : <Share2 className="w-3.5 h-3.5" />}
            {shareNote || 'Share'}
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#246BFD] text-white text-xs font-semibold hover:bg-blue-600"
          >
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
        </div>
      </div>
    </div>
  );
};
