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
