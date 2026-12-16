import React, { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { exportReportPdf, exportTableToCsv, exportTableToExcel } from '../../services/documentService';
import { useAppStore } from '../../store/useAppStore';
import { calculateCommission, calculateProfitability, formatCurrency, formatDate } from '../../utils/calculations';

type ReportCategory = 'sales' | 'finance' | 'inventory' | 'customers' | 'suppliers' | 'employees';

export const ReportsPage: React.FC = () => {
  const {
    activeTenant,
    branches,
    sales,
    products,
    customers,
    suppliers,
    employees,
    expenses,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const [category, setCategory] = useState<ReportCategory>('sales');

  const reportData = useMemo(() => {
    if (category === 'sales') {
      const completed = sales.filter((s) => s.status === 'completed');
      return {
        title: 'Sales & Invoice Report',
        columns: ['Date', 'Invoice', 'Customer', 'Branch', 'Method', 'Tax', 'Total'],
        rows: completed.map((s) => [
          formatDate(s.createdAt),
          s.invoiceNumber,
          s.customerName || 'Walk-in',
          branches.find((b) => b.id === s.branchId)?.code || 'HQ',
          s.paymentMethod,
          formatCurrency(s.taxTotal, currency),
          formatCurrency(s.total, currency),
        ]),
        exportRows: completed.map((s) => ({
          Date: formatDate(s.createdAt),
          Invoice: s.invoiceNumber,
          Customer: s.customerName || 'Walk-in',
          PaymentMethod: s.paymentMethod,
          Subtotal: s.subtotal,
          Tax: s.taxTotal,
          Total: s.total,
        })),
        summaryLines: [
          `Completed Transactions: ${completed.length}`,
          `Total Gross Sales: ${formatCurrency(completed.reduce((a, b) => a + b.total, 0), currency)}`,
          `Total Tax Collected: ${formatCurrency(completed.reduce((a, b) => a + b.taxTotal, 0), currency)}`,
        ],
      };
    }

    if (category === 'finance') {
      const expTotal = expenses.reduce((s, e) => s + e.amount, 0);
      const pnl = calculateProfitability({ completedSales: sales, operatingExpensesTotal: expTotal });
      const rows = [
        ['Gross Invoiced Revenue', formatCurrency(pnl.grossRevenue, currency)],
        ['Net Sales Revenue (Excl. Tax & Refunds)', formatCurrency(pnl.netSalesRevenue, currency)],
        ['Cost of Goods Sold (COGS)', formatCurrency(pnl.cogs, currency)],
        ['Gross Profit', formatCurrency(pnl.grossProfit, currency)],
        ['Gross Margin %', `${pnl.grossMarginPct}%`],
        ['Operating Expenses', formatCurrency(pnl.operatingExpenses, currency)],
        ['Net Operating Profit', formatCurrency(pnl.netProfit, currency)],
      ];
      return {
        title: 'Financial Profit & Loss Summary',
        columns: ['Metric', 'Amount'],
        rows,
        exportRows: rows.map(([Metric, Amount]) => ({ Metric, Amount })),
        summaryLines: [`Currency: ${currency} · Based on ${sales.length} sales & ${expenses.length} expense records`],
      };
    }

    if (category === 'inventory') {
      const totalValue = products.reduce((s, p) => s + p.currentStock * p.costPrice, 0);
      const lowCount = products.filter((p) => p.currentStock <= p.reorderLevel).length;
      return {
        title: 'Inventory Valuation & Reorder Report',
        columns: ['SKU', 'Product', 'Category', 'Stock', 'Reorder', 'Unit Cost', 'Valuation'],
        rows: products.map((p) => [
          p.sku,
          p.name,
          p.category,
          p.currentStock,
          p.reorderLevel,
          formatCurrency(p.costPrice, currency),
          formatCurrency(p.currentStock * p.costPrice, currency),
        ]),
        exportRows: products.map((p) => ({
          SKU: p.sku,
          Product: p.name,
          Category: p.category,
          CurrentStock: p.currentStock,
          ReorderLevel: p.reorderLevel,
          CostPrice: p.costPrice,
          StockValueAtCost: p.currentStock * p.costPrice,
        })),
        summaryLines: [
          `Total Active SKUs: ${products.length}`,
          `Low/Out-of-Stock Items: ${lowCount}`,
          `Total Stock Valuation (Cost): ${formatCurrency(totalValue, currency)}`,
        ],
      };
    }

    if (category === 'customers') {
      return {
        title: 'Customer LTV & Receivables Report',
        columns: ['Customer', 'Category', 'Orders', 'Loyalty Pts', 'Lifetime Spend', 'Balance Due'],
        rows: customers.map((c) => [
          c.fullName,
          c.category,
          c.purchaseCount,
          c.loyaltyPoints,
          formatCurrency(c.totalPurchases, currency),
          formatCurrency(c.outstandingBalance, currency),
        ]),
        exportRows: customers.map((c) => ({
          FullName: c.fullName,
          Phone: c.phone,
          Category: c.category,
          Orders: c.purchaseCount,
          LoyaltyPoints: c.loyaltyPoints,
          LifetimeSpend: c.totalPurchases,
          ReceivableBalance: c.outstandingBalance,
        })),
        summaryLines: [
          `Total Customers: ${customers.length}`,
          `Total Accounts Receivable: ${formatCurrency(customers.reduce((s, c) => s + c.outstandingBalance, 0), currency)}`,
        ],
      };
    }

    if (category === 'suppliers') {
      return {
        title: 'Supplier Payables & Volume Report',
        columns: ['Supplier', 'Company', 'Category', 'Terms', 'Total Supplied', 'Balance Owed'],
        rows: suppliers.map((s) => [
          s.name,
          s.company,
          s.category,
          s.paymentTerms,
          formatCurrency(s.totalSupplied, currency),
          formatCurrency(s.outstandingBalance, currency),
        ]),
        exportRows: suppliers.map((s) => ({
          Supplier: s.name,
          Company: s.company,
          Category: s.category,
          PaymentTerms: s.paymentTerms,
          TotalSupplied: s.totalSupplied,
          AccountsPayable: s.outstandingBalance,
        })),
        summaryLines: [
          `Total Suppliers: ${suppliers.length}`,
          `Total Accounts Payable: ${formatCurrency(suppliers.reduce((a, b) => a + b.outstandingBalance, 0), currency)}`,
        ],
      };
    }

    return {
      title: 'Staff Sales & Commission Report',
      columns: ['Code', 'Employee', 'Role', 'Target', 'Generated', 'Commission'],
      rows: employees.map((e) => [
        e.employeeCode,
        e.fullName,
        e.role,
        formatCurrency(e.salesTarget, currency),
        formatCurrency(e.totalSalesGenerated, currency),
        formatCurrency(calculateCommission(e.totalSalesGenerated, e.commissionRate), currency),
      ]),
      exportRows: employees.map((e) => ({
        Code: e.employeeCode,
        Employee: e.fullName,
        Role: e.role,
        Target: e.salesTarget,
        SalesGenerated: e.totalSalesGenerated,
        CommissionRatePct: e.commissionRate,
        CommissionEarned: calculateCommission(e.totalSalesGenerated, e.commissionRate),
      })),
      summaryLines: [`Active Employees: ${employees.length}`],
    };
  }, [category, sales, products, customers, suppliers, employees, expenses, branches, currency]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Unified Reporting & Export Centre
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generate print-ready PDF, Excel (.xlsx), and CSV reports across every department
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
          <button
            onClick={() => exportTableToCsv(`sf360-${category}-report.csv`, reportData.exportRows)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            onClick={() => exportTableToExcel(category.toUpperCase(), `sf360-${category}-report.xlsx`, reportData.exportRows)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" /> Excel
          </button>
          {activeTenant && (
            <button
              onClick={() =>
                exportReportPdf({
                  title: reportData.title,
                  tenant: activeTenant,
                  columns: reportData.columns,
                  rows: reportData.rows,
                  summaryLines: reportData.summaryLines,
                  filename: `sf360-${category}-report.pdf`,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Download className="w-3.5 h-3.5" /> Export PDF
            </button>
          )}
        </div>
      </div>

      {/* Category Switcher */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-fit no-print">
        {(
          [
            ['sales', 'Sales'],
            ['finance', 'Finance & P&L'],
            ['inventory', 'Inventory Valuation'],
            ['customers', 'Customers & AR'],
            ['suppliers', 'Suppliers & AP'],
            ['employees', 'Staff Commissions'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setCategory(k)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              category === k
                ? 'bg-[#246BFD] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Summary Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-6 text-xs">
        {reportData.summaryLines.map((line, i) => (
          <div key={i} className="font-medium text-[#10213D] dark:text-slate-200">
            {line}
          </div>
        ))}
      </div>

      {/* Report Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
          {reportData.title}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                {reportData.columns.map((col) => (
                  <th key={col} className="px-4 py-3 font-medium">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {reportData.rows.length === 0 ? (
                <tr>
                  <td colSpan={reportData.columns.length} className="px-4 py-10 text-center text-slate-500">
                    No records found for this report.
                  </td>
                </tr>
              ) : (
                reportData.rows.map((row, idx) => (
                  <tr key={idx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-4 py-2.5 font-mono tabular-nums">
                        {cell}
                      </td>
                    ))}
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
