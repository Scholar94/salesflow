import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, LayoutGrid, ShoppingCart, TrendingUp } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ALL_APP_MODULES, APP_MODULE_DIRECTORY } from '../../constants/erp';
import { useAppStore } from '../../store/useAppStore';
import { calculateProfitability, canAccessModule, formatCurrency } from '../../utils/calculations';

type DateRangePreset =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | 'month'
  | 'last_month'
  | 'quarter'
  | 'year'
  | 'custom'
  | 'all';

const CHART_COLORS = ['#246BFD', '#15B88A', '#10213D', '#F59E0B', '#6366F1', '#EC4899'];

export const DashboardPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    platformUser,
    activeBranchId,
    branches,
    sales,
    expenses,
    customers,
    suppliers,
    products,
    employees,
    onlineOrders,
  } = useAppStore();
  const navigate = useNavigate();

  const accessibleModules = useMemo(() => {
    const enabledSet =
      activeTenant?.modulesCustomized && activeTenant.enabledModules?.length
        ? new Set<string>([...activeTenant.enabledModules, 'dashboard', 'settings', 'help'])
        : new Set<string>(ALL_APP_MODULES);
    return APP_MODULE_DIRECTORY.filter(
      (m) =>
        m.key !== 'dashboard' &&
        enabledSet.has(m.key) &&
        canAccessModule(m.key, activeMembership?.role, activeMembership?.permissions)
    );
  }, [activeTenant, activeMembership?.role, activeMembership?.permissions]);

  const [range, setRange] = useState<DateRangePreset>('30d');
  const [customStart, setCustomStart] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const currency = activeTenant?.baseCurrency || 'NGN';

  const branchFilteredSales = useMemo(() => {
    return sales.filter((s) => activeBranchId === 'all' || s.branchId === activeBranchId);
  }, [sales, activeBranchId]);

  const branchFilteredExpenses = useMemo(() => {
    return expenses.filter((e) => activeBranchId === 'all' || e.branchId === activeBranchId);
  }, [expenses, activeBranchId]);

  const inSelectedRange = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 86400000;
    const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const currentQuarter = Math.floor(now.getMonth() / 3);
    const customStartMs = new Date(`${customStart}T00:00:00`).getTime();
    const customEndMs = new Date(`${customEnd}T23:59:59.999`).getTime();

    return (iso: string) => {
      const d = new Date(iso);
      const t = d.getTime();
      if (range === 'today') return t >= startOfToday;
      if (range === 'yesterday') return t >= startOfYesterday && t < startOfToday;
      if (range === '7d') return t >= now.getTime() - 7 * 86400000;
      if (range === '30d') return t >= now.getTime() - 30 * 86400000;
      if (range === 'month') return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      if (range === 'last_month') {
        return d.getMonth() === lastMonthDate.getMonth() && d.getFullYear() === lastMonthDate.getFullYear();
      }
      if (range === 'quarter') {
        return Math.floor(d.getMonth() / 3) === currentQuarter && d.getFullYear() === now.getFullYear();
      }
      if (range === 'year') return d.getFullYear() === now.getFullYear();
      if (range === 'custom') return t >= customStartMs && t <= customEndMs;
      return true;
    };
  }, [range, customStart, customEnd]);

  const dateFilteredSales = useMemo(
    () => branchFilteredSales.filter((s) => inSelectedRange(s.createdAt)),
    [branchFilteredSales, inSelectedRange]
  );

  const dateFilteredExpenses = useMemo(
    () => branchFilteredExpenses.filter((e) => inSelectedRange(e.date || e.createdAt)),
    [branchFilteredExpenses, inSelectedRange]
  );

  const metrics = useMemo(() => {
    const completed = dateFilteredSales.filter(
      (s) => s.status === 'completed' || s.status === 'partially_refunded'
    );
    const totalExpenses = dateFilteredExpenses.reduce((sum, e) => sum + e.amount, 0);
    const profit = calculateProfitability({
      completedSales: completed,
      operatingExpensesTotal: totalExpenses,
    });

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const weekStart = now.getTime() - 7 * 86400000;
    const allCompleted = branchFilteredSales.filter((s) => s.status === 'completed');

    const salesToday = allCompleted
      .filter((s) => new Date(s.createdAt).getTime() >= todayStart)
      .reduce((s, x) => s + x.total, 0);
    const salesWeek = allCompleted
      .filter((s) => new Date(s.createdAt).getTime() >= weekStart)
      .reduce((s, x) => s + x.total, 0);
    const salesMonth = allCompleted
      .filter((s) => {
        const d = new Date(s.createdAt);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((s, x) => s + x.total, 0);

    const receivables = customers.reduce((sum, c) => sum + c.outstandingBalance, 0);
    const payables = suppliers.reduce((sum, s) => sum + s.outstandingBalance, 0);
    const lowStock = products.filter((p) => p.currentStock > 0 && p.currentStock <= p.reorderLevel).length;
    const outOfStock = products.filter((p) => p.currentStock <= 0).length;
    const refunds = dateFilteredSales.filter((s) => s.status === 'refunded').length;
    const pendingOrders = onlineOrders.filter((o) => o.deliveryStatus === 'pending').length;

    return {
      ...profit,
      salesToday,
      salesWeek,
      salesMonth,
      receivables,
      payables,
      lowStock,
      outOfStock,
      refunds,
      pendingOrders,
      transactionCount: completed.length,
    };
  }, [dateFilteredSales, dateFilteredExpenses, branchFilteredSales, customers, suppliers, products, onlineOrders]);

  const dailyChartData = useMemo(() => {
    const map = new Map<string, { date: string; revenue: number; profit: number }>();
    for (const s of dateFilteredSales) {
      if (s.status !== 'completed') continue;
      const day = s.createdAt.slice(0, 10);
      const curr = map.get(day) || { date: day, revenue: 0, profit: 0 };
      curr.revenue += s.total;
      curr.profit += s.total - s.taxTotal - s.cogsTotal;
      map.set(day, curr);
    }
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [dateFilteredSales]);

  const paymentMethodData = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of dateFilteredSales) {
      if (s.status !== 'completed') continue;
      const key = s.paymentMethod.replace('_', ' ');
      map.set(key, (map.get(key) || 0) + s.total);
    }
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [dateFilteredSales]);

  const branchPerformance = useMemo(() => {
    return branches.map((b) => {
      const bSales = dateFilteredSales.filter((s) => s.branchId === b.id && s.status === 'completed');
      const bExp = dateFilteredExpenses.filter((e) => e.branchId === b.id);
      const rev = bSales.reduce((sum, s) => sum + s.total, 0);
      const exp = bExp.reduce((sum, e) => sum + e.amount, 0);
      return {
        id: b.id,
        name: b.name,
        code: b.code,
        orders: bSales.length,
        revenue: rev,
        expenses: exp,
      };
    });
  }, [branches, dateFilteredSales, dateFilteredExpenses]);

  const topProducts = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const s of dateFilteredSales) {
      if (s.status !== 'completed') continue;
      for (const item of s.items) {
        const prev = map.get(item.productId) || { name: item.productName, qty: 0, revenue: 0 };
        prev.qty += item.quantity;
        prev.revenue += item.lineTotal;
        map.set(item.productId, prev);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
  }, [dateFilteredSales]);

  const categoryBreakdown = useMemo(() => {
    const productCat = new Map(products.map((p) => [p.id, p.category]));
    const catMap = new Map<string, number>();
    for (const s of dateFilteredSales) {
      if (s.status !== 'completed') continue;
      for (const item of s.items) {
        const cat = productCat.get(item.productId) || 'General';
        catMap.set(cat, (catMap.get(cat) || 0) + item.lineTotal);
      }
    }
    return Array.from(catMap.entries())
      .map(([category, revenue]) => ({ category, revenue }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
  }, [dateFilteredSales, products]);

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#10213D] dark:text-white">
            Executive Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {activeTenant?.name} · {activeBranchId === 'all' ? 'All Branches' : branches.find((b) => b.id === activeBranchId)?.name} · Base Currency {currency}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(
              [
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['7d', '7D'],
                ['30d', '30D'],
                ['month', 'This Month'],
                ['last_month', 'Last Month'],
                ['quarter', 'Quarter'],
                ['year', 'Year'],
                ['custom', 'Custom'],
                ['all', 'All'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setRange(k)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  range === k
                    ? 'bg-[#10213D] dark:bg-[#246BFD] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
              />
              <span>to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
              />
            </div>
          )}

          <button
            onClick={() => navigate('/pos')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors"
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            New Sale
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Gross Revenue ({range.toUpperCase()})</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#10213D] dark:text-white">
            {formatCurrency(metrics.grossRevenue, currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {metrics.transactionCount} completed sales · Today {formatCurrency(metrics.salesToday, currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Gross Profit</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#15B88A]">
            {formatCurrency(metrics.grossProfit, currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Margin {metrics.grossMarginPct}% · COGS {formatCurrency(metrics.cogs, currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Net Profit (After Expenses)</div>
          <div
            className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
              metrics.netProfit >= 0 ? 'text-[#10213D] dark:text-white' : 'text-[#DC3545]'
            }`}
          >
            {formatCurrency(metrics.netProfit, currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Expenses {formatCurrency(metrics.operatingExpenses, currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Receivables & Payables</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#F59E0B]">
            {formatCurrency(metrics.receivables, currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Customer debts · Supplier due {formatCurrency(metrics.payables, currency)}
          </div>
        </div>
      </div>

      {/* Secondary Operations Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Sales This Week</div>
          <div className="mt-1 text-sm font-bold font-mono tabular-nums">{formatCurrency(metrics.salesWeek, currency)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Sales This Month</div>
          <div className="mt-1 text-sm font-bold font-mono tabular-nums">{formatCurrency(metrics.salesMonth, currency)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Customers</div>
          <div className="mt-1 text-sm font-bold font-mono tabular-nums">{customers.filter((c) => c.status === 'active').length}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Low / Out Stock</div>
          <div className="mt-1 text-sm font-bold font-mono tabular-nums text-[#DC3545]">
            {metrics.lowStock} low · {metrics.outOfStock} out
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Pending Web Orders</div>
          <div className="mt-1 text-sm font-bold font-mono tabular-nums">{metrics.pendingOrders}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Staff</div>
          <div className="mt-1 text-sm font-bold font-mono tabular-nums">
            {employees.filter((e) => e.employmentStatus === 'active').length} · {metrics.refunds} refunds
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-[#10213D] dark:text-white">
                Revenue & Gross Profit Trend
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Computed from completed transactions
              </p>
            </div>
            <TrendingUp className="w-4 h-4 text-[#15B88A]" />
          </div>
          {dailyChartData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-xs text-slate-500">
              <p>No completed sales in the selected period.</p>
              <button
                onClick={() => navigate('/pos')}
                className="mt-3 px-3 py-1.5 rounded-lg bg-[#246BFD] text-white font-medium"
              >
                Open POS Terminal
              </button>
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.4} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="revenue" name="Revenue" fill="#246BFD" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="profit" name="Gross Profit" fill="#15B88A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-bold text-[#10213D] dark:text-white mb-1">
            Sales by Payment Method
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Tender distribution
          </p>
          {paymentMethodData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500">
              No payment records yet.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentMethodData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={3}
                  >
                    {paymentMethodData.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Branch Performance & Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-bold text-[#10213D] dark:text-white">
              Branch Performance
            </h2>
            <button
              onClick={() => navigate('/branches')}
              className="text-xs text-[#246BFD] hover:underline inline-flex items-center gap-1"
            >
              Manage <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <th className="py-2 font-medium">Branch</th>
                  <th className="py-2 font-medium text-right">Orders</th>
                  <th className="py-2 font-medium text-right">Revenue</th>
                  <th className="py-2 font-medium text-right">Expenses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchPerformance.map((bp) => (
                  <tr key={bp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 font-medium">
                      {bp.name} <span className="text-slate-400">· {bp.code}</span>
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{bp.orders}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {formatCurrency(bp.revenue, currency)}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">
                      {formatCurrency(bp.expenses, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-bold text-[#10213D] dark:text-white">
              Recent Sales Transactions
            </h2>
            <button
              onClick={() => navigate('/sales')}
              className="text-xs text-[#246BFD] hover:underline inline-flex items-center gap-1"
            >
              View All <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <th className="py-2 font-medium">Invoice</th>
                  <th className="py-2 font-medium">Customer</th>
                  <th className="py-2 font-medium">Status</th>
                  <th className="py-2 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {dateFilteredSales.slice(0, 6).map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 font-mono">{s.invoiceNumber}</td>
                    <td className="py-2.5">{s.customerName || 'Walk-in'}</td>
                    <td className="py-2.5 capitalize text-slate-600 dark:text-slate-300">
                      {s.status.replace('_', ' ')}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold">
                      {formatCurrency(s.total, s.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Top Selling Products & Category Revenue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-bold text-[#10213D] dark:text-white mb-3">
            Top Performing Products
          </h2>
          {topProducts.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No product sales in this period.</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {topProducts.map((tp) => (
                <div key={tp.name} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <div>
                    <div className="font-semibold">{tp.name}</div>
                    <div className="text-[11px] text-slate-500">{tp.qty} units sold</div>
                  </div>
                  <div className="font-mono tabular-nums font-bold text-[#246BFD]">
                    {formatCurrency(tp.revenue, currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-bold text-[#10213D] dark:text-white mb-3">
            Sales by Product Category
          </h2>
          {categoryBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No category revenue in this period.</p>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryBreakdown} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.4} />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="category" width={95} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="revenue" name="Revenue" fill="#15B88A" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Complete Workspace Sections Directory */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#10213D] dark:text-white flex items-center gap-2">
              <LayoutGrid className="w-4 h-4 text-[#246BFD]" />
              Complete Workspace Sections ({accessibleModules.length + (platformUser?.isSuperAdmin ? 1 : 0)} Available)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Direct access to every enabled department and operational module for your role
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {accessibleModules.map((mod) => (
            <button
              key={mod.key}
              type="button"
              onClick={() => navigate(mod.to)}
              className="text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#246BFD] hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors group"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#10213D] dark:text-white group-hover:text-[#246BFD]">
                  {mod.label}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#246BFD] shrink-0" />
              </div>
              <div className="text-[10px] font-medium text-[#15B88A] mt-0.5">{mod.group}</div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                {mod.description}
              </p>
            </button>
          ))}
          {platformUser?.isSuperAdmin && (
            <button
              type="button"
              onClick={() => navigate('/super-admin')}
              className="text-left p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 hover:border-amber-500 transition-colors group"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-800 dark:text-amber-300">
                  Super Admin Console
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              </div>
              <div className="text-[10px] font-medium text-amber-600 mt-0.5">Platform Administration</div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                Tenant lifecycle governance, tier controls &amp; support queue
              </p>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
