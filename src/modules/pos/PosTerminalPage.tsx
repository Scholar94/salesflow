import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CreditCard,
  Eye,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  ScanBarcode,
  Search,
  ShieldAlert,
  ShoppingCart,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { CustomerStatementView } from '../../components/CustomerStatementView';
import { DetailedReceiptModal } from '../../components/DetailedReceiptModal';
import { SUPPORTED_CURRENCIES } from '../../constants/erp';
import { saveTenantEntity } from '../../services/erpService';
import {
  processAdvancedPosCheckout,
  SplitPaymentRowInput,
} from '../../services/paymentService';
import { useAppStore } from '../../store/useAppStore';
import {
  CashShift,
  CreditTerm,
  OverpaymentPolicy,
  PaymentConfirmationStatus,
  PaymentMethodType,
  PaymentTypeOption,
  Product,
  Sale,
  SaleItem,
} from '../../types/erp';
import {
  calculateLineTotals,
  calculateSaleSummary,
  formatCurrency,
  formatDate,
  generateId,
  getExchangeRate,
  hasRolePermission,
  roundMoney,
} from '../../utils/calculations';

interface CartRow {
  product: Product;
  quantity: number;
  unitPrice: number;
  discount: number;
}

function defaultConfirmationFor(method: PaymentMethodType): PaymentConfirmationStatus {
  if (method === 'cash') return 'cash_collected';
  if (method === 'store_credit' || method === 'advance_payment') return 'wallet_applied';
  if (method === 'customer_credit') return 'credit_authorized';
  return 'recorded_unverified';
}

