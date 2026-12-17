import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import { localDb } from '../offline/db';
import {
  Branch,
  Customer,
  CustomerAccount,
  CustomerAccountTransaction,
  CustomerAdvancePayment,
  CustomerCreditLimit,
  CustomerDebtRecord,
  DebtCollection,
  RefundTransaction,
  Sale,
  StoreCreditAccount,
  Tenant,
} from '../types/erp';
import { formatCurrency, formatDate, roundMoney } from '../utils/calculations';

export interface ReceiptCustomerContext {
  customer?: Customer | null;
  account?: CustomerAccount | null;
  creditControl?: CustomerCreditLimit | null;
  storeCredit?: StoreCreditAccount | null;
  activeAdvances?: CustomerAdvancePayment[];
  openDebts?: CustomerDebtRecord[];
  branch?: Branch | null;
}

export interface ResolvedSaleReceiptDetails {
  isRegisteredCustomer: boolean;
  branchName?: string;
  customerName: string;
  companyName?: string;
  phone?: string;
  email?: string;
  address?: string;
  category?: string;
  loyaltyTier?: string;
  loyaltyPointsBefore?: number;
  loyaltyPointsAfter?: number;
  loyaltyPointsLive?: number;
  // Store Credit
  storeCreditBefore: number;
  storeCreditUsed: number;
  storeCreditAdded: number;
  storeCreditAfter: number;
  storeCreditLiveBalance: number;
  storeCreditTotalIssued: number;
  storeCreditTotalRedeemed: number;
  storeCreditStatus?: string;
  storeCreditExpiresAt?: string;
  // Advance Payments
  advanceBefore: number;
  advanceUsed: number;
  advanceAdded: number;
  advanceAfter: number;
  advanceLiveBalance: number;
  advanceReceipts: Array<{
    receiptNumber: string;
    originalAmount: number;
    remainingAmount: number;
    depositDate: string;
    orderReference?: string;
  }>;
  advanceReceiptRefs: string[];
  // Debit & Credit Account
  previousDebt: number;
  debtAddedOnSale: number;
  debtAfterSale: number;
  liveOutstandingDebt: number;
  creditLimit: number;
  availableCreditAtSale: number;
  liveAvailableCredit: number;
  overdueAmount: number;
  creditStatus: string;
  totalDebits: number;
  totalCredits: number;
  totalPurchases: number;
  totalPayments: number;
  openDebtInvoices: Array<{
    invoiceNumber: string;
    remainingDebt: number;
    dueDate: string;
    status: string;
  }>;
}

export async function resolveSaleReceiptDetails(
  sale: Sale,
  provided?: ReceiptCustomerContext
): Promise<ResolvedSaleReceiptDetails> {
  let customer = provided?.customer ?? null;
  let account = provided?.account ?? null;
  let creditControl = provided?.creditControl ?? null;
  let storeCredit = provided?.storeCredit ?? null;
  let activeAdvances = provided?.activeAdvances ?? [];
  let openDebts = provided?.openDebts ?? [];
  let branch = provided?.branch ?? null;

  try {
    if (!branch && sale.branchId) {
      branch = (await localDb.branches.get(sale.branchId)) || null;
    }
    if (sale.customerId) {
      const [c, a, cl, sc, advs, debts] = await Promise.all([
        customer ? Promise.resolve(customer) : localDb.customers.get(sale.customerId),
        account
          ? Promise.resolve(account)
          : localDb.customerAccounts
              .where('customerId')
              .equals(sale.customerId)
              .and((x) => x.tenantId === sale.tenantId)
              .first(),
        creditControl
          ? Promise.resolve(creditControl)
          : localDb.customerCreditLimits
              .where('customerId')
              .equals(sale.customerId)
              .and((x) => x.tenantId === sale.tenantId)
              .first(),
        storeCredit
          ? Promise.resolve(storeCredit)
          : localDb.storeCreditAccounts
              .where('customerId')
              .equals(sale.customerId)
              .and((x) => x.tenantId === sale.tenantId)
              .first(),
        activeAdvances.length > 0
          ? Promise.resolve(activeAdvances)
          : localDb.customerAdvancePayments
              .where('customerId')
              .equals(sale.customerId)
              .and(
                (p) =>
                  p.tenantId === sale.tenantId &&
                  p.remainingAmount > 0 &&
                  (p.status === 'active' || p.status === 'partially_used')
              )
              .toArray(),
        openDebts.length > 0
          ? Promise.resolve(openDebts)
          : localDb.customerDebtRecords
              .where('customerId')
              .equals(sale.customerId)
              .and(
                (d) =>
                  d.tenantId === sale.tenantId &&
                  d.remainingDebt > 0 &&
                  d.status !== 'paid' &&
                  d.status !== 'written_off'
              )
              .toArray(),
      ]);
      customer = c || null;
      account = a || null;
      creditControl = cl || null;
      storeCredit = sc || null;
      activeAdvances = advs || [];
      openDebts = debts || [];
    }
  } catch {
    // Fallback cleanly to snapshot on sale if IndexedDB is unavailable
  }

  const snap = sale.customerReceiptSnapshot;
  const isRegisteredCustomer = Boolean(sale.customerId || customer || snap);
  const addressFromCustomer = customer
    ? [customer.address, customer.city, customer.state, customer.country]
        .filter((x): x is string => Boolean(x && x.trim()))
        .join(', ')
    : '';

  const scUsed = roundMoney(snap?.storeCreditUsed ?? sale.storeCreditUsed ?? 0);
  const scAdded = roundMoney(snap?.storeCreditAdded ?? 0);
  const scLive = roundMoney(storeCredit?.availableBalance ?? customer?.storeCreditBalance ?? account?.storeCreditBalance ?? 0);
  const scAfter = roundMoney(snap?.storeCreditAfter ?? scLive);
  const scBefore = roundMoney(snap?.storeCreditBefore ?? Math.max(0, scAfter - scAdded + scUsed));

  const advUsed = roundMoney(snap?.advanceUsed ?? sale.advanceUsed ?? 0);
  const advAdded = roundMoney(snap?.advanceAdded ?? 0);
  const advLiveFromList = roundMoney(activeAdvances.reduce((s, a) => s + a.remainingAmount, 0));
  const advLive = roundMoney(
    activeAdvances.length > 0
      ? advLiveFromList
      : (account?.advanceBalance ?? customer?.advanceBalance ?? snap?.advanceAfter ?? 0)
  );
  const advAfter = roundMoney(snap?.advanceAfter ?? advLive);
  const advBefore = roundMoney(snap?.advanceBefore ?? Math.max(0, advAfter - advAdded + advUsed));

  const liveDebt = roundMoney(account?.outstandingDebt ?? customer?.outstandingBalance ?? snap?.newDebt ?? sale.balanceDue);
  const debtAddedOnSale = roundMoney(snap?.debtAdded ?? sale.balanceDue ?? 0);
  const debtAfterSale = roundMoney(snap?.newDebt ?? liveDebt);
  const previousDebt = roundMoney(snap?.previousDebt ?? Math.max(0, debtAfterSale - debtAddedOnSale));
  const creditLimit = roundMoney(snap?.creditLimit ?? creditControl?.creditLimit ?? customer?.creditLimit ?? account?.creditLimit ?? 0);
  const availableCreditAtSale = roundMoney(snap?.availableCredit ?? Math.max(0, creditLimit - debtAfterSale));
  const liveAvailableCredit = roundMoney(Math.max(0, creditLimit - liveDebt));

  return {
    isRegisteredCustomer,
    branchName: branch?.name,
    customerName: customer?.fullName || sale.customerName || 'Walk-in Customer',
    companyName: snap?.companyName || customer?.companyName,
    phone: snap?.phone || customer?.phone,
    email: snap?.email || customer?.email,
    address: snap?.address || addressFromCustomer || undefined,
    category: snap?.category || customer?.category,
    loyaltyTier: snap?.loyaltyTier || customer?.loyaltyTier,
    loyaltyPointsBefore: snap?.loyaltyPointsBefore,
    loyaltyPointsAfter: snap?.loyaltyPointsAfter ?? customer?.loyaltyPoints,
    loyaltyPointsLive: customer?.loyaltyPoints ?? snap?.loyaltyPointsAfter,
    storeCreditBefore: scBefore,
    storeCreditUsed: scUsed,
    storeCreditAdded: scAdded,
    storeCreditAfter: scAfter,
    storeCreditLiveBalance: scLive,
    storeCreditTotalIssued: roundMoney(storeCredit?.totalIssued ?? scLive + scUsed),
    storeCreditTotalRedeemed: roundMoney(storeCredit?.totalRedeemed ?? scUsed),
    storeCreditStatus: storeCredit?.status || (isRegisteredCustomer ? 'active' : undefined),
    storeCreditExpiresAt: snap?.storeCreditExpiresAt || storeCredit?.expiresAt,
    advanceBefore: advBefore,
    advanceUsed: advUsed,
    advanceAdded: advAdded,
    advanceAfter: advAfter,
    advanceLiveBalance: advLive,
    advanceReceipts: activeAdvances.map((a) => ({
      receiptNumber: a.receiptNumber,
      originalAmount: a.originalAmount,
      remainingAmount: a.remainingAmount,
      depositDate: a.depositDate,
      orderReference: a.orderReference,
    })),
    advanceReceiptRefs:
      activeAdvances.length > 0
        ? activeAdvances.map((a) => a.receiptNumber)
        : snap?.advanceReceiptRefs || [],
    previousDebt,
    debtAddedOnSale,
    debtAfterSale,
    liveOutstandingDebt: liveDebt,
    creditLimit,
    availableCreditAtSale,
    liveAvailableCredit,
    overdueAmount: roundMoney(account?.overdueAmount ?? customer?.overdueAmount ?? snap?.overdueAmount ?? 0),
    creditStatus: snap?.creditStatus || creditControl?.creditStatus || account?.creditStatus || customer?.creditStatus || (isRegisteredCustomer ? 'good_standing' : 'walk_in'),
    totalDebits: roundMoney(account?.totalDebits ?? customer?.totalDebits ?? snap?.totalDebits ?? debtAfterSale),
    totalCredits: roundMoney(account?.totalCredits ?? customer?.totalCredits ?? snap?.totalCredits ?? sale.amountPaid),
    totalPurchases: roundMoney(account?.totalPurchases ?? customer?.totalPurchases ?? snap?.totalPurchases ?? sale.total),
    totalPayments: roundMoney(account?.totalPayments ?? customer?.totalPayments ?? snap?.totalPayments ?? sale.amountPaid),
    openDebtInvoices: openDebts.map((d) => ({
      invoiceNumber: d.invoiceNumber,
      remainingDebt: d.remainingDebt,
      dueDate: d.dueDate,
      status: d.status,
    })),
  };
}

