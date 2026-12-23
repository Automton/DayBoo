import React, { useMemo, useState } from 'react';
import { Award, Download, Mail, Package, TrendingUp, Users } from 'lucide-react';
import type { Customer, RolePermissions, Transaction } from '../types';
import {
  filterTransactionsByPeriod,
  formatCurrency,
  getCurrentMonthISO,
  getDailySeries,
  getTopCustomers,
  getTopSellingProducts,
  getTodayISO,
  type ReportPeriodMode,
} from '../utils/ledger';
import { RevenueBarChart } from './Charts';

interface ReportsViewProps {
  transactions: Transaction[];
  customers: Customer[];
  currencySymbol: string;
  permissions: RolePermissions;
  onEmailReport: (subject: string, bodyText: string) => void;
  onCancelSale: (transaction: Transaction) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  transactions,
  customers,
  currencySymbol,
  permissions,
  onEmailReport,
  onCancelSale,
}) => {
  const todayISO = getTodayISO();
  const currentMonthISO = getCurrentMonthISO();

  const [mode, setMode] = useState<ReportPeriodMode>('month');
  const [selectedDay, setSelectedDay] = useState<string>(todayISO);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthISO);
  const [rangeStart, setRangeStart] = useState<string>(`${currentMonthISO}-01`);
  const [rangeEnd, setRangeEnd] = useState<string>(todayISO);

  const filteredTx = useMemo(
    () =>
      filterTransactionsByPeriod(
        transactions,
        mode,
        selectedDay,
        selectedMonth,
        rangeStart,
        rangeEnd
      ),
    [transactions, mode, selectedDay, selectedMonth, rangeStart, rangeEnd]
  );

  const periodSales = useMemo(() => transactions.filter((tx) => {
    if (mode === 'day') return tx.dateISO === selectedDay && tx.type === 'sale';
    if (mode === 'month') return tx.dateISO.startsWith(selectedMonth) && tx.type === 'sale';
    if (rangeStart && tx.dateISO < rangeStart) return false;
    if (rangeEnd && tx.dateISO > rangeEnd) return false;
    return tx.type === 'sale';
  }).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()), [transactions, mode, selectedDay, selectedMonth, rangeStart, rangeEnd]);

  const metrics = useMemo(() => {
    let sales = 0;
    let creditIssued = 0;
    let creditCollected = 0;
    let expenses = 0;
    let restocks = 0;
    let orderCount = 0;

    for (const tx of filteredTx) {
      if (tx.type === 'sale') {
        sales += tx.totalAmount;
        orderCount += 1;
        if (tx.paymentMethod === 'credit') creditIssued += tx.totalAmount;
      } else if (tx.type === 'credit_payment') {
        creditCollected += tx.totalAmount;
      } else if (tx.type === 'expense') {
        expenses += tx.totalAmount;
      } else if (tx.type === 'restock') {
        restocks += tx.totalAmount;
      }
    }
    return {
      sales,
      creditIssued,
      creditCollected,
      expenses,
      restocks,
      orderCount,
      netOperating: sales - expenses,
    };
  }, [filteredTx]);

  const dailySeries = useMemo(() => getDailySeries(filteredTx), [filteredTx]);
  const topProducts = useMemo(() => getTopSellingProducts(filteredTx), [filteredTx]);
  const topCustomers = useMemo(() => getTopCustomers(filteredTx), [filteredTx]);

  const creditRecipients = useMemo(() => {
    const map = new Map<
      string,
      { customerId: string; customerName: string; creditAmount: number; entries: number }
    >();
    for (const tx of filteredTx) {
      if (tx.type === 'sale' && tx.paymentMethod === 'credit') {
        const key = tx.customerId || tx.customerName || 'unknown';
        const prev = map.get(key) || {
          customerId: tx.customerId || '',
          customerName: tx.customerName || 'Walk-in',
          creditAmount: 0,
          entries: 0,
        };
        prev.creditAmount += tx.totalAmount;
        prev.entries += 1;
        map.set(key, prev);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.creditAmount - a.creditAmount);
  }, [filteredTx]);

  if (!permissions.canViewReports) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <h2 className="font-display text-lg font-semibold text-slate-900">
          Reports Access Restricted
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Your current Staff role does not include permission to view full financial analytics. Ask
          an Admin to enable report access in Settings.
        </p>
      </div>
    );
  }

  const periodLabel =
    mode === 'day'
      ? `Day: ${selectedDay}`
      : mode === 'month'
      ? `Month: ${selectedMonth}`
      : `${rangeStart || 'Start'} to ${rangeEnd || 'End'}`;

  const handleExportCSV = () => {
    const header = [
      'ID',
      'Date',
      'Type',
      'Product',
      'Quantity',
      'TotalAmount',
      'PaymentMethod',
      'Customer',
      'Notes',
    ].join(',');
    const rows = filteredTx.map((t) =>
      [
        t.id,
        t.dateISO,
        t.type,
        `"${(t.productName || '').replace(/"/g, '""')}"`,
        t.quantity ?? '',
        t.totalAmount,
        t.paymentMethod,
        `"${(t.customerName || '').replace(/"/g, '""')}"`,
        `"${(t.notes || '').replace(/"/g, '""')}"`,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `daybook-report-${mode}-${selectedDay}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleSendReportEmail = () => {
    const topProdText = topProducts[0]
      ? `${topProducts[0].productName} (${topProducts[0].unitsSold} units, ${formatCurrency(
          topProducts[0].revenue,
          currencySymbol
        )})`
      : 'None';
    const topCustText = topCustomers[0]
      ? `${topCustomers[0].customerName} (${formatCurrency(
          topCustomers[0].totalBought,
          currencySymbol
        )})`
      : 'None';

    const body = [
      `DayBook Operations Report (${periodLabel})`,
      `----------------------------------------`,
      `Total Sales: ${formatCurrency(metrics.sales, currencySymbol)} (${metrics.orderCount} orders)`,
      `Credit Issued: ${formatCurrency(metrics.creditIssued, currencySymbol)}`,
      `Credit Collected: ${formatCurrency(metrics.creditCollected, currencySymbol)}`,
      `Expenses: ${formatCurrency(metrics.expenses, currencySymbol)}`,
      `Net Operating Margin: ${formatCurrency(metrics.netOperating, currencySymbol)}`,
      ``,
      `Top Selling Product: ${topProdText}`,
      `Top Customer: ${topCustText}`,
      `Customers Granted Credit: ${creditRecipients.length}`,
    ].join('\n');

    onEmailReport(`DayBook Sales & Credit Report (${periodLabel})`, body);
  };

  const bestProduct = topProducts[0];
  const bestCustomer = topCustomers[0];

  return (
    <div className="space-y-6">
      {/* Period Selector Toolbar */}
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 lg:flex-row lg:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'day', label: 'Specific Day' },
                { id: 'month', label: 'Month' },
                { id: 'range', label: 'Date Range' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {mode === 'day' && (
            <div className="flex items-center gap-2">
              <label htmlFor="report-day-picker" className="sr-only">
                Choose report day
              </label>
              <input
                id="report-day-picker"
                type="date"
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSelectedDay(todayISO)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Today
              </button>
            </div>
          )}

          {mode === 'month' && (
            <div className="flex items-center gap-2">
              <label htmlFor="report-month-picker" className="sr-only">
                Choose report month
              </label>
              <input
                id="report-month-picker"
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          )}

          {mode === 'range' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Start date"
                value={rangeStart}
                onChange={(e) => setRangeStart(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                aria-label="End date"
                value={rangeEnd}
                onChange={(e) => setRangeEnd(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleSendReportEmail}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            Email Report
          </button>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="font-display text-base font-semibold text-slate-900">Sales in this period</h2>
          <p className="text-xs text-slate-500">Cancel a saved sale here, including sales from previous days. Cancelled entries remain visible for audit.</p>
        </div>
        {periodSales.length === 0 ? <p className="p-5 text-xs text-slate-500">No sales in this period.</p> : (
          <div className="divide-y divide-slate-100">
            {periodSales.map((tx) => (
              <div key={tx.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">{tx.productName || 'Sale'} · {tx.quantity || 0} units</div>
                  <div className="mt-0.5 text-xs text-slate-500">{tx.dateISO} · {tx.customerName || 'Walk-in'} · {tx.id}</div>
                  {tx.isVoided && <div className="mt-1 text-[11px] font-semibold text-red-700">Cancelled {tx.voidedAt ? `on ${new Date(tx.voidedAt).toLocaleString()}` : ''}{tx.voidedBy ? ` by ${tx.voidedBy}` : ''}</div>}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-semibold text-slate-900">{formatCurrency(tx.totalAmount, currencySymbol)}</span>
                  {tx.isVoided ? <span className="text-xs font-semibold text-red-700">Cancelled</span> : permissions.canManageSettings ? <button type="button" onClick={() => onCancelSale(tx)} className="rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">Cancel sale</button> : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Period Summary KPIs */}
      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">Period Sales</div>
          <div className="mt-1.5 font-mono text-base font-semibold text-slate-900 tabular-nums whitespace-nowrap sm:text-xl">
            {formatCurrency(metrics.sales, currencySymbol)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.orderCount} sales orders
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">Credit Issued</div>
          <div className="mt-1.5 font-mono text-base font-semibold text-amber-700 tabular-nums whitespace-nowrap sm:text-xl">
            {formatCurrency(metrics.creditIssued, currencySymbol)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {creditRecipients.length} {creditRecipients.length === 1 ? 'customer' : 'customers'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">Credit Collected</div>
          <div className="mt-1.5 font-mono text-base font-semibold text-emerald-700 tabular-nums whitespace-nowrap sm:text-xl">
            {formatCurrency(metrics.creditCollected, currencySymbol)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Repayments received</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">Expenses</div>
          <div className="mt-1.5 font-mono text-base font-semibold text-red-700 tabular-nums whitespace-nowrap sm:text-xl">
            {formatCurrency(metrics.expenses, currencySymbol)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Restocks: {formatCurrency(metrics.restocks, currencySymbol)}
          </div>
        </div>
        <div className="col-span-2 rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500">Sales Less Expenses</div>
          <div
            className={`mt-1.5 font-mono text-base font-semibold tabular-nums whitespace-nowrap sm:text-xl ${
              metrics.netOperating >= 0 ? 'text-teal-700' : 'text-red-700'
            }`}
          >
            {formatCurrency(metrics.netOperating, currencySymbol)}
          </div>
          <div className="mt-1 text-xs text-slate-500">{periodLabel}</div>
        </div>
      </section>

      {/* Main Chart + Key Spotlight Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Sales, Credit &amp; Expense Trend
              </h2>
              <p className="text-xs text-slate-500">{periodLabel}</p>
            </div>
            <TrendingUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <RevenueBarChart data={dailySeries} currencySymbol={currencySymbol} />
        </section>

        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Top Selling Product</span>
              <Package className="h-4 w-4 text-teal-700" aria-hidden="true" />
            </div>
            {bestProduct ? (
              <>
                <div className="mt-2 font-display text-base font-semibold text-slate-900">
                  {bestProduct.productName}
                </div>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 font-mono text-sm tabular-nums">
                  <span className="shrink-0 font-semibold text-teal-700 whitespace-nowrap">
                    {formatCurrency(bestProduct.revenue, currencySymbol)}
                  </span>
                  <span className="text-xs text-slate-600 whitespace-nowrap">
                    {bestProduct.unitsSold} packs/units · {bestProduct.orderCount}{' '}
                    {bestProduct.orderCount === 1 ? 'order' : 'orders'}
                  </span>
                </div>
              </>
            ) : (
              <p className="mt-2 text-xs text-slate-500">No product sales in this period.</p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Top Buying Customer</span>
              <Award className="h-4 w-4 text-amber-600" aria-hidden="true" />
            </div>
            {bestCustomer ? (
              <>
                <div className="mt-2 font-display text-base font-semibold text-slate-900">
                  {bestCustomer.customerName}
                </div>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 font-mono text-sm tabular-nums">
                  <span className="shrink-0 font-semibold text-slate-900 whitespace-nowrap">
                    {formatCurrency(bestCustomer.totalBought, currencySymbol)}
                  </span>
                  <span className="text-xs text-slate-600 whitespace-nowrap">
                    {bestCustomer.orderCount} {bestCustomer.orderCount === 1 ? 'order' : 'orders'} · Credit:{' '}
                    {formatCurrency(bestCustomer.creditTaken, currencySymbol)}
                  </span>
                </div>
              </>
            ) : (
              <p className="mt-2 text-xs text-slate-500">No customer orders in this period.</p>
            )}
          </div>
        </div>
      </div>

      {/* Product Analytics + Top Customers + Credit Recipients */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Product Sales Breakdown */}
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Product Sales Analytics
            </h2>
            <p className="text-xs text-slate-500">Ranked by revenue for {periodLabel}</p>
          </div>
          {topProducts.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No product sales recorded in this period.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {topProducts.map((item, index) => {
                const pct = metrics.sales > 0 ? Math.round((item.revenue / metrics.sales) * 100) : 0;
                return (
                  <div key={item.productId} className="px-5 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-slate-900">
                        {index + 1}. {item.productName}
                      </span>
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {formatCurrency(item.revenue, currencySymbol)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500 tabular-nums">
                      <span>
                        {item.unitsSold} units sold · {item.orderCount}{' '}
                        {item.orderCount === 1 ? 'order' : 'orders'}
                      </span>
                      <span>{pct}% of period sales</span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-teal-700"
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Customers & Credit Recipients */}
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Customer Purchases &amp; Credit Issued
              </h2>
              <p className="text-xs text-slate-500">
                Who bought the most and who received credit
              </p>
            </div>
            <Users className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>

          {topCustomers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No customer transactions in this period.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500">
                    <th className="px-5 py-3 whitespace-nowrap">Customer</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Orders</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Total Bought</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Credit Taken</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">Current Owed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {topCustomers.map((row) => {
                    const profile = customers.find((c) => c.id === row.customerId);
                    return (
                      <tr key={row.customerId} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-medium text-slate-900">
                          {row.customerName}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          {row.orderCount}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCurrency(row.totalBought, currencySymbol)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-amber-700 tabular-nums whitespace-nowrap">
                          {row.creditTaken > 0
                            ? formatCurrency(row.creditTaken, currencySymbol)
                            : '—'}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {profile
                            ? formatCurrency(profile.creditBalance, currencySymbol)
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