export const PosTerminalPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    activeBranchId,
    branches,
    products,
    customers,
    customerAccounts,
    customerAccountTransactions,
    customerCreditLimits,
    storeCreditAccounts,
    customerAdvancePayments,
    customerDebtRecords,
    paymentMethods,
    cashShifts,
    sales,
    isOnline,
    refreshWorkspaceData,
    firebaseUser,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const defaultBranchId =
    activeBranchId !== 'all' ? activeBranchId : branches[0]?.id || 'default_branch';
  const role = activeMembership?.role;
  const permissions = activeMembership?.permissions;

  const canDiscount = hasRolePermission(role, 'discount', permissions);
  const canEditPrice =
    hasRolePermission(role, 'discount', permissions) ||
    hasRolePermission(role, 'approve', permissions) ||
    hasRolePermission(role, 'system_settings', permissions);
  const canCreateCredit =
    hasRolePermission(role, 'create_credit_sales', permissions) ||
    hasRolePermission(role, 'approve_credit_sales', permissions);
  const canOverrideCredit =
    hasRolePermission(role, 'override_credit_limits', permissions) ||
    hasRolePermission(role, 'approve_credit_sales', permissions);
  const canRedeemStoreCredit = hasRolePermission(role, 'redeem_store_credit', permissions);
  const canViewBalances = hasRolePermission(role, 'view_customer_balances', permissions);

  const [selectedBranchId, setSelectedBranchId] = useState(defaultBranchId);
  const [txCurrency, setTxCurrency] = useState(currency);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [cart, setCart] = useState<CartRow[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [highlightedCustomerIdx, setHighlightedCustomerIdx] = useState(0);
  const customerSearchRef = useRef<HTMLDivElement | null>(null);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [docType, setDocType] = useState<Sale['documentType']>('receipt');
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [customerDisplayOpen, setCustomerDisplayOpen] = useState(false);
  const [statementDrawerOpen, setStatementDrawerOpen] = useState(false);

  // Advanced Multi-Method Checkout Window State
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentType, setPaymentType] = useState<PaymentTypeOption>('full');
  const [creditTerms, setCreditTerms] = useState<CreditTerm>('30d');
  const [customTermDays, setCustomTermDays] = useState<number>(15);
  const [overpaymentPolicy, setOverpaymentPolicy] = useState<OverpaymentPolicy>(
    activeTenant?.overpaymentPolicy || 'cash_change'
  );
  const [splitRows, setSplitRows] = useState<SplitPaymentRowInput[]>([]);
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [creditOverrideReason, setCreditOverrideReason] = useState('');
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const [checkoutError, setCheckoutError] = useState('');

  const exchangeRate = useMemo(() => getExchangeRate(currency, txCurrency), [currency, txCurrency]);

  // Barcode camera scanner
  const [cameraOpen, setCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Shift modal
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [openingFloat, setOpeningFloat] = useState(20000);
  const [actualClosing, setActualClosing] = useState(0);

  const openShift = useMemo(
    () => cashShifts.find((s) => s.status === 'open' && s.branchId === selectedBranchId),
    [cashShifts, selectedBranchId]
  );

  const heldSales = useMemo(
    () => sales.filter((s) => s.status === 'draft' && s.documentType === 'receipt'),
    [sales]
  );

  const categories = useMemo(() => {
    const cats = new Set(products.map((p) => p.category));
    return ['All', ...Array.from(cats)];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (p.status !== 'active') return false;
      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [products, categoryFilter, search]);

  const saleItems: SaleItem[] = useMemo(() => {
    return cart.map((row) => {
      const calc = calculateLineTotals({
        quantity: row.quantity,
        unitPrice: row.unitPrice,
        discount: row.discount,
        taxRate: 0,
        taxInclusive: false,
      });
      return {
        productId: row.product.id,
        productName: row.product.name,
        sku: row.product.sku,
        quantity: row.quantity,
        unitPrice: row.unitPrice,
        costPrice: row.product.costPrice,
        discount: row.discount,
        taxRate: 0,
        taxAmount: 0,
        lineTotal: calc.lineTotal,
      };
    });
  }, [cart]);

  const summary = useMemo(
    () => calculateSaleSummary(saleItems, orderDiscount + redeemPoints),
    [saleItems, orderDiscount, redeemPoints]
  );

  const activeCustomers = useMemo(
    () =>
      customers
        .filter((c) => c.status === 'active')
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [customers]
  );

  const filteredCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return activeCustomers.slice(0, 50);
    return activeCustomers
      .filter(
        (c) =>
          c.fullName.toLowerCase().includes(q) ||
          (c.companyName || '').toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          (c.altPhone || '').toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q)
      )
      .slice(0, 50);
  }, [activeCustomers, customerQuery]);

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);

  const handleSelectCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    setRedeemPoints(0);
    setCustomerQuery('');
    setCustomerDropdownOpen(false);
    setHighlightedCustomerIdx(0);
  };

  const selectedCustomerFinancials = useMemo(() => {
    if (!selectedCustomer) return null;
    const acct = customerAccounts.find((a) => a.customerId === selectedCustomer.id);
    const ctrl = customerCreditLimits.find((c) => c.customerId === selectedCustomer.id);
    const scAcct = storeCreditAccounts.find((s) => s.customerId === selectedCustomer.id);
    const activeAdvances = customerAdvancePayments.filter(
      (a) =>
        a.customerId === selectedCustomer.id &&
        a.remainingAmount > 0 &&
        (a.status === 'active' || a.status === 'partially_used')
    );
    const advBal =
      acct?.advanceBalance ??
      roundMoney(activeAdvances.reduce((s, a) => s + a.remainingAmount, 0)) ??
      selectedCustomer.advanceBalance ??
      0;
    const scBal =
      scAcct?.availableBalance ??
      acct?.storeCreditBalance ??
      selectedCustomer.storeCreditBalance ??
      0;
    const debt = acct?.outstandingDebt ?? selectedCustomer.outstandingBalance ?? 0;
    const limit = ctrl?.creditLimit ?? acct?.creditLimit ?? selectedCustomer.creditLimit ?? 0;
    const overdue = roundMoney(
      customerDebtRecords
        .filter(
          (d) =>
            d.customerId === selectedCustomer.id &&
            d.remainingDebt > 0 &&
            (d.status === 'overdue' || new Date(d.dueDate).getTime() < Date.now())
        )
        .reduce((s, d) => s + d.remainingDebt, 0)
    );
    const availableCredit = roundMoney(Math.max(0, limit - debt));
    return {
      account: acct,
      creditControl: ctrl,
      storeCredit: scAcct,
      outstandingDebt: debt,
      overdueAmount: overdue || acct?.overdueAmount || 0,
      creditLimit: limit,
      availableCredit,
      advanceBalance: advBal,
      storeCreditBalance: scBal,
      creditEnabled: ctrl?.creditEnabled ?? selectedCustomer.creditEnabled ?? true,
      creditStatus: acct?.creditStatus ?? selectedCustomer.creditStatus ?? 'active',
      defaultTerms: ctrl?.paymentTerms ?? selectedCustomer.paymentTerms ?? '30d',
    };
  }, [
    selectedCustomer,
    customerAccounts,
    customerCreditLimits,
    storeCreditAccounts,
    customerAdvancePayments,
    customerDebtRecords,
  ]);

  // Live split payment breakdown calculations
  const checkoutCalc = useMemo(() => {
    const storeCreditUsed = roundMoney(
      splitRows.filter((r) => r.method === 'store_credit').reduce((s, r) => s + roundMoney(r.amount), 0)
    );
    const advanceUsed = roundMoney(
      splitRows.filter((r) => r.method === 'advance_payment').reduce((s, r) => s + roundMoney(r.amount), 0)
    );
    const explicitCreditRow = roundMoney(
      splitRows.filter((r) => r.method === 'customer_credit').reduce((s, r) => s + roundMoney(r.amount), 0)
    );
    const directReceived = roundMoney(
      splitRows
        .filter((r) => !['customer_credit', 'store_credit', 'advance_payment'].includes(r.method))
        .reduce((s, r) => s + roundMoney(r.amount), 0)
    );
    const totalAllocated = roundMoney(directReceived + storeCreditUsed + advanceUsed);
    const shortfall = roundMoney(Math.max(0, summary.total - totalAllocated));
    const creditCharged =
      paymentType === 'credit_sale' ||
      paymentType === 'pay_later' ||
      paymentType === 'partial' ||
      explicitCreditRow > 0
        ? shortfall > 0
          ? shortfall
          : explicitCreditRow
        : 0;
    const overpayment = roundMoney(Math.max(0, totalAllocated - summary.total));
    const remainingUnassigned =
      creditCharged > 0 ? 0 : shortfall;

    const availCredit = selectedCustomerFinancials?.availableCredit ?? 0;
    const prevDebt = selectedCustomerFinancials?.outstandingDebt ?? 0;
    const limit = selectedCustomerFinancials?.creditLimit ?? 0;
    const overdue = selectedCustomerFinancials?.overdueAmount ?? 0;
    const projectedDebt = roundMoney(prevDebt + creditCharged);
    const isOverLimit = limit > 0 && projectedDebt > limit;
    const needsOverride = creditCharged > 0 && (isOverLimit || overdue > 0);

    const statusLabel =
      overpayment > 0
        ? 'Overpaid'
        : totalAllocated >= summary.total && summary.total > 0
          ? 'Paid'
          : totalAllocated > 0 && creditCharged > 0
            ? 'Partial (Debt Created)'
            : creditCharged > 0
              ? 'Credit Sale (Unpaid)'
              : 'Unallocated';

    return {
      storeCreditUsed,
      advanceUsed,
      directReceived,
      totalAllocated,
      creditCharged,
      overpayment,
      remainingUnassigned,
      projectedDebt,
      availCredit,
      isOverLimit,
      overdue,
      needsOverride,
      statusLabel,
    };
  }, [splitRows, summary.total, paymentType, selectedCustomerFinancials]);

  const openCheckoutWindow = () => {
    if (cart.length === 0) {
      setError('Add at least one product to the cart before checkout.');
      return;
    }
    setError('');
    setCheckoutError('');
    setOverrideCreditLimit(false);
    setCreditOverrideReason('');
    setCheckoutNotes('');
    setOverpaymentPolicy(activeTenant?.overpaymentPolicy || 'cash_change');
    setCreditTerms(selectedCustomerFinancials?.defaultTerms || '30d');
    setPaymentType('full');
    setSplitRows([
      {
        id: generateId('row'),
        method: 'cash',
        amount: summary.total,
        reference: '',
        description: 'Cash payment at POS',
        paymentDate: new Date().toISOString().slice(0, 10),
        confirmationStatus: 'cash_collected',
      },
    ]);
    setCheckoutOpen(true);
  };

  const handlePaymentTypeChange = (nextType: PaymentTypeOption) => {
    setPaymentType(nextType);
    const today = new Date().toISOString().slice(0, 10);
    if (nextType === 'full') {
      setSplitRows([
        {
          id: generateId('row'),
          method: 'cash',
          amount: summary.total,
          reference: '',
          description: 'Full cash payment',
          paymentDate: today,
          confirmationStatus: 'cash_collected',
        },
      ]);
    } else if (nextType === 'credit_sale' || nextType === 'pay_later') {
      setSplitRows([
        {
          id: generateId('row'),
          method: 'customer_credit',
          amount: summary.total,
          reference: '',
          description: 'Customer credit sale / Pay later',
          paymentDate: today,
          confirmationStatus: 'credit_authorized',
        },
      ]);
    } else if (nextType === 'partial') {
      const half = roundMoney(summary.total * 0.5);
      setSplitRows([
        {
          id: generateId('row'),
          method: 'cash',
          amount: half,
          reference: '',
          description: 'Initial partial deposit',
          paymentDate: today,
          confirmationStatus: 'cash_collected',
        },
        {
          id: generateId('row'),
          method: 'customer_credit',
          amount: roundMoney(summary.total - half),
          reference: '',
          description: 'Remaining balance on customer account',
          paymentDate: today,
          confirmationStatus: 'credit_authorized',
        },
      ]);
    } else if (nextType === 'split') {
      const cashHalf = roundMoney(summary.total * 0.5);
      setSplitRows([
        {
          id: generateId('row'),
          method: 'cash',
          amount: cashHalf,
          reference: '',
          description: 'Cash portion',
          paymentDate: today,
          confirmationStatus: 'cash_collected',
        },
        {
          id: generateId('row'),
          method: 'bank_transfer',
          amount: roundMoney(summary.total - cashHalf),
          reference: '',
          description: 'Bank transfer portion (unverified)',
          paymentDate: today,
          confirmationStatus: 'recorded_unverified',
        },
      ]);
    }
  };

  const addPaymentRow = (presetMethod: PaymentMethodType = 'bank_transfer', customName?: string) => {
    const today = new Date().toISOString().slice(0, 10);
    const remaining = roundMoney(Math.max(0, summary.total - checkoutCalc.totalAllocated));
    setSplitRows((prev) => [
      ...prev,
      {
        id: generateId('row'),
        method: presetMethod,
        customMethodName: customName,
        amount:
          presetMethod === 'store_credit'
            ? Math.min(remaining || summary.total, selectedCustomerFinancials?.storeCreditBalance ?? 0)
            : presetMethod === 'advance_payment'
              ? Math.min(remaining || summary.total, selectedCustomerFinancials?.advanceBalance ?? 0)
              : remaining,
        reference: '',
        description: customName || `${presetMethod.replace(/_/g, ' ')} allocation`,
        paymentDate: today,
        confirmationStatus: defaultConfirmationFor(presetMethod),
      },
    ]);
  };

  const addToCart = (product: Product) => {
    setError('');
    setCart((prev) => {
      const idx = prev.findIndex((r) => r.product.id === product.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [...prev, { product, quantity: 1, unitPrice: product.retailPrice, discount: 0 }];
    });
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && search.trim()) {
      const exact = products.find(
        (p) => p.barcode === search.trim() || p.sku.toLowerCase() === search.trim().toLowerCase()
      );
      if (exact) {
        addToCart(exact);
        setSearch('');
      }
    }
  };

  useEffect(() => {
    if (!customerDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (customerSearchRef.current && !customerSearchRef.current.contains(e.target as Node)) {
        setCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [customerDropdownOpen]);

  useEffect(() => {
    if (!cameraOpen) return;
    let stream: MediaStream | null = null;
    let active = true;

    async function startCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const Detector = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats: string[] }) => {
              detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
            };
          }
        ).BarcodeDetector;
        if (Detector) {
          const detector = new Detector({ formats: ['ean_13', 'code_128', 'qr_code', 'upc_a'] });
          const tick = async () => {
            if (!active || !videoRef.current) return;
            try {
              const codes = await detector.detect(videoRef.current);
              if (codes.length > 0) {
                const code = codes[0].rawValue;
                const match = products.find((p) => p.barcode === code || p.sku === code);
                if (match) {
                  addToCart(match);
                  setCameraOpen(false);
                  return;
                }
              }
            } catch {
              // ignore frame errors
            }
            if (active) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }
      } catch {
        setError('Camera unavailable on this device. Use keyboard/USB barcode input instead.');
        setCameraOpen(false);
      }
    }
    startCamera();

    return () => {
      active = false;
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [cameraOpen, products]);

  const handleOpenShift = async () => {
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'pos_user';
    const shift: CashShift = {
      id: generateId('shift'),
      tenantId: activeTenant.id,
      branchId: selectedBranchId,
      registerId: 'POS-01',
      cashierId: uid,
      cashierName: activeMembership?.displayName || 'Cashier',
      openingBalance: openingFloat,
      cashSalesTotal: 0,
      otherSalesTotal: 0,
      cashExpensesTotal: 0,
      expectedClosingBalance: openingFloat,
      status: 'open',
      openedAt: now,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    };
    await saveTenantEntity('cashShifts', shift, 'set');
    await refreshWorkspaceData();
    setShiftModalOpen(false);
  };

  const handleCloseShift = async () => {
    if (!openShift) return;
    const now = new Date().toISOString();
    const closed: CashShift = {
      ...openShift,
      actualClosingBalance: actualClosing,
      variance: roundMoney(actualClosing - openShift.expectedClosingBalance),
      status: 'closed',
      closedAt: now,
      updatedAt: now,
    };
    await saveTenantEntity('cashShifts', closed, 'set');
    await refreshWorkspaceData();
    setShiftModalOpen(false);
  };

  const handleHoldQuotation = async () => {
    if (!activeTenant || cart.length === 0) return;
    setProcessing(true);
    setError('');
    try {
      const uid = firebaseUser?.uid || activeMembership?.userId || 'pos_user';
      const cashierName = activeMembership?.displayName || 'Cashier';
      const res = await processAdvancedPosCheckout({
        tenant: activeTenant,
        branchId: selectedBranchId,
        registerId: 'POS-01',
        shiftId: openShift?.id,
        cashierId: uid,
        cashierName,
        cashierRole: role,
        cashierPermissions: permissions,
        customerId: selectedCustomerId || undefined,
        items: saleItems,
        orderDiscount: orderDiscount + redeemPoints,
        paymentType: 'pay_later',
        paymentRows: [],
        documentType: docType === 'proforma' ? 'proforma' : 'quotation',
        currency: txCurrency,
        exchangeRate,
        redeemPoints,
        isOnline,
      });
      await refreshWorkspaceData();
      setCart([]);
      setOrderDiscount(0);
      setRedeemPoints(0);
      setCompletedSale(res.sale);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to hold order.');
    } finally {
      setProcessing(false);
    }
  };

  const handleSubmitCheckout = async () => {
    if (!activeTenant) return;
    setCheckoutError('');
    setProcessing(true);
    try {
      const uid = firebaseUser?.uid || activeMembership?.userId || 'pos_user';
      const cashierName = activeMembership?.displayName || 'Cashier';

      const res = await processAdvancedPosCheckout({
        tenant: activeTenant,
        branchId: selectedBranchId,
        registerId: 'POS-01',
        shiftId: openShift?.id,
        cashierId: uid,
        cashierName,
        cashierRole: role,
        cashierPermissions: permissions,
        customerId: selectedCustomerId || undefined,
        items: saleItems,
        orderDiscount: orderDiscount + redeemPoints,
        paymentType,
        paymentRows: splitRows,
        creditTerms,
        customTermDays,
        overpaymentPolicy,
        overrideCreditLimit,
        creditOverrideReason,
        approverId: overrideCreditLimit ? uid : undefined,
        approverName: overrideCreditLimit ? cashierName : undefined,
        approverRole: overrideCreditLimit ? role : undefined,
        approverPermissions: overrideCreditLimit ? permissions : undefined,
        documentType: docType === 'quotation' || docType === 'proforma' ? 'receipt' : docType,
        currency: txCurrency,
        exchangeRate,
        redeemPoints,
        notes: checkoutNotes,
        isOnline,
      });

      await refreshWorkspaceData();
      setCart([]);
      setOrderDiscount(0);
      setRedeemPoints(0);
      setCheckoutOpen(false);
      setCompletedSale(res.sale);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Checkout validation failed.');
    } finally {
      setProcessing(false);
    }
  };

  const resumeHeldSale = (held: Sale) => {
    const rows: CartRow[] = [];
    for (const item of held.items) {
      const p = products.find((x) => x.id === item.productId);
      if (p) {
        rows.push({ product: p, quantity: item.quantity, unitPrice: item.unitPrice, discount: item.discount });
      }
    }
    setCart(rows);
    if (held.customerId) setSelectedCustomerId(held.customerId);
  };

  const activeCustomMethods = useMemo(
    () => paymentMethods.filter((m) => m.isActive),
    [paymentMethods]
  );

  return (
    <div className="space-y-4">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">Point of Sale Terminal</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {openShift
              ? `Shift Open · Float ${formatCurrency(openShift.openingBalance, currency)} · Expected Drawer ${formatCurrency(openShift.expectedClosingBalance, currency)}`
              : 'No active cash shift open'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => setShiftModalOpen(true)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {openShift ? 'Reconcile / Close Shift' : 'Open Shift'}
          </button>

          <button
            onClick={() => setCustomerDisplayOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Tv className="w-3.5 h-3.5" />
            Customer Display
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Main Split Terminal */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Catalog Panel */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Scan barcode, enter SKU, or search product name (Press Enter)..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs text-[#10213D] dark:text-white"
                />
              </div>
              <button
                onClick={() => setCameraOpen(true)}
                title="Camera Barcode Scanner"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Camera className="w-4 h-4 text-[#246BFD]" />
                <span className="hidden sm:inline">Scan</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    categoryFilter === cat
                      ? 'bg-[#10213D] dark:bg-[#246BFD] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Product Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {filteredProducts.map((p) => {
              const out = p.currentStock <= 0 && !activeTenant?.allowNegativeStock;
              return (
                <button
                  key={p.id}
                  disabled={out}
                  onClick={() => addToCart(p)}
                  className={`text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 transition-colors flex flex-col justify-between ${
                    out ? 'opacity-50 cursor-not-allowed' : 'hover:border-[#246BFD]'
                  }`}
                >
                  <div>
                    <div className="text-[11px] text-slate-400 font-mono">{p.sku}</div>
                    <div className="mt-1 text-xs font-semibold text-[#10213D] dark:text-white line-clamp-2">
                      {p.name}
                    </div>
                  </div>
                  <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-sm font-bold font-mono tabular-nums text-[#246BFD]">
                      {formatCurrency(p.retailPrice, currency)}
                    </span>
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        p.currentStock <= p.reorderLevel ? 'text-[#DC3545]' : 'text-[#15B88A]'
                      }`}
                    >
                      {p.currentStock} {p.unit}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {heldSales.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs font-semibold mb-2">Held / Draft Orders ({heldSales.length})</div>
              <div className="flex flex-wrap gap-2">
                {heldSales.slice(0, 5).map((h) => (
                  <button
                    key={h.id}
                    onClick={() => resumeHeldSale(h)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <PlayCircle className="w-3.5 h-3.5 text-[#246BFD]" />
                    {h.invoiceNumber} · {formatCurrency(h.total, h.currency)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Cart & Customer Financial Summary Panel */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-[#246BFD]" />
              <span className="text-sm font-bold">Current Order ({cart.length} items)</span>
            </div>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value as Sale['documentType'])}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs font-medium"
            >
              <option value="receipt">POS Receipt</option>
              <option value="invoice">Sales Invoice</option>
              <option value="proforma">Proforma Invoice</option>
              <option value="quotation">Quotation</option>
            </select>
          </div>

          {/* Searchable Customer Selector + Financial Summary Card (§8) */}
          <div className="space-y-2.5" ref={customerSearchRef}>
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-medium text-slate-500">
                Customer ({activeCustomers.length} active)
              </label>
              {selectedCustomer ? (
                <button
                  type="button"
                  onClick={() => handleSelectCustomer('')}
                  className="text-[11px] text-slate-500 hover:text-[#DC3545] underline"
                >
                  Switch to Walk-in
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">Walk-in Customer</span>
              )}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={customerQuery}
                onFocus={() => {
                  setCustomerDropdownOpen(true);
                  setHighlightedCustomerIdx(0);
                }}
                onChange={(e) => {
                  setCustomerQuery(e.target.value);
                  setCustomerDropdownOpen(true);
                  setHighlightedCustomerIdx(0);
                }}
                onKeyDown={(e) => {
                  if (!customerDropdownOpen && (e.key === 'ArrowDown' || e.key === 'Enter')) {
                    setCustomerDropdownOpen(true);
                    return;
                  }
                  if (e.key === 'Escape') {
                    setCustomerDropdownOpen(false);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setHighlightedCustomerIdx((idx) =>
                      Math.min(Math.max(0, filteredCustomers.length - 1), idx + 1)
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setHighlightedCustomerIdx((idx) => Math.max(0, idx - 1));
                  } else if (e.key === 'Enter' && customerDropdownOpen) {
                    e.preventDefault();
                    const pick = filteredCustomers[highlightedCustomerIdx] || filteredCustomers[0];
                    if (pick) handleSelectCustomer(pick.id);
                  }
                }}
                placeholder={
                  selectedCustomer
                    ? `Selected: ${selectedCustomer.fullName} — type to search another customer...`
                    : 'Search customer by name, phone, company, or email...'
                }
                aria-label="Search POS customer"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-8 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#246BFD]"
              />
              {(customerQuery || selectedCustomerId) && (
                <button
                  type="button"
                  onClick={() => {
                    if (customerQuery) {
                      setCustomerQuery('');
                      setHighlightedCustomerIdx(0);
                    } else {
                      handleSelectCustomer('');
                    }
                  }}
                  aria-label="Clear customer search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              {customerDropdownOpen && (
                <div className="absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {(!customerQuery.trim() || 'walk-in customer'.includes(customerQuery.trim().toLowerCase())) && (
                    <button
                      type="button"
                      onClick={() => handleSelectCustomer('')}
                      className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800 ${
                        !selectedCustomerId ? 'bg-blue-50/70 dark:bg-blue-950/30 font-semibold text-[#246BFD]' : ''
                      }`}
                    >
                      <span>Walk-in Customer (No Account)</span>
                      {!selectedCustomerId && <span className="text-[10px] uppercase">Selected</span>}
                    </button>
                  )}

                  {filteredCustomers.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-slate-500">
                      No active customers matching "{customerQuery}".
                    </div>
                  ) : (
                    filteredCustomers.map((c, idx) => {
                      const isSelected = c.id === selectedCustomerId;
                      const isHighlighted = idx === highlightedCustomerIdx;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectCustomer(c.id)}
                          onMouseEnter={() => setHighlightedCustomerIdx(idx)}
                          className={`w-full text-left px-3 py-2 text-xs transition-colors ${
                            isHighlighted
                              ? 'bg-blue-50 dark:bg-blue-950/40'
                              : isSelected
                                ? 'bg-emerald-50/60 dark:bg-emerald-950/20'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#10213D] dark:text-white truncate">
                              {c.fullName}
                              {c.companyName ? ` (${c.companyName})` : ''}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 shrink-0">
                              {c.category}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span className="font-mono">{c.phone}</span>
                            <span className="font-mono tabular-nums">
                              Debt {formatCurrency(c.outstandingBalance, currency)}
                              {(c.storeCreditBalance ?? 0) > 0
                                ? ` · SC ${formatCurrency(c.storeCreditBalance ?? 0, currency)}`
                                : ''}
                              {(c.advanceBalance ?? 0) > 0
                                ? ` · Adv ${formatCurrency(c.advanceBalance ?? 0, currency)}`
                                : ''}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}

                  {activeCustomers.length > 50 && filteredCustomers.length === 50 && (
                    <div className="px-3 py-1.5 text-[10px] text-slate-400 bg-slate-50 dark:bg-slate-950 text-center">
                      Showing first 50 matches out of {activeCustomers.length} customers — keep typing to narrow results
                    </div>
                  )}
                </div>
              )}
            </div>

            {selectedCustomer && selectedCustomerFinancials && canViewBalances && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#10213D] dark:text-white">
                      {selectedCustomer.fullName}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {selectedCustomer.phone} · Status:{' '}
                      <span className="capitalize font-semibold">
                        {selectedCustomerFinancials.creditStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStatementDrawerOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-[#246BFD] hover:bg-blue-50 dark:hover:bg-slate-800"
                  >
                    <Eye className="w-3.5 h-3.5" /> View Customer Account
                  </button>
                </div>

                {/* Color-coded Customer Wallet & Debt Strip */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-2.5 py-1.5">
                    <div className="text-[10px] font-semibold text-red-700 dark:text-red-300">
                      Outstanding Debt
                    </div>
                    <div className="font-mono font-bold text-[#DC3545]">
                      {formatCurrency(selectedCustomerFinancials.outstandingDebt, currency)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-2.5 py-1.5">
                    <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                      Avail. Credit / Limit
                    </div>
                    <div className="font-mono font-bold text-amber-700 dark:text-amber-300">
                      {formatCurrency(selectedCustomerFinancials.availableCredit, currency)} /{' '}
                      {formatCurrency(selectedCustomerFinancials.creditLimit, currency)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 px-2.5 py-1.5">
                    <div className="text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                      Advance Balance
                    </div>
                    <div className="font-mono font-bold text-[#246BFD]">
                      {formatCurrency(selectedCustomerFinancials.advanceBalance, currency)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 px-2.5 py-1.5">
                    <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Store Credit
                    </div>
                    <div className="font-mono font-bold text-[#15B88A]">
                      {formatCurrency(selectedCustomerFinancials.storeCreditBalance, currency)}
                    </div>
                  </div>
                </div>

                {(selectedCustomerFinancials.overdueAmount > 0 ||
                  selectedCustomerFinancials.creditStatus === 'near_credit_limit' ||
                  selectedCustomerFinancials.creditStatus === 'over_limit' ||
                  selectedCustomerFinancials.creditStatus === 'suspended') && (
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-100/70 dark:bg-amber-900/30 rounded-lg px-2 py-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {selectedCustomerFinancials.creditStatus === 'suspended'
                        ? 'Credit suspended for this customer.'
                        : selectedCustomerFinancials.overdueAmount > 0
                          ? `Overdue balance: ${formatCurrency(selectedCustomerFinancials.overdueAmount, currency)} — Manager override required for credit.`
                          : 'Customer is near or above credit limit.'}
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap justify-between text-[10px] text-slate-500 pt-0.5">
                  <span>Purchases: {formatCurrency(selectedCustomer.totalPurchases, currency)}</span>
                  <span>
                    Last Pay:{' '}
                    {selectedCustomer.lastPaymentDate ? formatDate(selectedCustomer.lastPaymentDate) : '—'}
                  </span>
                  {selectedCustomer.loyaltyPoints > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setRedeemPoints(Math.min(selectedCustomer.loyaltyPoints, Math.floor(summary.total)))
                      }
                      className="text-[#15B88A] underline font-semibold"
                    >
                      Redeem {selectedCustomer.loyaltyPoints} pts
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Cart Items */}
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {cart.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                Tap products on the left or scan a barcode to add items.
              </div>
            ) : (
              cart.map((row, idx) => (
                <div key={row.product.id} className="py-2.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate">{row.product.name}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {formatCurrency(row.unitPrice, currency)} × {row.quantity}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((r, i) => (i === idx ? { ...r, quantity: r.quantity - 1 } : r))
                              .filter((r) => r.quantity > 0)
                          )
                        }
                        className="p-1 rounded border border-slate-200 dark:border-slate-700"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center font-mono tabular-nums font-semibold">
                        {row.quantity}
                      </span>
                      <button
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, quantity: r.quantity + 1 } : r))
                          )
                        }
                        className="p-1 rounded border border-slate-200 dark:border-slate-700"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-slate-400 hover:text-[#DC3545]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {(canEditPrice || canDiscount) && (
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <label className="flex items-center gap-1 text-slate-500">
                        <span>Price:</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          disabled={!canEditPrice}
                          value={row.unitPrice}
                          onChange={(e) =>
                            setCart((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, unitPrice: Math.max(0, Number(e.target.value)) } : r
                              )
                            )
                          }
                          className="w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-1.5 py-0.5 font-mono text-right disabled:opacity-60"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-slate-500">
                        <span>Disc:</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          disabled={!canDiscount}
                          value={row.discount}
                          onChange={(e) =>
                            setCart((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, discount: Math.max(0, Number(e.target.value)) } : r
                              )
                            )
                          }
                          className="w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-1.5 py-0.5 font-mono text-right disabled:opacity-60"
                        />
                      </label>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Totals */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Subtotal</span>
              <span className="font-mono tabular-nums">{formatCurrency(summary.subtotal, currency)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Order Discount</span>
              <input
                type="number"
                min={0}
                disabled={!canDiscount}
                value={orderDiscount}
                onChange={(e) => setOrderDiscount(Math.max(0, Number(e.target.value)))}
                className="w-28 text-right rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 font-mono tabular-nums disabled:opacity-60"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Customer Currency</span>
              <select
                value={txCurrency}
                onChange={(e) => setTxCurrency(e.target.value)}
                className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs font-mono"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-between text-base font-bold pt-1 border-t border-slate-100 dark:border-slate-800">
              <span>Total Payable</span>
              <div className="text-right">
                <div className="font-mono tabular-nums text-[#246BFD]">
                  {formatCurrency(summary.total, currency)}
                </div>
                {txCurrency !== currency && (
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 font-normal">
                    ≈ {formatCurrency(roundMoney(summary.total * exchangeRate), txCurrency)} (Rate {exchangeRate})
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Primary Checkout & Hold Actions */}
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              disabled={processing || cart.length === 0}
              onClick={handleHoldQuotation}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <PauseCircle className="w-4 h-4" /> Hold / Quote
            </button>
            <button
              type="button"
              disabled={processing || cart.length === 0}
              onClick={openCheckoutWindow}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#15B88A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-600 transition-colors disabled:opacity-50"
            >
              <CreditCard className="w-4 h-4" />
              CHECKOUT ({formatCurrency(summary.total, currency)})
            </button>
          </div>
        </div>
      </div>

      {/* ADVANCED MULTI-METHOD CHECKOUT WINDOW (§2 & §3) */}
      {checkoutOpen && activeTenant && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 my-8">
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#10213D] dark:text-white">
                  POS Multi-Method Checkout & Split Payment
                </h2>
                <p className="text-xs text-slate-500">
                  Customer: <strong>{selectedCustomer?.fullName || 'Walk-in Customer'}</strong> ·
                  Document: <strong className="uppercase">{docType}</strong> · Bank transfers and POS
                  cards are manually recorded and flagged unverified until reconciled.
                </p>
              </div>
              <button onClick={() => setCheckoutOpen(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {checkoutError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {checkoutError}
              </div>
            )}

            {/* Top Financial Snapshot */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <span className="text-slate-400 block">Total Payable</span>
                <span className="text-base font-bold font-mono text-[#10213D] dark:text-white">
                  {formatCurrency(summary.total, currency)}
                </span>
                <span className="block text-[10px] text-slate-400">
                  Subtotal {formatCurrency(summary.subtotal, currency)}
                </span>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <span className="text-slate-400 block">Amount Received</span>
                <span className="text-base font-bold font-mono text-[#15B88A]">
                  {formatCurrency(checkoutCalc.totalAllocated, currency)}
                </span>
                <span className="block text-[10px] text-slate-400">
                  Status: {checkoutCalc.statusLabel}
                </span>
              </div>
              <div className="rounded-xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 p-3">
                <span className="text-red-600 dark:text-red-300 block">Remaining / Debt Created</span>
                <span className="text-base font-bold font-mono text-[#DC3545]">
                  {formatCurrency(checkoutCalc.creditCharged || checkoutCalc.remainingUnassigned, currency)}
                </span>
                <span className="block text-[10px] text-slate-500">
                  Prev Debt: {formatCurrency(selectedCustomerFinancials?.outstandingDebt ?? 0, currency)}
                </span>
              </div>
              <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900/50 p-3">
                <span className="text-blue-700 dark:text-blue-300 block">Customer Wallets</span>
                <span className="text-[11px] font-mono block">
                  Store Credit: {formatCurrency(selectedCustomerFinancials?.storeCreditBalance ?? 0, currency)}
                </span>
                <span className="text-[11px] font-mono block">
                  Advance: {formatCurrency(selectedCustomerFinancials?.advanceBalance ?? 0, currency)}
                </span>
              </div>
            </div>

            {/* Payment Type & Terms */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Payment Mode
                </label>
                <select
                  value={paymentType}
                  onChange={(e) => handlePaymentTypeChange(e.target.value as PaymentTypeOption)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="full">Full Payment</option>
                  <option value="split">Dynamic Split Payment</option>
                  <option value="partial" disabled={!canCreateCredit || !selectedCustomer}>
                    Partial Payment (Balance to Debt)
                  </option>
                  <option value="credit_sale" disabled={!canCreateCredit || !selectedCustomer}>
                    Credit Sale (Charge Account)
                  </option>
                  <option value="pay_later" disabled={!canCreateCredit || !selectedCustomer}>
                    Pay Later
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Credit Terms (when debt created)
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={creditTerms}
                    onChange={(e) => setCreditTerms(e.target.value as CreditTerm)}
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="immediate">Immediate</option>
                    <option value="7d">Net 7 Days</option>
                    <option value="14d">Net 14 Days</option>
                    <option value="30d">Net 30 Days</option>
                    <option value="45d">Net 45 Days</option>
                    <option value="60d">Net 60 Days</option>
                    <option value="custom">Custom Days</option>
                  </select>
                  {creditTerms === 'custom' && (
                    <input
                      type="number"
                      min={1}
                      value={customTermDays}
                      onChange={(e) => setCustomTermDays(Math.max(1, Number(e.target.value)))}
                      className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-2 font-mono text-center"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Overpayment Policy
                </label>
                <select
                  value={overpaymentPolicy}
                  onChange={(e) => setOverpaymentPolicy(e.target.value as OverpaymentPolicy)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="cash_change">Return Cash Change</option>
                  <option value="advance_deposit" disabled={!selectedCustomer}>
                    Keep as Advance Deposit (2200)
                  </option>
                  <option value="store_credit" disabled={!selectedCustomer}>
                    Convert to Store Credit (2210)
                  </option>
                </select>
              </div>
            </div>

            {/* Dynamic Split Payment Rows */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold">
                  Payment Allocations ({splitRows.length} rows under 1 sales transaction)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => addPaymentRow('cash')}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold hover:bg-slate-200"
                  >
                    + Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => addPaymentRow('bank_transfer')}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold hover:bg-slate-200"
                  >
                    + Bank Transfer
                  </button>
                  <button
                    type="button"
                    onClick={() => addPaymentRow('debit_card')}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold hover:bg-slate-200"
                  >
                    + POS / Card
                  </button>
                  {selectedCustomer && canRedeemStoreCredit && (selectedCustomerFinancials?.storeCreditBalance ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => addPaymentRow('store_credit')}
                      className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold"
                    >
                      + Store Credit
                    </button>
                  )}
                  {selectedCustomer && (selectedCustomerFinancials?.advanceBalance ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => addPaymentRow('advance_payment')}
                      className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold"
                    >
                      + Customer Advance
                    </button>
                  )}
                  {selectedCustomer && canCreateCredit && (
                    <button
                      type="button"
                      onClick={() => addPaymentRow('customer_credit')}
                      className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold"
                    >
                      + Customer Credit
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {splitRows.map((row, idx) => (
                  <div
                    key={row.id || idx}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5 text-xs"
                  >
                    <div className="md:col-span-3">
                      <select
                        value={row.customMethodName ? `custom:${row.customMethodName}` : row.method}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSplitRows((prev) =>
                            prev.map((r, i) => {
                              if (i !== idx) return r;
                              if (val.startsWith('custom:')) {
                                const cName = val.replace('custom:', '');
                                return {
                                  ...r,
                                  method: 'custom',
                                  customMethodName: cName,
                                  confirmationStatus: 'recorded_unverified',
                                };
                              }
                              const nextM = val as PaymentMethodType;
                              return {
                                ...r,
                                method: nextM,
                                customMethodName: undefined,
                                confirmationStatus: defaultConfirmationFor(nextM),
                              };
                            })
                          );
                        }}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                      >
                        <option value="cash">Cash</option>
                        <option value="bank_transfer">Bank Transfer (Recorded)</option>
                        <option value="debit_card">POS / Debit Card (Recorded)</option>
                        <option value="credit_card">Credit Card (Recorded)</option>
                        <option value="mobile_money">Mobile Money</option>
                        {selectedCustomer && canRedeemStoreCredit && (
                          <option value="store_credit">Store Credit Wallet</option>
                        )}
                        {selectedCustomer && (
                          <option value="advance_payment">Customer Advance Payment</option>
                        )}
                        {selectedCustomer && canCreateCredit && (
                          <option value="customer_credit">Customer Credit / Pay Later</option>
                        )}
                        {activeCustomMethods.map((cm) => (
                          <option key={cm.id} value={`custom:${cm.name}`}>
                            {cm.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-2">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={row.amount}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value));
                          setSplitRows((prev) => prev.map((r, i) => (i === idx ? { ...r, amount: val } : r)));
                        }}
                        placeholder="Amount"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-right"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <input
                        type="text"
                        value={row.reference || ''}
                        onChange={(e) =>
                          setSplitRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, reference: e.target.value } : r))
                          )
                        }
                        placeholder="Ref # (slip/transfer)"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                      />
                    </div>

                    <div className="md:col-span-3">
                      <input
                        type="text"
                        value={row.description || ''}
                        onChange={(e) =>
                          setSplitRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r))
                          )
                        }
                        placeholder="Transaction note"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                      />
                    </div>

                    <div className="md:col-span-2 flex items-center justify-between gap-1">
                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 capitalize truncate">
                        {(row.confirmationStatus || defaultConfirmationFor(row.method)).replace(/_/g, ' ')}
                      </span>
                      {splitRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSplitRows((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-400 hover:text-[#DC3545]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Overpayment Notification */}
            {checkoutCalc.overpayment > 0 && (
              <div className="rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 p-3 text-xs text-blue-800 dark:text-blue-200">
                Overpayment detected: <strong>{formatCurrency(checkoutCalc.overpayment, currency)}</strong> · Policy:{' '}
                <strong>{overpaymentPolicy.replace(/_/g, ' ').toUpperCase()}</strong>
              </div>
            )}

            {/* Credit Limit / Overdue Manager Override Panel */}
            {checkoutCalc.needsOverride && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
                  <ShieldAlert className="w-4 h-4" />
                  Credit Control Approval Required
                </div>
                <p className="text-amber-700 dark:text-amber-200">
                  {checkoutCalc.overdue > 0
                    ? `Customer has ${formatCurrency(checkoutCalc.overdue, currency)} in overdue debt. `
                    : ''}
                  {checkoutCalc.isOverLimit
                    ? `Projected debt (${formatCurrency(checkoutCalc.projectedDebt, currency)}) exceeds limit (${formatCurrency(selectedCustomerFinancials?.creditLimit ?? 0, currency)}).`
                    : ''}
                </p>
                {canOverrideCredit ? (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={overrideCreditLimit}
                        onChange={(e) => setOverrideCreditLimit(e.target.checked)}
                      />
                      Authorize Manager Credit Override (Logged in Audit & Approvals)
                    </label>
                    {overrideCreditLimit && (
                      <input
                        type="text"
                        value={creditOverrideReason}
                        onChange={(e) => setCreditOverrideReason(e.target.value)}
                        placeholder="Mandatory manager override reason..."
                        className="w-full rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 px-3 py-1.5"
                      />
                    )}
                  </div>
                ) : (
                  <div className="text-[#DC3545] font-semibold">
                    Your role ({role}) cannot override credit limits. Collect full payment or ask a manager.
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <input
                type="text"
                value={checkoutNotes}
                onChange={(e) => setCheckoutNotes(e.target.value)}
                placeholder="Optional invoice / payment notes..."
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={processing}
                  onClick={handleSubmitCheckout}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#15B88A] text-white text-xs font-bold hover:bg-emerald-600 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {processing ? 'Recording Sale...' : 'Confirm & Complete Sale'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CUSTOMER ACCOUNT STATEMENT DRAWER (Opens without clearing POS cart §8) */}
      {statementDrawerOpen && selectedCustomer && activeTenant && (
        <div className="fixed inset-0 z-50 bg-black/60 flex justify-end">
          <div className="w-full max-w-4xl bg-white dark:bg-slate-900 h-full overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#10213D] dark:text-white">
                  Live Customer Account — {selectedCustomer.fullName}
                </h2>
                <p className="text-xs text-slate-400">
                  Viewing account statement without affecting your active POS cart ({cart.length} items retained).
                </p>
              </div>
              <button
                onClick={() => setStatementDrawerOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                Back to POS Cart
              </button>
            </div>
            <CustomerStatementView
              tenant={activeTenant}
              customer={selectedCustomer}
              account={selectedCustomerFinancials?.account}
              creditControl={selectedCustomerFinancials?.creditControl}
              storeCredit={selectedCustomerFinancials?.storeCredit}
              transactions={customerAccountTransactions}
              canExport={hasRolePermission(role, 'export_account_statements', permissions)}
            />
          </div>
        </div>
      )}

      {/* Detailed Customer Receipt Modal */}
      {completedSale && activeTenant && (
        <DetailedReceiptModal
          sale={completedSale}
          tenant={activeTenant}
          onClose={() => setCompletedSale(null)}
        />
      )}

      {/* Camera Barcode Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold">
                <ScanBarcode className="w-4 h-4 text-[#246BFD]" />
                Camera Barcode Scanner
              </div>
              <button onClick={() => setCameraOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <video ref={videoRef} className="w-full rounded-lg bg-black aspect-video object-cover" />
            <p className="text-xs text-slate-500">
              Point camera at a product barcode. External USB barcode scanners also work directly in the search box.
            </p>
          </div>
        </div>
      )}

      {/* Shift Modal */}
      {shiftModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {openShift ? 'Cashier Shift Reconciliation' : 'Open Cashier Shift'}
              </h3>
              <button onClick={() => setShiftModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            {!openShift ? (
              <div className="space-y-3">
                <label className="block text-xs font-medium">Opening Cash Float ({currency})</label>
                <input
                  type="number"
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-mono"
                />
                <button
                  onClick={handleOpenShift}
                  className="w-full py-2.5 rounded-lg bg-[#15B88A] text-white text-sm font-semibold"
                >
                  Open Shift
                </button>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex justify-between"><span>Opening Float:</span><span className="font-mono">{formatCurrency(openShift.openingBalance, currency)}</span></div>
                <div className="flex justify-between"><span>Cash Sales:</span><span className="font-mono">{formatCurrency(openShift.cashSalesTotal, currency)}</span></div>
                <div className="flex justify-between"><span>Other Payments:</span><span className="font-mono">{formatCurrency(openShift.otherSalesTotal, currency)}</span></div>
                <div className="flex justify-between font-bold border-t pt-2">
                  <span>Expected Cash Drawer:</span>
                  <span className="font-mono">{formatCurrency(openShift.expectedClosingBalance, currency)}</span>
                </div>
                <label className="block font-medium pt-2">Counted Actual Cash ({currency})</label>
                <input
                  type="number"
                  value={actualClosing}
                  onChange={(e) => setActualClosing(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-mono"
                />
                <button
                  onClick={handleCloseShift}
                  className="w-full py-2.5 rounded-lg bg-[#10213D] dark:bg-[#246BFD] text-white text-sm font-semibold"
                >
                  Close & Reconcile Shift
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Customer Facing Display Modal */}
      {customerDisplayOpen && (
        <div className="fixed inset-0 z-50 bg-[#10213D] text-white flex flex-col p-8 justify-between">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xl font-bold">{activeTenant?.name}</div>
              <div className="text-xs text-slate-300">Customer Checkout Display</div>
            </div>
            <button
              onClick={() => setCustomerDisplayOpen(false)}
              className="px-4 py-2 rounded-lg bg-white/10 text-xs"
            >
              Close Display
            </button>
          </div>
          <div className="my-8 flex-1 overflow-y-auto border-y border-white/15 py-6 space-y-3 max-w-2xl w-full mx-auto">
            {saleItems.length === 0 ? (
              <div className="text-center text-slate-300 py-16 text-lg">Welcome! Ready for next customer.</div>
            ) : (
              saleItems.map((item) => (
                <div key={item.productId} className="flex justify-between text-lg">
                  <span>{item.quantity}x {item.productName}</span>
                  <span className="font-mono tabular-nums">{formatCurrency(item.lineTotal, currency)}</span>
                </div>
              ))
            )}
          </div>
          <div className="max-w-2xl w-full mx-auto flex justify-between items-baseline">
            <span className="text-xl text-slate-300">Total Due</span>
            <span className="text-4xl font-bold font-mono tabular-nums text-[#15B88A]">
              {formatCurrency(summary.total, currency)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
