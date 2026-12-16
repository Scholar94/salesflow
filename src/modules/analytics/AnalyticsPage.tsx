import React, { useMemo } from 'react';
import { AlertTriangle, Package, RefreshCw, TrendingUp, Users } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { formatCurrency, roundMoney } from '../../utils/calculations';

export const AnalyticsPage: React.FC = () => {
  const { activeTenant, sales, products, customers } = useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';

  const analytics = useMemo(() => {
    const completed = sales.filter((s) => s.status === 'completed');
    const productSalesQty = new Map<string, { name: string; sku: string; qty: number; rev: number }>();

    for (const s of completed) {
      for (const item of s.items) {
        const cur = productSalesQty.get(item.productId) || {
          name: item.productName,
          sku: item.sku,
          qty: 0,
          rev: 0,
        };
        cur.qty += item.quantity;
        cur.rev += item.lineTotal;
        productSalesQty.set(item.productId, cur);
      }
    }

    const bestSellers = Array.from(productSalesQty.values())
      .sort((a, b) => b.rev - a.rev)
      .slice(0, 5);

    const slowMovers = products
      .filter((p) => p.status === 'active' && (productSalesQty.get(p.id)?.qty ?? 0) <= 1 && p.currentStock > 0)
      .slice(0, 5);

    const repeatCustomers = customers.filter((c) => c.purchaseCount >= 2).length;
    const retentionPct = customers.length > 0 ? Math.round((repeatCustomers / customers.length) * 100) : 0;

    // Basic moving-average forecast (explicit estimate)
    const avgOrderValue = completed.length > 0 ? completed.reduce((a, b) => a + b.total, 0) / completed.length : 0;
    const avgDailyRevenue = completed.reduce((a, b) => a + b.total, 0) / Math.max(1, Math.min(30, completed.length || 1));
    const estimatedNext30Days = roundMoney(avgDailyRevenue * 30);

    const reorderSuggestions = products
      .filter((p) => p.status === 'active' && p.currentStock <= p.reorderLevel)
      .map((p) => ({
        product: p,
        suggestedQty: Math.max(1, (p.maxStock || p.reorderLevel * 3) - p.currentStock),
      }));

    const unusualAlerts = sales.filter(
      (s) => s.status === 'refunded' || (s.subtotal > 0 && s.discountTotal / s.subtotal >= 0.2)
    );

    return {
      bestSellers,
      slowMovers,
      retentionPct,
      repeatCustomers,
      avgOrderValue,
      estimatedNext30Days,
      reorderSuggestions,
      unusualAlerts,
    };
  }, [sales, products, customers]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
          Smart Business Analytics & Forecasting
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Locally computed demand estimates, SKU velocity, retention metrics, and anomaly checks — zero paid AI APIs
        </p>
      </div>

      {/* Top Insights */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>30-Day Moving Forecast (Estimate)</span>
            <TrendingUp className="w-4 h-4 text-[#246BFD]" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums">
            {formatCurrency(analytics.estimatedNext30Days, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Indicative projection from recent order velocity</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Average Basket Value</span>
            <Package className="w-4 h-4 text-[#15B88A]" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums">
            {formatCurrency(analytics.avgOrderValue, currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Customer Repeat Rate</span>
            <Users className="w-4 h-4 text-[#246BFD]" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums">{analytics.retentionPct}%</div>
          <div className="text-[11px] text-slate-500 mt-1">{analytics.repeatCustomers} repeat buyers</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Reorder & Risk Alerts</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums">
            {analytics.reorderSuggestions.length} SKUs · {analytics.unusualAlerts.length} flags
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Best Sellers vs Slow Movers */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold">Top Performing SKUs</h3>
          {analytics.bestSellers.length === 0 ? (
            <p className="text-xs text-slate-500">Complete POS sales to compute SKU rankings.</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {analytics.bestSellers.map((item, idx) => (
                <div key={idx} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-none">
                  <div>
                    <span className="font-semibold">{item.name}</span>
                    <span className="text-slate-500 ml-2 font-mono">{item.sku}</span>
                  </div>
                  <div className="font-mono tabular-nums">
                    {item.qty} sold · <strong>{formatCurrency(item.rev, currency)}</strong>
                  </div>
                </div>
              ))}
            </div>
          )}

          <h3 className="text-sm font-bold pt-2 border-t border-slate-200 dark:border-slate-800">
            Slow-Moving Inventory Candidates
          </h3>
          <div className="space-y-2 text-xs">
            {analytics.slowMovers.length === 0 ? (
              <p className="text-slate-500">No stagnant stock flagged.</p>
            ) : (
              analytics.slowMovers.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-1">
                  <span>{p.name} ({p.sku})</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {p.currentStock} units · {formatCurrency(p.currentStock * p.costPrice, currency)} tied up
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Reorder Suggestions & Anomaly Flags */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold">Recommended Purchase Reorders</h3>
            <RefreshCw className="w-4 h-4 text-[#246BFD]" />
          </div>
          {analytics.reorderSuggestions.length === 0 ? (
            <p className="text-xs text-slate-500">All products are currently above reorder thresholds.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {analytics.reorderSuggestions.map(({ product, suggestedQty }) => (
                <div key={product.id} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-none">
                  <div>
                    <div className="font-semibold">{product.name}</div>
                    <div className="text-[11px] text-slate-500">
                      Current: {product.currentStock} · Reorder Level: {product.reorderLevel}
                    </div>
                  </div>
                  <span className="font-mono font-bold text-[#246BFD]">
                    Order +{suggestedQty} {product.unit}
                  </span>
                </div>
              ))}
            </div>
          )}

          <h3 className="text-sm font-bold pt-2 border-t border-slate-200 dark:border-slate-800">
            Refund & High-Discount Audit Flags
          </h3>
          {analytics.unusualAlerts.length === 0 ? (
            <p className="text-xs text-slate-500">No unusual refunds or high-discount anomalies detected.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {analytics.unusualAlerts.slice(0, 6).map((s) => (
                <div key={s.id} className="flex items-center justify-between py-1 text-amber-700 dark:text-amber-300">
                  <span className="font-mono">{s.invoiceNumber} · {s.status}</span>
                  <span className="font-mono tabular-nums">{formatCurrency(s.total, currency)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
