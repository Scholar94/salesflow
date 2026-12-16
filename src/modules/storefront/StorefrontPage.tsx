import React, { useMemo, useState } from 'react';
import { CheckCircle2, Minus, Plus, ShoppingBag, Store, Trash2, Truck } from 'lucide-react';
import {
  appendAuditLog,
  confirmOnlineOrderPayment,
  saveTenantEntity,
} from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { OnlineOrder, Product, SaleItem } from '../../types/erp';
import {
  calculateLineTotals,
  calculateSaleSummary,
  formatCurrency,
  formatDate,
  generateId,
  roundMoney,
} from '../../utils/calculations';

interface CartEntry {
  product: Product;
  quantity: number;
}

export const StorefrontPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    branches,
    products,
    onlineOrders,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const userId = firebaseUser?.uid || activeMembership?.userId || 'storefront';
  const userName = activeMembership?.displayName || 'Storefront Manager';

  const [tab, setTab] = useState<'catalog' | 'orders'>('catalog');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [coupon, setCoupon] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'bank_transfer' | 'cash_on_delivery'>('bank_transfer');
  const [paymentRef, setPaymentRef] = useState('');
  const [customerForm, setCustomerForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
  });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const activeProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.status === 'active' &&
          (p.name.toLowerCase().includes(search.toLowerCase()) ||
            p.category.toLowerCase().includes(search.toLowerCase()))
      ),
    [products, search]
  );

  const saleItems: SaleItem[] = useMemo(
    () =>
      cart.map((c) => {
        const calc = calculateLineTotals({
          quantity: c.quantity,
          unitPrice: c.product.retailPrice,
          discount: 0,
          taxRate: 0,
          taxInclusive: false,
        });
        return {
          productId: c.product.id,
          productName: c.product.name,
          sku: c.product.sku,
          quantity: c.quantity,
          unitPrice: c.product.retailPrice,
          costPrice: c.product.costPrice,
          discount: 0,
          taxRate: 0,
          taxAmount: 0,
          lineTotal: calc.lineTotal,
        };
      }),
    [cart]
  );

  const baseSummary = useMemo(() => calculateSaleSummary(saleItems, 0), [saleItems]);
  const couponRate =
    coupon.trim().toUpperCase() === 'SAVE10' ? 0.1 : coupon.trim().toUpperCase() === 'WELCOME5' ? 0.05 : 0;
  const couponDiscount = roundMoney(baseSummary.subtotal * couponRate);
  const finalSummary = useMemo(
    () => calculateSaleSummary(saleItems, couponDiscount),
    [saleItems, couponDiscount]
  );

  const addToCart = (product: Product) => {
    setError('');
    setNotice('');
    if (!activeTenant?.allowNegativeStock && product.currentStock <= 0) {
      setError(`${product.name} is currently out of stock.`);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) => (i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const updateQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) => (i.product.id === productId ? { ...i, quantity: Math.max(0, i.quantity + delta) } : i))
        .filter((i) => i.quantity > 0)
    );
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || cart.length === 0) return;
    setError('');
    setNotice('');

    const now = new Date().toISOString();
    const order: OnlineOrder = {
      id: generateId('ord'),
      tenantId: activeTenant.id,
      orderNumber: `WEB-${Date.now().toString().slice(-6)}`,
      customerName: customerForm.name.trim(),
      customerPhone: customerForm.phone.trim(),
      customerEmail: customerForm.email.trim() || undefined,
      deliveryAddress: customerForm.address.trim(),
      branchId: branches[0]?.id || 'default',
      items: saleItems,
      subtotal: finalSummary.subtotal,
      discountTotal: finalSummary.discountTotal,
      taxTotal: finalSummary.taxTotal,
      total: finalSummary.total,
      couponCode: couponRate > 0 ? coupon.trim().toUpperCase() : undefined,
      paymentMethod,
      paymentStatus: paymentMethod === 'bank_transfer' ? 'pending_verification' : 'unpaid',
      deliveryStatus: 'pending',
      paymentReference: paymentRef.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };

    await saveTenantEntity('onlineOrders', order, 'set');
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: `New storefront order ${order.orderNumber} (${formatCurrency(order.total, currency)})`.slice(0, 100),
      entityType: 'onlineOrder',
      entityId: order.id,
    });
    await refreshWorkspaceData();
    setCart([]);
    setCoupon('');
    setPaymentRef('');
    setCustomerForm({ name: '', phone: '', email: '', address: '' });
    setNotice(`Order ${order.orderNumber} placed. Switch to Orders Management to verify payment & fulfill.`);
  };

  const handleVerifyPayment = async (order: OnlineOrder) => {
    if (!activeTenant) return;
    setError('');
    try {
      await confirmOnlineOrderPayment({
        tenant: activeTenant,
        order,
        userId,
        userName,
      });
      await refreshWorkspaceData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm order payment.');
    }
  };

  const handleDeliveryStatus = async (order: OnlineOrder, deliveryStatus: OnlineOrder['deliveryStatus']) => {
    if (!activeTenant) return;
    await saveTenantEntity(
      'onlineOrders',
      { ...order, deliveryStatus, updatedAt: new Date().toISOString(), updatedBy: userId },
      'set'
    );
    await refreshWorkspaceData();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Online E-Commerce Storefront & Orders
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Customer web catalog, promo codes (SAVE10 / WELCOME5), manual bank transfer verification, and fulfillment
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <button
            onClick={() => setTab('catalog')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium ${
              tab === 'catalog' ? 'bg-[#246BFD] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Store className="w-3.5 h-3.5" /> Storefront Preview
          </button>
          <button
            onClick={() => setTab('orders')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium ${
              tab === 'orders' ? 'bg-[#246BFD] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" /> Orders ({onlineOrders.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {tab === 'catalog' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Catalog Grid */}
          <div className="lg:col-span-2 space-y-4">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter storefront catalog by product or category..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs focus:outline-none"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {activeProducts.map((p) => (
                <div
                  key={p.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between"
                >
                  <div>
                    <div className="text-[11px] text-slate-500">{p.category} · {p.sku}</div>
                    <h3 className="font-semibold text-sm mt-0.5">{p.name}</h3>
                    <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                      {p.description || `${p.unit} unit · ${p.currentStock} available`}
                    </p>
                  </div>
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <div className="font-mono font-bold text-sm tabular-nums">
                        {formatCurrency(p.retailPrice, currency)}
                      </div>
                      <div className="text-[11px] text-slate-500">Stock: {p.currentStock}</div>
                    </div>
                    <button
                      onClick={() => addToCart(p)}
                      className="px-3 py-1.5 rounded-lg bg-[#246BFD] text-white text-xs font-semibold hover:bg-blue-700"
                    >
                      Add
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Storefront Checkout Drawer */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 h-fit space-y-4">
            <h2 className="text-sm font-bold border-b border-slate-200 dark:border-slate-800 pb-2">
              Customer Web Basket ({cart.reduce((s, i) => s + i.quantity, 0)})
            </h2>

            {cart.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Select products from the storefront catalog to simulate an online order.
              </p>
            ) : (
              <>
                <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
                  {cart.map((item) => (
                    <div key={item.product.id} className="flex items-center justify-between gap-2 py-1">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{item.product.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {formatCurrency(item.product.retailPrice, currency)} × {item.quantity}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => updateQty(item.product.id, -1)}
                          className="p-1 rounded border border-slate-200 dark:border-slate-700"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => updateQty(item.product.id, 1)}
                          className="p-1 rounded border border-slate-200 dark:border-slate-700"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => updateQty(item.product.id, -item.quantity)}
                          className="p-1 rounded text-[#DC3545]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                  <div className="flex gap-2">
                    <input
                      value={coupon}
                      onChange={(e) => setCoupon(e.target.value)}
                      placeholder="Promo code (e.g. SAVE10)"
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 uppercase font-mono"
                    />
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Subtotal</span>
                    <span className="font-mono tabular-nums">{formatCurrency(finalSummary.subtotal, currency)}</span>
                  </div>
                  {finalSummary.discountTotal > 0 && (
                    <div className="flex justify-between text-[#15B88A]">
                      <span>Coupon Discount</span>
                      <span className="font-mono tabular-nums">-{formatCurrency(finalSummary.discountTotal, currency)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-sm pt-1 border-t border-slate-100 dark:border-slate-800">
                    <span>Order Total</span>
                    <span className="font-mono tabular-nums">{formatCurrency(finalSummary.total, currency)}</span>
                  </div>
                </div>

                <form onSubmit={handlePlaceOrder} className="space-y-2.5 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
                  <input
                    required
                    value={customerForm.name}
                    onChange={(e) => setCustomerForm({ ...customerForm, name: e.target.value })}
                    placeholder="Customer Full Name *"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                  <input
                    required
                    value={customerForm.phone}
                    onChange={(e) => setCustomerForm({ ...customerForm, phone: e.target.value })}
                    placeholder="Phone Number *"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                  <input
                    required
                    value={customerForm.address}
                    onChange={(e) => setCustomerForm({ ...customerForm, address: e.target.value })}
                    placeholder="Delivery Address *"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as 'bank_transfer' | 'cash_on_delivery')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="bank_transfer">Manual Bank Transfer Verification</option>
                    <option value="cash_on_delivery">Cash on Delivery (COD)</option>
                  </select>
                  {paymentMethod === 'bank_transfer' && (
                    <input
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="Transfer Reference / Receipt Note"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                  )}
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-lg bg-[#15B88A] text-white font-semibold hover:bg-emerald-600"
                  >
                    Place Online Order
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 font-medium">Customer & Delivery</th>
                  <th className="px-4 py-3 font-medium">Payment Status</th>
                  <th className="px-4 py-3 font-medium">Fulfillment</th>
                  <th className="px-4 py-3 font-medium text-right">Total</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {onlineOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No storefront orders yet. Use Storefront Preview to place an order.
                    </td>
                  </tr>
                ) : (
                  onlineOrders.map((ord) => (
                    <tr key={ord.id}>
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-[#246BFD]">{ord.orderNumber}</div>
                        <div className="text-[11px] text-slate-500">{formatDate(ord.createdAt)} · {ord.items.length} items</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold">{ord.customerName}</div>
                        <div className="text-[11px] text-slate-500">{ord.customerPhone} · {ord.deliveryAddress}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={ord.paymentStatus === 'verified_paid' ? 'text-[#15B88A] font-semibold' : 'text-amber-600 font-medium'}>
                          {ord.paymentStatus.replace('_', ' ')}
                        </span>
                        {ord.paymentReference && (
                          <div className="text-[11px] font-mono text-slate-500">Ref: {ord.paymentReference}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={ord.deliveryStatus}
                          onChange={(e) => handleDeliveryStatus(ord, e.target.value as OnlineOrder['deliveryStatus'])}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px]"
                        >
                          <option value="pending">Pending</option>
                          <option value="packed">Packed</option>
                          <option value="shipped">Shipped</option>
                          <option value="delivered">Delivered</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                        {formatCurrency(ord.total, currency)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {ord.paymentStatus !== 'verified_paid' ? (
                          <button
                            onClick={() => handleVerifyPayment(ord)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#15B88A] text-white text-[11px] font-semibold hover:bg-emerald-600"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Confirm Payment & Post Sale
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#15B88A]">
                            <Truck className="w-3.5 h-3.5" /> Sale Posted
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