export function buildDetailedReceiptText(
  sale: Sale,
  tenant: Tenant,
  details: ResolvedSaleReceiptDetails
): string {
  const cur = sale.currency;
  const lines: string[] = [
    `${tenant.name}`,
    ...(tenant.address ? [tenant.address] : []),
    ...(tenant.phone ? [`Tel: ${tenant.phone}${tenant.email ? ` · ${tenant.email}` : ''}`] : []),
    `--------------------------------`,
    `${sale.documentType.toUpperCase()} #: ${sale.invoiceNumber}`,
    `Date: ${formatDate(sale.createdAt)} · Cashier: ${sale.cashierName}`,
    ...(details.branchName ? [`Branch: ${details.branchName}`] : []),
    `Status: ${(sale.paymentStatus || sale.status).toUpperCase()}`,
    ``,
    `CUSTOMER INFORMATION`,
    `Name: ${details.customerName}${details.companyName ? ` (${details.companyName})` : ''}`,
    ...(details.category ? [`Tier/Category: ${details.category}${details.loyaltyTier ? ` · ${details.loyaltyTier}` : ''}`] : []),
    ...(details.phone ? [`Phone: ${details.phone}`] : []),
    ...(details.email ? [`Email: ${details.email}`] : []),
    ...(details.address ? [`Address: ${details.address}`] : []),
    ...(details.isRegisteredCustomer && details.loyaltyPointsAfter !== undefined
      ? [`Loyalty Points: ${details.loyaltyPointsAfter} pts${(sale.loyaltyPointsEarned ?? 0) > 0 ? ` (+${sale.loyaltyPointsEarned} earned)` : ''}`]
      : []),
    ``,
    `PRODUCTS BOUGHT`,
    ...sale.items.map(
      (i, idx) =>
        `${idx + 1}. ${i.productName} [${i.sku}] — ${i.quantity} x ${formatCurrency(i.unitPrice, cur)}${i.discount > 0 ? ` (Disc -${formatCurrency(i.discount, cur)})` : ''} = ${formatCurrency(i.lineTotal, cur)}`
    ),
    ``,
    `TOTALS & PAYMENT BREAKDOWN`,
    `Subtotal: ${formatCurrency(sale.subtotal, cur)}`,
    ...(sale.discountTotal > 0 ? [`Discount: -${formatCurrency(sale.discountTotal, cur)}`] : []),
    ...(sale.taxTotal > 0 ? [`Tax: ${formatCurrency(sale.taxTotal, cur)}`] : []),
    `TOTAL PAYABLE: ${formatCurrency(sale.total, cur)}`,
    `Amount Paid: ${formatCurrency(sale.amountPaid, cur)}`,
    ...((sale.changeGiven ?? 0) > 0 ? [`Change Returned: ${formatCurrency(sale.changeGiven ?? 0, cur)}`] : []),
    ...(sale.balanceDue > 0 ? [`Charged to Account: ${formatCurrency(sale.balanceDue, cur)}`] : []),
    ...(sale.payments || []).map(
      (p) =>
        `• ${(p.customMethodName || p.method).replace(/_/g, ' ').toUpperCase()}: ${formatCurrency(p.amount, cur)}${p.reference ? ` (Ref: ${p.reference})` : ''}`
    ),
  ];

  if (details.isRegisteredCustomer) {
    lines.push(
      ``,
      `STORE CREDIT ACCOUNT`,
      `Before Sale: ${formatCurrency(details.storeCreditBefore, cur)} | Used: ${formatCurrency(details.storeCreditUsed, cur)} | Added: ${formatCurrency(details.storeCreditAdded, cur)}`,
      `Remaining Store Credit: ${formatCurrency(details.storeCreditAfter, cur)}${details.storeCreditLiveBalance !== details.storeCreditAfter ? ` (Live: ${formatCurrency(details.storeCreditLiveBalance, cur)})` : ''}`,
      ...(details.storeCreditExpiresAt ? [`Expires: ${formatDate(details.storeCreditExpiresAt)}`] : []),
      ``,
      `ADVANCE PAYMENT ACCOUNT`,
      `Before Sale: ${formatCurrency(details.advanceBefore, cur)} | Applied: ${formatCurrency(details.advanceUsed, cur)} | Added: ${formatCurrency(details.advanceAdded, cur)}`,
      `Remaining Advance Balance: ${formatCurrency(details.advanceAfter, cur)}${details.advanceLiveBalance !== details.advanceAfter ? ` (Live: ${formatCurrency(details.advanceLiveBalance, cur)})` : ''}`,
      ...(details.advanceReceiptRefs.length > 0 ? [`Active Deposit Refs: ${details.advanceReceiptRefs.join(', ')}`] : []),
      ``,
      `DEBIT & CREDIT ACCOUNT SUMMARY`,
      `Previous Debt: ${formatCurrency(details.previousDebt, cur)}`,
      `Debt Charged Here: ${formatCurrency(details.debtAddedOnSale, cur)}`,
      `Total Debt After Sale: ${formatCurrency(details.debtAfterSale, cur)}${details.liveOutstandingDebt !== details.debtAfterSale ? ` (Current Live Debt: ${formatCurrency(details.liveOutstandingDebt, cur)})` : ''}`,
      `Credit Limit: ${formatCurrency(details.creditLimit, cur)} | Available Credit: ${formatCurrency(details.liveAvailableCredit, cur)}`,
      ...(details.overdueAmount > 0 ? [`Overdue Balance: ${formatCurrency(details.overdueAmount, cur)}`] : []),
      `Credit Status: ${details.creditStatus.replace(/_/g, ' ').toUpperCase()}`,
      ...(sale.dueDate ? [`Due Date (${sale.creditTerms || 'net'}): ${formatDate(sale.dueDate)}`] : [])
    );
  }

  return lines.join('\n');
}

export async function generateQrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    width: 180,
    margin: 1,
    color: { dark: '#10213D', light: '#FFFFFF' },
  });
}

export async function exportSaleInvoicePdf(
  sale: Sale,
  tenant: Tenant,
  format: 'a4' | 'thermal' = 'a4',
  context?: ReceiptCustomerContext
): Promise<void> {
  const details = await resolveSaleReceiptDetails(sale, context);
  const qr = await generateQrDataUrl(`SF360:${tenant.id}:${sale.invoiceNumber}:${sale.total}`);

  if (format === 'thermal') {
    const customerLinesCount =
      2 +
      (details.companyName ? 1 : 0) +
      (details.phone ? 1 : 0) +
      (details.email ? 1 : 0) +
      (details.address ? 2 : 0) +
      (details.isRegisteredCustomer ? 2 : 0);
    const itemsHeight = sale.items.length * 10 + (sale.items.some((i) => i.discount > 0) ? sale.items.length * 4 : 0);
    const paymentsHeight = Math.max(1, sale.payments?.length || 1) * 5 + 26;
    const accountSectionsHeight = details.isRegisteredCustomer
      ? 92 +
        (details.advanceReceipts.length > 0 ? details.advanceReceipts.length * 4 + 5 : 0) +
        (details.openDebtInvoices.length > 0 ? Math.min(4, details.openDebtInvoices.length) * 4 + 6 : 0)
      : 10;
    const estimatedHeight = Math.max(
      235,
      62 + customerLinesCount * 4 + itemsHeight + paymentsHeight + accountSectionsHeight + 48
    );

    const doc = new jsPDF({ unit: 'mm', format: [80, estimatedHeight] });
    let y = 9;
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(tenant.name.slice(0, 30), 40, y, { align: 'center' });
    y += 4.5;
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    if (details.branchName) {
      doc.text(`Branch: ${details.branchName}`.slice(0, 42), 40, y, { align: 'center' });
      y += 3.8;
    }
    if (tenant.address) {
      const addrWrapped = doc.splitTextToSize(tenant.address, 68);
      doc.text(addrWrapped, 40, y, { align: 'center' });
      y += addrWrapped.length * 3.5;
    }
    if (tenant.phone || tenant.email) {
      doc.text(`${tenant.phone || ''}${tenant.phone && tenant.email ? ' · ' : ''}${tenant.email || ''}`.slice(0, 44), 40, y, { align: 'center' });
      y += 4;
    }

    doc.line(5, y, 75, y);
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(`${sale.documentType.toUpperCase()}: ${sale.invoiceNumber}`, 40, y, { align: 'center' });
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(`Date: ${formatDate(sale.createdAt)}`, 6, y);
    doc.text(`Cashier: ${sale.cashierName.slice(0, 14)}`, 74, y, { align: 'right' });
    y += 3.8;
    doc.text(`Status: ${(sale.paymentStatus || sale.status).toUpperCase()}`, 6, y);
    if (sale.dueDate) {
      doc.text(`Due: ${formatDate(sale.dueDate)}`, 74, y, { align: 'right' });
    }
    y += 3.5;

    // Customer Info Section
    doc.line(5, y, 75, y);
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.text('CUSTOMER DETAILS', 6, y);
    y += 3.8;
    doc.setFont('helvetica', 'normal');
    doc.text(`Name: ${details.customerName}`.slice(0, 42), 6, y);
    y += 3.6;
    if (details.companyName) {
      doc.text(`Company: ${details.companyName}`.slice(0, 42), 6, y);
      y += 3.6;
    }
    if (details.phone) {
      doc.text(`Phone: ${details.phone}`.slice(0, 42), 6, y);
      y += 3.6;
    }
    if (details.email) {
      doc.text(`Email: ${details.email}`.slice(0, 42), 6, y);
      y += 3.6;
    }
    if (details.address) {
      const cAddr = doc.splitTextToSize(`Addr: ${details.address}`, 68);
      doc.text(cAddr, 6, y);
      y += cAddr.length * 3.5;
    }
    if (details.isRegisteredCustomer) {
      doc.text(
        `Tier: ${details.category || 'Regular'}${details.loyaltyTier ? ` (${details.loyaltyTier})` : ''} · Pts: ${details.loyaltyPointsAfter ?? 0}`,
        6,
        y
      );
      y += 3.8;
    }

    // Products Bought Section
    doc.line(5, y, 75, y);
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.text('PRODUCTS PURCHASED', 6, y);
    doc.text('TOTAL', 74, y, { align: 'right' });
    y += 4;
    doc.setFont('helvetica', 'normal');

    for (const item of sale.items) {
      doc.setFont('helvetica', 'bold');
      doc.text(`${item.productName}`.slice(0, 38), 6, y);
      y += 3.5;
      doc.setFont('helvetica', 'normal');
      doc.text(`[${item.sku}] ${item.quantity} x ${formatCurrency(item.unitPrice, sale.currency)}`, 6, y);
      doc.text(formatCurrency(item.lineTotal, sale.currency), 74, y, { align: 'right' });
      y += 3.6;
      if (item.discount > 0) {
        doc.text(`  Line Discount:`, 6, y);
        doc.text(`-${formatCurrency(item.discount, sale.currency)}`, 74, y, { align: 'right' });
        y += 3.5;
      }
      y += 0.8;
    }

    doc.line(5, y, 75, y);
    y += 4;
    doc.text('Subtotal:', 6, y);
    doc.text(formatCurrency(sale.subtotal, sale.currency), 74, y, { align: 'right' });
    y += 3.8;
    if (sale.discountTotal > 0) {
      doc.text('Total Discount:', 6, y);
      doc.text(`-${formatCurrency(sale.discountTotal, sale.currency)}`, 74, y, { align: 'right' });
      y += 3.8;
    }
    if (sale.taxTotal > 0) {
      doc.text('Tax:', 6, y);
      doc.text(formatCurrency(sale.taxTotal, sale.currency), 74, y, { align: 'right' });
      y += 3.8;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('TOTAL PAYABLE:', 6, y);
    doc.text(formatCurrency(sale.total, sale.currency), 74, y, { align: 'right' });
    y += 4.5;
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.text('Amount Paid:', 6, y);
    doc.text(formatCurrency(sale.amountPaid, sale.currency), 74, y, { align: 'right' });
    y += 3.8;

    if (sale.payments && sale.payments.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.text('Payment Breakdown:', 6, y);
      y += 3.8;
      doc.setFont('helvetica', 'normal');
      for (const p of sale.payments) {
        const label = (p.customMethodName || p.method.replace(/_/g, ' ')).slice(0, 22);
        doc.text(`• ${label}${p.reference ? ` (${p.reference.slice(0, 10)})` : ''}`, 6, y);
        doc.text(formatCurrency(p.amount, sale.currency), 74, y, { align: 'right' });
        y += 3.8;
      }
    } else {
      doc.text(`Paid (${sale.paymentMethod}):`, 6, y);
      doc.text(formatCurrency(sale.amountPaid, sale.currency), 74, y, { align: 'right' });
      y += 3.8;
    }

    if ((sale.changeGiven ?? 0) > 0) {
      doc.text('Cash Change Returned:', 6, y);
      doc.text(formatCurrency(sale.changeGiven ?? 0, sale.currency), 74, y, { align: 'right' });
      y += 3.8;
    }
    if (sale.balanceDue > 0) {
      doc.setFont('helvetica', 'bold');
      doc.text('Charged to Customer Account:', 6, y);
      doc.text(formatCurrency(sale.balanceDue, sale.currency), 74, y, { align: 'right' });
      y += 4;
      doc.setFont('helvetica', 'normal');
    }

    if (details.isRegisteredCustomer) {
      doc.line(5, y, 75, y);
      y += 4;
      doc.setFont('helvetica', 'bold');
      doc.text('STORE CREDIT SUMMARY', 6, y);
      y += 3.8;
      doc.setFont('helvetica', 'normal');
      doc.text('Previous Balance:', 6, y);
      doc.text(formatCurrency(details.storeCreditBefore, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      doc.text('Used on This Sale:', 6, y);
      doc.text(formatCurrency(details.storeCreditUsed, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      if (details.storeCreditAdded > 0) {
        doc.text('Added (Overpayment):', 6, y);
        doc.text(formatCurrency(details.storeCreditAdded, sale.currency), 74, y, { align: 'right' });
        y += 3.5;
      }
      doc.setFont('helvetica', 'bold');
      doc.text('Remaining Store Credit:', 6, y);
      doc.text(formatCurrency(details.storeCreditAfter, sale.currency), 74, y, { align: 'right' });
      y += 3.8;
      doc.setFont('helvetica', 'normal');
      if (details.storeCreditLiveBalance !== details.storeCreditAfter) {
        doc.text('Current Live Store Credit:', 6, y);
        doc.text(formatCurrency(details.storeCreditLiveBalance, sale.currency), 74, y, { align: 'right' });
        y += 3.5;
      }
      if (details.storeCreditExpiresAt) {
        doc.text(`Expires: ${formatDate(details.storeCreditExpiresAt)}`, 6, y);
        y += 3.8;
      }

      doc.line(5, y, 75, y);
      y += 4;
      doc.setFont('helvetica', 'bold');
      doc.text('ADVANCE PAYMENT SUMMARY', 6, y);
      y += 3.8;
      doc.setFont('helvetica', 'normal');
      doc.text('Previous Advance:', 6, y);
      doc.text(formatCurrency(details.advanceBefore, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      doc.text('Applied to Sale:', 6, y);
      doc.text(formatCurrency(details.advanceUsed, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      if (details.advanceAdded > 0) {
        doc.text('Added (Overpayment):', 6, y);
        doc.text(formatCurrency(details.advanceAdded, sale.currency), 74, y, { align: 'right' });
        y += 3.5;
      }
      doc.setFont('helvetica', 'bold');
      doc.text('Remaining Advance Balance:', 6, y);
      doc.text(formatCurrency(details.advanceAfter, sale.currency), 74, y, { align: 'right' });
      y += 3.8;
      doc.setFont('helvetica', 'normal');
      if (details.advanceLiveBalance !== details.advanceAfter) {
        doc.text('Current Live Advance:', 6, y);
        doc.text(formatCurrency(details.advanceLiveBalance, sale.currency), 74, y, { align: 'right' });
        y += 3.5;
      }
      if (details.advanceReceipts.length > 0) {
        for (const adv of details.advanceReceipts.slice(0, 4)) {
          doc.text(`Ref ${adv.receiptNumber} Rem:`, 6, y);
          doc.text(formatCurrency(adv.remainingAmount, sale.currency), 74, y, { align: 'right' });
          y += 3.5;
        }
      }

      doc.line(5, y, 75, y);
      y += 4;
      doc.setFont('helvetica', 'bold');
      doc.text('DEBIT & CREDIT ACCOUNT', 6, y);
      y += 3.8;
      doc.setFont('helvetica', 'normal');
      doc.text('Previous Debt Balance:', 6, y);
      doc.text(formatCurrency(details.previousDebt, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      doc.text('New Debt on Receipt:', 6, y);
      doc.text(formatCurrency(details.debtAddedOnSale, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      doc.setFont('helvetica', 'bold');
      doc.text('Total Debt After Sale:', 6, y);
      doc.text(formatCurrency(details.debtAfterSale, sale.currency), 74, y, { align: 'right' });
      y += 3.8;
      doc.setFont('helvetica', 'normal');
      if (details.liveOutstandingDebt !== details.debtAfterSale) {
        doc.text('Current Live Debt:', 6, y);
        doc.text(formatCurrency(details.liveOutstandingDebt, sale.currency), 74, y, { align: 'right' });
        y += 3.5;
      }
      doc.text('Credit Limit:', 6, y);
      doc.text(formatCurrency(details.creditLimit, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      doc.text('Available Credit:', 6, y);
      doc.text(formatCurrency(details.liveAvailableCredit, sale.currency), 74, y, { align: 'right' });
      y += 3.5;
      if (details.overdueAmount > 0) {
        doc.text('Overdue Debt:', 6, y);
        doc.text(formatCurrency(details.overdueAmount, sale.currency), 74, y, { align: 'right' });
        y += 3.5;
      }
      doc.text(`Account Status: ${details.creditStatus.replace(/_/g, ' ').toUpperCase()}`, 6, y);
      y += 3.8;
    }

    doc.addImage(qr, 'PNG', 27, y + 2, 26, 26);
    y += 31;
    doc.setFont('helvetica', 'bold');
    doc.text('Thank you for your business!', 40, y, { align: 'center' });
    doc.save(`${sale.invoiceNumber}-thermal.pdf`);
    return;
  }

  // A4 Detailed Invoice / Receipt Layout
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const ensureSpace = (currentY: number, needed: number): number => {
    if (currentY + needed > 278) {
      doc.addPage();
      return 18;
    }
    return currentY;
  };

  doc.setFillColor(16, 33, 61);
  doc.rect(0, 0, 210, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(17);
  doc.setFont('helvetica', 'bold');
  doc.text(tenant.name, 14, 14);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${tenant.address || ''}${tenant.phone ? ' · ' + tenant.phone : ''}${tenant.email ? ' · ' + tenant.email : ''}`,
    14,
    21
  );
  if (details.branchName || tenant.taxId) {
    doc.text(
      `${details.branchName ? `Branch: ${details.branchName}` : ''}${details.branchName && tenant.taxId ? ' · ' : ''}${tenant.taxId ? `Tax ID: ${tenant.taxId}` : ''}`,
      14,
      27
    );
  }

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`DETAILED ${sale.documentType.toUpperCase()}`, 196, 14, { align: 'right' });
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(sale.invoiceNumber, 196, 21, { align: 'right' });
  doc.text(`Date: ${formatDate(sale.createdAt)}`, 196, 27, { align: 'right' });

  // Customer Profile + Transaction Meta Box
  doc.setTextColor(16, 33, 61);
  let y = 40;
  doc.setFillColor(246, 248, 252);
  doc.roundedRect(14, y, 150, 34, 2, 2, 'F');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('CUSTOMER INFORMATION', 18, y + 6);
  doc.text('TRANSACTION DETAILS', 100, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `${details.customerName}${details.companyName ? ` (${details.companyName})` : ''}`.slice(0, 44),
    18,
    y + 12
  );
  doc.text(`Phone: ${details.phone || '—'} · Email: ${details.email || '—'}`.slice(0, 48), 18, y + 17.5);
  const custAddrLines = doc.splitTextToSize(`Address: ${details.address || 'Walk-in / Not specified'}`, 78);
  doc.text(custAddrLines.slice(0, 2), 18, y + 23);
  if (details.isRegisteredCustomer) {
    doc.text(
      `Category: ${details.category || 'Regular'} · Loyalty: ${details.loyaltyTier || 'Standard'} (${details.loyaltyPointsAfter ?? 0} pts)`,
      18,
      y + 31.5
    );
  }

  doc.text(`Cashier: ${sale.cashierName}`, 100, y + 12);
  doc.text(`Payment Status: ${(sale.paymentStatus || sale.status).toUpperCase()}`, 100, y + 17.5);
  doc.text(`Currency: ${sale.currency}`, 100, y + 23);
  if (sale.dueDate) {
    doc.text(`Due Date: ${formatDate(sale.dueDate)} (${sale.creditTerms || 'net'})`, 100, y + 28.5);
  }

  doc.addImage(qr, 'PNG', 168, y + 3, 28, 28);

  // Products Purchased Table
  y = 82;
  doc.setFillColor(16, 33, 61);
  doc.rect(14, y - 5, 182, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('#', 16, y);
  doc.text('Product & SKU', 24, y);
  doc.text('Qty', 114, y, { align: 'right' });
  doc.text('Unit Price', 142, y, { align: 'right' });
  doc.text(sale.taxTotal > 0 ? 'Tax' : 'Disc.', 166, y, { align: 'right' });
  doc.text('Line Total', 194, y, { align: 'right' });
  y += 7;

  doc.setTextColor(16, 33, 61);
  doc.setFont('helvetica', 'normal');
  sale.items.forEach((item, idx) => {
    y = ensureSpace(y, 8);
    doc.text(String(idx + 1), 16, y);
    doc.text(`${item.productName} [${item.sku}]`.slice(0, 52), 24, y);
    doc.text(String(item.quantity), 114, y, { align: 'right' });
    doc.text(formatCurrency(item.unitPrice, sale.currency), 142, y, { align: 'right' });
    doc.text(formatCurrency(sale.taxTotal > 0 ? item.taxAmount : item.discount, sale.currency), 166, y, { align: 'right' });
    doc.text(formatCurrency(item.lineTotal, sale.currency), 194, y, { align: 'right' });
    y += 6.5;
  });

  // Totals & Split Payment Breakdown Side-by-Side
  y = ensureSpace(y + 3, 45);
  doc.line(14, y, 196, y);
  y += 6;
  const splitStartY = y;

  // Left: Split Payments
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Payment & Split Tender Breakdown', 14, y);
  y += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  if (sale.payments && sale.payments.length > 0) {
    for (const p of sale.payments) {
      const methodLabel = (p.customMethodName || p.method.replace(/_/g, ' ')).toUpperCase();
      doc.text(
        `• ${methodLabel}${p.reference ? ` · Ref: ${p.reference}` : ''}${p.confirmationStatus ? ` [${p.confirmationStatus.replace(/_/g, ' ')}]` : ''}`.slice(0, 62),
        14,
        y
      );
      doc.text(formatCurrency(p.amount, sale.currency), 114, y, { align: 'right' });
      y += 5;
    }
  } else {
    doc.text(`• ${sale.paymentMethod.replace(/_/g, ' ').toUpperCase()}`, 14, y);
    doc.text(formatCurrency(sale.amountPaid, sale.currency), 114, y, { align: 'right' });
    y += 5;
  }
  const leftEndY = y;

  // Right: Totals
  let ty = splitStartY;
  doc.setFont('helvetica', 'normal');
  doc.text('Subtotal:', 128, ty);
  doc.text(formatCurrency(sale.subtotal, sale.currency), 194, ty, { align: 'right' });
  ty += 5.5;
  doc.text('Total Discount:', 128, ty);
  doc.text(`-${formatCurrency(sale.discountTotal, sale.currency)}`, 194, ty, { align: 'right' });
  ty += 5.5;
  if (sale.taxTotal > 0) {
    doc.text('Tax:', 128, ty);
    doc.text(formatCurrency(sale.taxTotal, sale.currency), 194, ty, { align: 'right' });
    ty += 5.5;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Total Payable:', 128, ty);
  doc.text(formatCurrency(sale.total, sale.currency), 194, ty, { align: 'right' });
  ty += 6;
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Amount Paid:', 128, ty);
  doc.text(formatCurrency(sale.amountPaid, sale.currency), 194, ty, { align: 'right' });
  ty += 5;
  doc.text('Balance Charged to Account:', 128, ty);
  doc.text(formatCurrency(sale.balanceDue, sale.currency), 194, ty, { align: 'right' });
  ty += 5;
  if ((sale.changeGiven ?? 0) > 0) {
    doc.text('Cash Change Returned:', 128, ty);
    doc.text(formatCurrency(sale.changeGiven ?? 0, sale.currency), 194, ty, { align: 'right' });
    ty += 5;
  }

  y = Math.max(leftEndY, ty) + 6;

  // Customer Store Credit, Advance Payment & Debit/Credit Summary Cards
  if (details.isRegisteredCustomer) {
    y = ensureSpace(y, 56);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('CUSTOMER ACCOUNT BALANCES — STORE CREDIT, ADVANCE PAYMENTS & DEBIT SUMMARY', 14, y);
    y += 4;

    const cardWidth = 58;
    const gap = 4;
    const cardHeight = 44;

    // Card 1: Store Credit
    doc.setFillColor(240, 253, 249);
    doc.roundedRect(14, y, cardWidth, cardHeight, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('STORE CREDIT', 17, y + 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Before Sale: ${formatCurrency(details.storeCreditBefore, sale.currency)}`, 17, y + 12);
    doc.text(`Used Here: ${formatCurrency(details.storeCreditUsed, sale.currency)}`, 17, y + 17);
    doc.text(`Added Here: ${formatCurrency(details.storeCreditAdded, sale.currency)}`, 17, y + 22);
    doc.setFont('helvetica', 'bold');
    doc.text(`Remaining: ${formatCurrency(details.storeCreditAfter, sale.currency)}`, 17, y + 28);
    doc.setFont('helvetica', 'normal');
    doc.text(`Live Balance: ${formatCurrency(details.storeCreditLiveBalance, sale.currency)}`, 17, y + 33);
    doc.text(
      details.storeCreditExpiresAt ? `Expires: ${formatDate(details.storeCreditExpiresAt)}` : `Status: ${(details.storeCreditStatus || 'active').toUpperCase()}`,
      17,
      y + 38.5
    );

    // Card 2: Advance Payments
    const c2X = 14 + cardWidth + gap;
    doc.setFillColor(239, 246, 255);
    doc.roundedRect(c2X, y, cardWidth, cardHeight, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('ADVANCE PAYMENTS', c2X + 3, y + 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Before Sale: ${formatCurrency(details.advanceBefore, sale.currency)}`, c2X + 3, y + 12);
    doc.text(`Applied Here: ${formatCurrency(details.advanceUsed, sale.currency)}`, c2X + 3, y + 17);
    doc.text(`Added Here: ${formatCurrency(details.advanceAdded, sale.currency)}`, c2X + 3, y + 22);
    doc.setFont('helvetica', 'bold');
    doc.text(`Remaining: ${formatCurrency(details.advanceAfter, sale.currency)}`, c2X + 3, y + 28);
    doc.setFont('helvetica', 'normal');
    doc.text(`Live Balance: ${formatCurrency(details.advanceLiveBalance, sale.currency)}`, c2X + 3, y + 33);
    doc.text(
      `Refs: ${details.advanceReceiptRefs.length > 0 ? details.advanceReceiptRefs.slice(0, 2).join(', ') : 'None'}`.slice(0, 32),
      c2X + 3,
      y + 38.5
    );

    // Card 3: Debit & Credit Account
    const c3X = c2X + cardWidth + gap;
    doc.setFillColor(255, 247, 237);
    doc.roundedRect(c3X, y, cardWidth, cardHeight, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('DEBIT & CREDIT ACCOUNT', c3X + 3, y + 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Prev Debt: ${formatCurrency(details.previousDebt, sale.currency)}`, c3X + 3, y + 12);
    doc.text(`New Debt Here: ${formatCurrency(details.debtAddedOnSale, sale.currency)}`, c3X + 3, y + 17);
    doc.setFont('helvetica', 'bold');
    doc.text(`Debt After Sale: ${formatCurrency(details.debtAfterSale, sale.currency)}`, c3X + 3, y + 22.5);
    doc.setFont('helvetica', 'normal');
    doc.text(`Live Debt: ${formatCurrency(details.liveOutstandingDebt, sale.currency)}`, c3X + 3, y + 28);
    doc.text(`Limit: ${formatCurrency(details.creditLimit, sale.currency)}`, c3X + 3, y + 33);
    doc.text(
      `Avail: ${formatCurrency(details.liveAvailableCredit, sale.currency)} · ${details.creditStatus.replace(/_/g, ' ').toUpperCase()}`.slice(0, 32),
      c3X + 3,
      y + 38.5
    );

    y += cardHeight + 6;

    // Cumulative Lifetime Totals & Open Invoices/Advances Detail Strip
    y = ensureSpace(y, 18);
    doc.setFontSize(8);
    doc.text(
      `Lifetime Account Totals — Purchases: ${formatCurrency(details.totalPurchases, sale.currency)} · Direct Payments: ${formatCurrency(details.totalPayments, sale.currency)} · Total Debits: ${formatCurrency(details.totalDebits, sale.currency)} · Total Credits: ${formatCurrency(details.totalCredits, sale.currency)}${details.overdueAmount > 0 ? ` · Overdue: ${formatCurrency(details.overdueAmount, sale.currency)}` : ''}`,
      14,
      y
    );
    y += 5;

    if (details.openDebtInvoices.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.text('Open Customer Debt Invoices:', 14, y);
      doc.setFont('helvetica', 'normal');
      const debtStr = details.openDebtInvoices
        .slice(0, 5)
        .map((d) => `${d.invoiceNumber}: ${formatCurrency(d.remainingDebt, sale.currency)} (Due ${formatDate(d.dueDate)})`)
        .join(' | ');
      const wrapped = doc.splitTextToSize(debtStr, 140);
      doc.text(wrapped, 58, y);
      y += wrapped.length * 4.5;
    }
  }

  if (sale.notes) {
    y = ensureSpace(y + 2, 10);
    doc.setFontSize(8);
    doc.text(`Notes: ${sale.notes}`, 14, y);
    y += 6;
  }

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Generated by SALESFLOW 360 — Verified Detailed Customer Receipt', 14, 286);
  doc.save(`${sale.invoiceNumber}.pdf`);
}

export function exportCustomerStatementPdf(params: {
  tenant: Tenant;
  customer: Customer;
  account: CustomerAccount;
  transactions: CustomerAccountTransaction[];
  periodLabel?: string;
}): void {
  const { tenant, customer, account, transactions } = params;
  const cur = tenant.baseCurrency;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(16, 33, 61);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(`${tenant.name} — Customer Account Statement`, 14, 14);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Generated: ${new Date().toLocaleDateString()} · Period: ${params.periodLabel || 'All History'}`,
    14,
    22
  );

  let y = 42;
  doc.setTextColor(16, 33, 61);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`${customer.fullName}${customer.companyName ? ` (${customer.companyName})` : ''}`, 14, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  y += 5;
  doc.text(`Phone: ${customer.phone} · Email: ${customer.email || '—'} · Credit Status: ${account.creditStatus.toUpperCase()}`, 14, y);

  y += 8;
  doc.setFillColor(243, 246, 250);
  doc.rect(14, y - 4, 182, 20, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text(`Outstanding Debt: ${formatCurrency(account.outstandingDebt, cur)}`, 18, y + 2);
  doc.text(`Advance Balance: ${formatCurrency(account.advanceBalance, cur)}`, 78, y + 2);
  doc.text(`Store Credit: ${formatCurrency(account.storeCreditBalance, cur)}`, 140, y + 2);
  doc.setFont('helvetica', 'normal');
  doc.text(`Credit Limit: ${formatCurrency(account.creditLimit, cur)}`, 18, y + 10);
  doc.text(`Available Credit: ${formatCurrency(account.availableCredit, cur)}`, 78, y + 10);
  doc.text(`Overdue: ${formatCurrency(account.overdueAmount, cur)}`, 140, y + 10);

  y += 24;
  doc.setFillColor(16, 33, 61);
  doc.rect(14, y - 5, 182, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Date', 16, y);
  doc.text('Invoice / Ref', 38, y);
  doc.text('Description', 70, y);
  doc.text('Debit', 132, y, { align: 'right' });
  doc.text('Credit', 158, y, { align: 'right' });
  doc.text('Debt Bal', 194, y, { align: 'right' });
  y += 7;

  doc.setTextColor(16, 33, 61);
  doc.setFont('helvetica', 'normal');
  for (const tx of transactions) {
    if (y > 276) {
      doc.addPage();
      y = 20;
    }
    doc.text(formatDate(tx.transactionDate).slice(0, 11), 16, y);
    doc.text((tx.invoiceNumber || tx.reference || tx.ledgerType).slice(0, 16), 38, y);
    doc.text(tx.description.slice(0, 32), 70, y);
    doc.text(tx.entryDirection === 'debit' ? formatCurrency(tx.amount, cur) : '—', 132, y, { align: 'right' });
    doc.text(tx.entryDirection === 'credit' ? formatCurrency(tx.amount, cur) : '—', 158, y, { align: 'right' });
    doc.text(formatCurrency(tx.runningDebtBalance, cur), 194, y, { align: 'right' });
    y += 6;
  }

  doc.save(`Statement-${customer.fullName.replace(/\s+/g, '_')}.pdf`);
}

export function exportPaymentReceiptPdf(params: {
  tenant: Tenant;
  customer: Customer;
  receiptType: 'Advance Deposit Receipt' | 'Debt Collection Receipt';
  advance?: CustomerAdvancePayment;
  collection?: DebtCollection;
}): void {
  const { tenant, customer, receiptType, advance, collection } = params;
  const cur = tenant.baseCurrency;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const receiptNo = advance?.receiptNumber || collection?.receiptNumber || 'RCP';
  const amount = advance?.originalAmount || collection?.totalCollected || 0;
  const dateStr = advance?.depositDate || collection?.collectionDate || new Date().toISOString();

  doc.setFillColor(16, 33, 61);
  doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(`${tenant.name} — ${receiptType}`, 14, 14);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Receipt No: ${receiptNo} · Date: ${formatDate(dateStr)}`, 14, 22);

  let y = 44;
  doc.setTextColor(16, 33, 61);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(`Received From: ${customer.fullName}`, 14, y);
  doc.setFont('helvetica', 'normal');
  y += 6;
  doc.text(`Phone: ${customer.phone} · Email: ${customer.email || '—'}`, 14, y);
  y += 8;
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total Received: ${formatCurrency(amount, cur)}`, 14, y);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  y += 8;

  if (advance) {
    doc.text(`Method: ${advance.paymentMethod.replace(/_/g, ' ').toUpperCase()}`, 14, y);
    y += 6;
    if (advance.reference) {
      doc.text(`Reference: ${advance.reference}`, 14, y);
      y += 6;
    }
    if (advance.orderReference) {
      doc.text(`Order / Quote Reference: ${advance.orderReference}`, 14, y);
      y += 6;
    }
    doc.text(`Remaining Advance Credit: ${formatCurrency(advance.remainingAmount, cur)}`, 14, y);
  }

  if (collection) {
    doc.setFont('helvetica', 'bold');
    doc.text('Payment Tender Breakdown:', 14, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    for (const p of collection.paymentRows) {
      doc.text(
        `• ${p.method.replace(/_/g, ' ').toUpperCase()}${p.reference ? ` (${p.reference})` : ''}: ${formatCurrency(p.amount, cur)}`,
        16,
        y
      );
      y += 5;
    }
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.text('Invoices Settled:', 14, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    for (const inv of collection.allocatedInvoices) {
      doc.text(`• ${inv.invoiceNumber}: ${formatCurrency(inv.amount, cur)}`, 16, y);
      y += 5;
    }
  }

  doc.save(`${receiptNo}.pdf`);
}

export function exportRefundCreditNotePdf(refund: RefundTransaction, tenant: Tenant): void {
  const cur = tenant.baseCurrency;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFillColor(16, 33, 61);
  doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(`${tenant.name} — Refund & Credit Note`, 14, 14);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Credit Note: ${refund.refundNumber} · Original Invoice: ${refund.invoiceNumber}`, 14, 22);

  let y = 44;
  doc.setTextColor(16, 33, 61);
  doc.setFontSize(10);
  doc.text(`Customer: ${refund.customerName || 'Walk-in Customer'}`, 14, y);
  y += 6;
  doc.text(`Date Processed: ${formatDate(refund.refundDate)}`, 14, y);
  y += 6;
  doc.text(`Processed By: ${refund.processedByName}`, 14, y);
  y += 6;
  doc.text(`Refund Destination: ${refund.refundDestination.replace(/_/g, ' ').toUpperCase()}`, 14, y);
  y += 6;
  if (refund.reference) {
    doc.text(`Reference: ${refund.reference}`, 14, y);
    y += 6;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`Refund Amount: ${formatCurrency(refund.refundAmount, cur)}`, 14, y + 4);
  y += 12;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Reason: ${refund.reason}`, 14, y);
  if (refund.debtReducedAmount) {
    y += 6;
    doc.text(`Customer Debt Reduced By: ${formatCurrency(refund.debtReducedAmount, cur)}`, 14, y);
  }

  doc.save(`CreditNote-${refund.refundNumber}.pdf`);
}

export async function shareDocumentText(params: {
  title: string;
  text: string;
}): Promise<'shared' | 'copied'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: params.title, text: params.text });
      return 'shared';
    } catch {
      // fallback to clipboard
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(`${params.title}\n\n${params.text}`);
  }
  return 'copied';
}

export function exportTableToExcel(
  sheetName: string,
  filename: string,
  rows: Record<string, string | number | boolean | undefined>[]
): void {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportTableToCsv(
  filename: string,
  rows: Record<string, string | number | boolean | undefined>[]
): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      headers
        .map((h) => {
          const val = String(r[h] ?? '').replace(/"/g, '""');
          return `"${val}"`;
        })
        .join(',')
    ),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

export function exportReportPdf(params: {
  title: string;
  tenant: Tenant;
  columns: string[];
  rows: (string | number)[][];
  summaryLines?: string[];
  filename: string;
}): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFillColor(16, 33, 61);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`${params.tenant.name} — ${params.title}`, 14, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Generated: ${new Date().toLocaleString()} · Currency: ${params.tenant.baseCurrency}`, 14, 20);

  let y = 36;
  doc.setTextColor(16, 33, 61);
  if (params.summaryLines && params.summaryLines.length > 0) {
    doc.setFontSize(9);
    for (const line of params.summaryLines) {
      doc.text(line, 14, y);
      y += 5;
    }
    y += 4;
  }

  const colCount = Math.max(1, params.columns.length);
  const colWidth = 182 / colCount;
  doc.setFillColor(243, 246, 250);
  doc.rect(14, y - 5, 182, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  params.columns.forEach((c, idx) => {
    doc.text(String(c).slice(0, 20), 15 + idx * colWidth, y);
  });
  y += 7;

  doc.setFont('helvetica', 'normal');
  for (const row of params.rows) {
    if (y > 278) {
      doc.addPage();
      y = 20;
    }
    row.forEach((cell, idx) => {
      doc.text(String(cell ?? '').slice(0, 22), 15 + idx * colWidth, y);
    });
    y += 6;
  }

  doc.save(params.filename.endsWith('.pdf') ? params.filename : `${params.filename}.pdf`);
}

export function parseCsvText(csvText: string): Record<string, string>[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.replace(/^"|"$/g, '').trim());
  return lines.slice(1).map((line) => {
    const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? '';
    });
    return obj;
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const APP_GUIDE_SECTIONS: Array<{
  title: string;
  intro: string;
  bullets: string[];
}> = [
  {
    title: '1. Authentication, Onboarding & Multi-Tenant Architecture',
    intro:
      'SALESFLOW 360 is an offline-first, multi-tenant ERP platform running on React, TypeScript, IndexedDB (Dexie.js), and Firebase Spark (Auth + Firestore) with strict per-business isolation.',
    bullets: [
      'Sign In & Verification: Authenticate via Google Sign-In or Email/Password, or explore freely inside the local Demo Sandbox before creating a live workspace.',
      'Create or Join Business: Owners create a workspace (setting base currency, country, invoice prefix, overpayment policy, and store credit expiry). Staff join by pasting an Invitation ID from Employees & HR.',
      'Offline-First Architecture: Every transaction persists immediately in browser IndexedDB, queues idempotently, and syncs to Firestore automatically when online without paid gateways or third-party APIs.',
      'Zero Automatic Taxes: All product lines, POS totals, invoices, and receipts calculate with 0% automatic tax.',
    ],
  },
  {
    title: '2. Overview: Executive Dashboard & Global Workspace Controls',
    intro:
      'The Dashboard provides a real-time command center filtered by your active branch or consolidated across the entire company (for admins).',
    bullets: [
      'Executive KPIs: Monitor today/period revenue, total orders, outstanding customer debt, low-stock alerts, active leads, and profit metrics in your base currency.',
      'Header Controls: Use Global Search to jump to products, customers, or invoices; check Notifications; toggle Light/Dark theme; monitor Online/Offline sync queue; and install as a PWA.',
      'Branch Switcher: Admins can view "All Branches (Consolidated)" or drill into one store; branch-scoped roles are locked to their assigned branch(es).',
    ],
  },
  {
    title: '3. Sales & POS: POS Terminal & Fast Customer Search',
    intro:
      'Built for rapid counter checkout with barcode scanning, searchable customer lookup, live financial visibility, and shift cash accountability.',
    bullets: [
      'Product & Barcode Lookup: Search by name, SKU, or barcode, filter by category, or scan barcodes with USB scanners / device camera.',
      'Fast Customer Combobox: Type a customer name, company, phone, or email and navigate with Arrow Down/Up + Enter to select instantly across large customer directories.',
      'Live Customer Financial Summary Panel: Selecting any customer immediately shows Debt Balance, Credit Limit, Available Credit, Overdue Debt, Advance Deposit Balance, Store Credit Balance, Total Purchases, Total Payments, Last Purchase Date, and Last Payment Date.',
      'Hold Drafts & Cash Shifts: Hold incomplete orders as drafts and recall them later; open cash shifts with an opening float and close shifts with expected vs. actual cash variance tracking.',
      'Price & Discount Controls: Only roles with discount/approve/admin permissions can override retail unit prices or apply line/order discounts (blocked for Sales Reps).',
    ],
  },
  {
    title: '4. Sales & POS: Dynamic Split Payments & Overpayment Policy',
    intro:
      'Clicking CHECKOUT opens the interactive Split Payment Checkout Window where one sale can be settled across multiple payment methods at once.',
    bullets: [
      '7 Supported Payment Modes: Cash, Bank Transfer, POS / Debit & Credit Card, Store Credit, Customer Advance Payment, Customer Credit / Pay Later, and Configurable Custom Methods.',
      'Single Sale, Linked Allocations: Paying e.g. Cash + Transfer + Card + Store Credit + Advance + Credit creates ONE Sale with separate linked PaymentAllocation rows—never duplicate sales.',
      'Validation Guardrails: Prevents duplicate allocation, blocks over-spending Store Credit or Advance balances, checks payment dates/references, and blocks unauthorized credit creation.',
      'Configurable Overpayment Policy: Automatically returns Cash Change, deposits excess as Customer Advance Payment (Account 2200), or converts excess into Store Credit (Account 2210).',
    ],
  },
  {
    title: '5. Sales & POS: Credit Sales, Credit Limits & Manager Overrides',
    intro:
      'Authorized staff can approve Pay Later / Credit / Partial sales while protecting cashflow through automated limit and overdue debt rules.',
    bullets: [
      'Payment Types: Choose Full Payment, Partial Payment, Credit Sale, Pay Later, or Split Payment at checkout.',
      'Credit Limit & Overdue Verification: Requires a registered customer. Computes proposed debt + live debt against approved Credit Limit and blocks overdue accounts.',
      'Credit Terms & Reminders: Supports Immediate, 7d, 14d, 30d, 45d, 60d, and Custom Due Dates with WhatsApp/Email payment reminders in Customer Accounts.',
      'Authorized Manager Override: Over-limit or overdue credit sales cannot be approved silently—managers must supply an override reason, creating an immutable CreditApproval audit record.',
    ],
  },
  {
    title: '6. Sales & POS: Sales History, Invoices, Quotations & 6-Option Refunds',
    intro:
      'Track all completed sales, drafts/quotations, partial settlements, receipts, and full or partial refunds in one searchable ledger.',
    bullets: [
      'Invoices & Receipts: View or download A4 Invoice PDFs, 80mm Thermal Receipts, Detailed Customer Receipts, or export the sales table to Excel.',
      '6-Option Refund Engine: Refund eligible items via Cash, Bank Transfer, Card Reversal, Issue Store Credit, Add to Advance Balance, or Apply to Customer Debt (reducing receivables first).',
      'Financial & Stock Reversal: Restores inventory stock, updates customer wallets/debt, writes a Credit Note PDF, posts balanced reversal journals, and blocks double refunds.',
    ],
  },
  {
    title: '7. Sales & POS: Online Storefront',
    intro:
      'Provide a clean customer-facing digital storefront synced directly with your active product catalog and stock availability.',
    bullets: [
      'Catalog Sync: Displays active products, pricing, categories, and live stock status without needing external e-commerce subscriptions.',
      'Order Capture: Customer storefront orders flow into your sales/order records with consistent inventory and pricing.',
    ],
  },
  {
    title: '8. Detailed Customer Receipts (Thermal, A4 PDF, Text & QR)',
    intro:
      'Every sale stores a CustomerReceiptSnapshot and links live wallet & account records so customer receipts are always complete and audit-ready.',
    bullets: [
      'Full Customer Identity: Shows Customer Name, Company, Phone, Email, Address, Category, Loyalty Tier & Points Earned/Balance, Cashier, and Branch.',
      'Itemized Products & Split Payments: Lists every product bought (qty, unit price, discount, line total, 0% tax) and every payment allocation row with reference numbers.',
      'Store Credit Account Section: Shows Store Credit Before, Used on Sale, Added, Remaining After Sale, Live Balance, Total Issued, Total Redeemed, and Expiry.',
      'Advance Payment Account Section: Shows Advance Before, Used on Sale, Added, Remaining After Sale, Live Advance Balance, and linked Deposit Receipt Numbers.',
      'Debit & Credit Summary: Shows Previous Debt, Debt Added/Reduced, New Outstanding Debt, Credit Limit, Available Credit, Overdue Debt, Open Debt Invoices, and QR verification.',
    ],
  },
  {
    title: '9. CRM & Growth: Customers Directory & 360 Profile',
    intro:
      'Manage customer relationships, communication notes, credit profiles, lifetime purchases, and direct debt repayments.',
    bullets: [
      'Customer Directory: Search by name, company, phone, or email; filter by category (Retail, Wholesale, VIP, Corporate, Regular, Potential, Inactive) and archived status.',
      '360 Profile Drawer: View Lifetime Value, Debt, Advance, Store Credit, Purchase History with one-click Detailed Receipts, WhatsApp/Email links, and Activity Notes.',
      'Role Protection: Bulk CSV Import, Excel Export, Archive/Restore, Credit Limit changes, and Debt Repayment collection inside CRM are restricted to authorized roles.',
    ],
  },
  {
    title: '10. CRM & Growth: Leads Management',
    intro:
      'Capture inbound and outbound prospects before they become paying customers so no inquiry slips through the cracks.',
    bullets: [
      'Lead Tracking: Record contact details, lead source, interest value, status (New, Contacted, Qualified, Lost), and follow-up dates.',
      'Qualification Workflow: Update notes and convert qualified leads cleanly into active CRM customer profiles or pipeline opportunities.',
    ],
  },
  {
    title: '11. CRM & Growth: Sales Pipeline',
    intro:
      'Visualize B2B and high-value retail deals moving across structured pipeline stages.',
    bullets: [
      'Stage Management: Track deals across Prospecting, Proposal/Quote, Negotiation, Won, and Lost stages with expected revenue totals.',
      'CRM Integration: Link pipeline opportunities directly to CRM customers and jump straight to POS or invoicing when won.',
    ],
  },
  {
    title: '12. CRM & Growth: Loyalty & Rewards',
    intro:
      'Reward repeat customers with automatic loyalty points and tier progression tied directly to POS checkouts.',
    bullets: [
      'Tiers & Points: Customers automatically earn points on purchases and progress through loyalty tiers (Bronze, Silver, Gold, Platinum).',
      'POS Redemption: Eligible customers can redeem loyalty points directly on the POS Terminal as an order discount (with points balances tracked on detailed receipts).',
    ],
  },
  {
    title: '13. Inventory & Supply: Products & Catalog Management',
    intro:
      'Central product master with SKU/barcodes, multi-tier pricing, product variants, expiry dates, and printable barcode/QR labels.',
    bullets: [
      'Multi-Tier Pricing & Variants: Configure Cost Price, Retail, Wholesale, and Special/Promo prices, plus size/color/pack variants and batch/expiry numbers.',
      'Barcode & QR Label Printing: Generate CODE128 barcodes and QR product labels on demand for shelf tags or item stickers.',
      'Role Security: Cost Prices, Add/Edit Product actions, and Excel Catalog Export are hidden from Sales Reps while keeping Barcode Labels accessible.',
    ],
  },
  {
    title: '14. Inventory & Supply: Inventory & Stock Ledger',
    intro:
      'Real-time multi-branch stock tracking with audit-logged adjustments and low-stock reorder alerts.',
    bullets: [
      'Automatic Deductions & Restorations: Completed POS sales deduct branch stock automatically; refunds and returns restore stock with full movement history.',
      'Stock Adjustments & Alerts: Record manual stock counts, damaged/expired write-offs, or restocks and monitor items at or below Reorder Level.',
      'Negative Stock Policy: Configurable in Settings to either block out-of-stock POS sales or permit controlled negative stock.',
    ],
  },
  {
    title: '15. Inventory & Supply: Suppliers Directory',
    intro:
      'Maintain approved vendor records, payment terms, and supplier balances alongside purchasing history.',
    bullets: [
      'Vendor Profiles: Store supplier company names, contacts, tax IDs, phone/email details, and preferred product links.',
      'Payables Visibility: Track vendor balances arising from received Purchase Orders and supplier returns (restricted to authorized procurement/admin/finance roles).',
    ],
  },
  {
    title: '16. Inventory & Supply: Purchasing & Goods Received Notes (GRN)',
    intro:
      'Streamline procurement from Purchase Order creation through Goods Received Notes and purchase returns.',
    bullets: [
      'Purchase Orders & GRN: Issue POs to suppliers and receive items into branch inventory—automatically updating product stock, branch stock, and Inventory/Accounts Payable ledgers.',
      'Purchase Returns: Return defective or excess goods back to suppliers with full inventory and financial ledger adjustments.',
    ],
  },
  {
    title: '17. Finance & Teams: Finance & Cashbook',
    intro:
      'Record day-to-day operating expenses, non-POS income, and cash/bank cashbook movements with balanced accounting entries.',
    bullets: [
      'Expense & Income Tracking: Log rent, utilities, transport, salaries, and miscellaneous cash/bank income with categories and payment methods.',
      'Net Cashflow Monitoring: Tracks cashbook inflows vs. operating outflows alongside POS and debt collection cash movements.',
    ],
  },
  {
    title: '18. Finance & Teams: Customer Accounts, Advances, Store Credit & Debt Recovery',
    intro:
      'Dedicated financial control center separating Customer Debt (Receivables), Advance Deposits (Liability 2200), and Store Credit (Liability 2210).',
    bullets: [
      'Consistent Accounting Definitions: Customer Debit increases amount owed; Customer Credit reduces amount owed; Debt is unpaid receivables; Advance & Store Credit are liabilities.',
      'Advance Deposit Management: Record deposits (never recognized as revenue until delivered), apply FIFO across purchases, transfer between orders, or issue authorized deposit refunds.',
      'Store Credit Wallet: Issue credits from returns, promos, or adjustments; view issued/redeemed/expired/available balances; apply or reverse credits with expiry checks.',
      'Multi-Invoice Debt Collection: Settle open debt invoices using split payment rows via Oldest-First (FIFO) or manual invoice allocation without duplicating sales revenue.',
      'Statements & Reminders: View full Debit/Credit/Running Balance/Advance/Store Credit history, send payment reminders, and export PDF/Excel/CSV statements.',
    ],
  },
  {
    title: '19. Finance & Teams: Payment Intelligence Hub & 11 Reports',
    intro:
      'Real-time payment analytics, configurable payment methods, transaction ledger, and authorized payment reversals.',
    bullets: [
      '12 Live Payment KPIs: Cash Received, Bank Transfers, POS/Card, Store Credit Issued/Redeemed, Advances Collected/Used, Credit Sales Issued, Debt Recovered, Overdue Debt, Refunds, and Unreconciled Total.',
      '11 Financial Reports: Export PDF/Excel reports by Method, Daily Summary, Cashier, Branch, Customer Debt, Credit Limits, Advance Payments, Store Credit, Refunds, Collections, and Allocations.',
      'Custom Methods & Reversals: Admins/Finance can add or toggle configurable payment methods and reverse erroneous payment transactions with full audit logging.',
    ],
  },
  {
    title: '20. Finance & Teams: Reconciliation & Bank/Terminal Verification',
    intro:
      'Verify non-cash transfer/card references manually and audit cashier shift variances without paid bank feeds.',
    bullets: [
      'Manual Reference Verification: Review Bank Transfer and POS/Card reference numbers and mark them Verified or Disputed.',
      'Automated Discrepancy Audit: Run period reconciliations to automatically flag Missing References, Duplicate References, Unverified Transfers, and Cashier Shift Cash Variances.',
      'Discrepancy Resolution: Resolve audited discrepancies with manager resolution notes and timestamps.',
    ],
  },
  {
    title: '21. Finance & Teams: Accounting & Double-Entry General Ledger',
    intro:
      'Automated, balanced double-entry bookkeeping running silently behind every POS checkout, advance deposit, store credit, debt collection, refund, and expense.',
    bullets: [
      'Standard Chart of Accounts: Cash (1000), Bank/POS Clearing (1010), Accounts Receivable (1100), Inventory (1200), Accounts Payable (2000), Customer Advances (2200), Store Credit Liability (2210), Sales Revenue (4000), Sales Returns (4100), and COGS (5000).',
      'Immutable Journal Ledger: Every journal entry balances Debits = Credits; corrections use explicit Reversal entries instead of silent deletion.',
      'Trial Balance & Financial Statements: Inspect live account balances, verify Trial Balance equality, and review Profit & Loss performance.',
    ],
  },
  {
    title: '22. Finance & Teams: Employees, Roles, Invitations & HR Payroll',
    intro:
      'Onboard staff securely with scoped roles, track branch assignments, and calculate sales commissions and payroll.',
    bullets: [
      'Team Invitations: Generate unique Invitation IDs bound to an employee email, role, and assigned branches.',
      'Commissions & Payroll: Track employee base salaries, commission rates tied to sales performance, and payroll disbursements.',
    ],
  },
  {
    title: '23. Finance & Teams: Branches & Multi-Store Operations',
    intro:
      'Operate single or multi-location retail/wholesale networks from one tenant workspace.',
    bullets: [
      'Store Setup: Create branches with independent addresses, phones, registers, and branch-level stock tracking.',
      'Consolidated vs. Branch Scope: Admins monitor all branches together or individually, while branch-scoped staff see only assigned branches.',
    ],
  },
  {
    title: '24. Intelligence & System: Reports & Exports',
    intro:
      'Generate structured operational and financial reports across sales, inventory valuation, customer aging, and expenses.',
    bullets: [
      'Date & Branch Filtering: Slice reports by branch and custom date ranges.',
      'Multi-Format Output: Export clean tables directly to PDF (.pdf), Excel (.xlsx), or CSV (.csv) for external accountants or management review.',
    ],
  },
  {
    title: '25. Intelligence & System: Smart Analytics',
    intro:
      'Interactive visual analytics highlighting sales momentum, product margins, payment mix, and customer trends.',
    bullets: [
      'Visual Charts: Powered by Recharts to compare daily/monthly sales velocity, top-performing SKUs, category share, and cash vs. credit ratios.',
      'Actionable Insights: Spot slow-moving inventory, peak checkout hours, and high-value VIP customer cohorts.',
    ],
  },
  {
    title: '26. Intelligence & System: Automations, Backup, Audit & Super Admin',
    intro:
      'Operational safeguards covering automated alerts, portable JSON backups, immutable audit trails, and platform diagnostics.',
    bullets: [
      'Automations: Configure rule-based triggers for low stock, overdue debt follow-up, and WhatsApp/Email outreach.',
      'Backup & Restore: Download complete portable JSON snapshots of your entire tenant database and validate/restore backups offline anytime.',
      'Audit & Sync Diagnostics: Inspect chronological Audit Logs, monitor IndexedDB Sync Queue (pending/failed items), trigger manual sync, and view Firebase quota status.',
      'Platform Super Admin: Available exclusively to the authorized Platform Super Admin for tenant health & support tickets (only inspects tenant records if Support Access is enabled).',
    ],
  },
  {
    title: '27. Intelligence & System: Business Settings, RBAC Matrix & Privacy',
    intro:
      'Configure workspace identity, payment/offline policies, role permissions, and GDPR/NDPA data compliance.',
    bullets: [
      'Business & Branding: Edit display name, base currency, country, date format, language, invoice prefix, TIN/VAT ID, logo URL, and accent color.',
      'Payment & Offline Policies: Set default Overpayment Policy, Store Credit Expiry Days, Allow Offline Cash Sales, Require Online Wallet Verification, Allow Negative Stock, and Support Diagnostic Access.',
      'Sales Rep vs. Admin Permissions: Business Owners / Company Admins hold all 28 permissions and full access to all 26+ modules. Sales Reps hold 11 scoped permissions (POS, credit sales within limit, store credit/advance redemption, CRM/leads/pipeline, catalog & inventory view) and are strictly blocked from cost margins, retail price overrides, discounts, product edits, bulk exports, credit limit edits, refunds, debt collection, payment reversals, reconciliation, Accounting, Finance, HR, Branches, Suppliers, Purchases, Automations, Audit, Backups, and Settings.',
      'Privacy & Compliance: Export all business & personal data (JSON), review privacy terms, or log a GDPR/NDPA workspace deletion request.',
    ],
  },
  {
    title: '28. Help Center, Knowledge Base, PWA & GitHub Pages Deployment',
    intro:
      'Self-service troubleshooting, support ticket escalation, offline PWA installation, and cloud/static hosting guidance.',
    bullets: [
      'Help Center & Support Tickets: Browse FAQ topics, download this Comprehensive Guide PDF anytime, and submit support tickets tracked per workspace.',
      'Progressive Web App (PWA): Install SALESFLOW 360 on desktop or mobile browsers for standalone offline-ready app launch.',
      'Firebase Spark Quota & Hosting: If daily Firestore quota is reached, IndexedDB keeps full operations running locally; for GitHub Pages hosting, ensure your GitHub Pages domain is listed under Firebase Console -> Authentication -> Authorized domains.',
    ],
  },
];

export function buildComprehensiveAppGuidePdf(tenantName = 'SALESFLOW 360'): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let y = 18;

  const drawCoverHeader = () => {
    doc.setFillColor(16, 33, 61);
    doc.rect(0, 0, pageWidth, 38, 'F');
    doc.setFillColor(36, 107, 253);
    doc.rect(0, 38, pageWidth, 2.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('SALESFLOW 360 — Comprehensive User & Operations Guide', marginX, 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(
      `Workspace: ${tenantName}   |   Multi-Tenant POS, CRM, Split Payments, Customer Accounts & ERP`,
      marginX,
      24
    );
    doc.setFontSize(8.5);
    doc.setTextColor(203, 213, 225);
    doc.text(`Generated: ${new Date().toISOString().slice(0, 10)}   |   Offline-First & Zero-Cost Stack Edition`, marginX, 31);
    y = 49;
  };

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      doc.addPage();
      y = 18;
    }
  };

  drawCoverHeader();

  for (const section of APP_GUIDE_SECTIONS) {
    ensureSpace(24);
    // Section banner bar
    doc.setFillColor(243, 246, 250);
    doc.rect(marginX, y - 4.5, contentWidth, 7.5, 'F');
    doc.setDrawColor(36, 107, 253);
    doc.setLineWidth(0.7);
    doc.line(marginX, y - 4.5, marginX, y + 3);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(16, 33, 61);
    doc.text(section.title, marginX + 3, y + 0.5);
    y += 7;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    const introLines = doc.splitTextToSize(section.intro, contentWidth) as string[];
    for (const line of introLines) {
      ensureSpace(5);
      doc.text(line, marginX, y);
      y += 4.3;
    }
    y += 1.5;

    for (const bullet of section.bullets) {
      const wrapped = doc.splitTextToSize(bullet, contentWidth - 6) as string[];
      ensureSpace(wrapped.length * 4.2 + 2);
      doc.setFillColor(21, 184, 138);
      doc.circle(marginX + 2, y - 1.1, 0.9, 'F');
      doc.setFontSize(8.7);
      doc.setTextColor(30, 41, 59);
      wrapped.forEach((line, idx) => {
        doc.text(line, marginX + 5.5, y);
        y += idx === wrapped.length - 1 ? 4.6 : 4.1;
      });
    }
    y += 4;
  }

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(marginX, pageHeight - 11, pageWidth - marginX, pageHeight - 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('SALESFLOW 360 — Complete Platform Reference Manual', marginX, pageHeight - 6.5);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - marginX, pageHeight - 6.5, { align: 'right' });
  }

  return doc;
}

export function exportComprehensiveAppGuidePdf(tenantName?: string): void {
  const doc = buildComprehensiveAppGuidePdf(tenantName);
  doc.save('SALESFLOW-360-User-Guide.pdf');
}
