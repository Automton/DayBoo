import type {
  BankAccount,
  Customer,
  HomeFilter,
  LoyaltyTier,
  Product,
  RolePermissions,
  StockMovement,
  Transaction,
  UserRole,
} from '../types';

export function getTodayISO(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCurrentMonthISO(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export interface CurrencyOption {
  code: string;
  symbol: string;
  label: string;
}

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { code: 'ETB', symbol: 'ETB ', label: 'ETB (Birr)' },
  { code: 'USD', symbol: '$', label: '$ (USD)' },
  { code: 'EUR', symbol: '€', label: '€ (EUR)' },
  { code: 'GBP', symbol: '£', label: '£ (GBP)' },
  { code: 'KES', symbol: 'KES ', label: 'KES (Shilling)' },
  { code: 'AED', symbol: 'AED ', label: 'AED (Dirham)' },
];

export function resolveCurrencyOption(symbolOrCode: string): CurrencyOption {
  return (
    CURRENCY_OPTIONS.find(
      (c) => c.symbol === symbolOrCode || c.code === symbolOrCode
    ) || CURRENCY_OPTIONS[0]
  );
}

export function formatCurrency(amount: number, symbol: string = 'ETB '): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function formatShortTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function calculateTotalBalance(accounts: BankAccount[]): number {
  return accounts.reduce((sum, acc) => sum + Number(acc.balance || 0), 0);
}

export function calculateTotalIndividualPieces(product: Product): number {
  return Math.max(0, product.stockQty) * Math.max(1, product.unitsPerPack || 1);
}

export function getStockStatus(product: Product): 'out' | 'low' | 'healthy' {
  if (product.stockQty <= 0) return 'out';
  if (product.stockQty <= product.reorderLevel) return 'low';
  return 'healthy';
}

export function calculateLoyaltyTier(points: number): LoyaltyTier {
  if (points >= 2500) return 'Platinum';
  if (points >= 1000) return 'Gold';
  if (points >= 350) return 'Silver';
  return 'Bronze';
}

export function calculatePointsEarned(amount: number): number {
  if (amount <= 0) return 0;
  return Math.floor(amount / 25);
}

export function canIssueCredit(
  customer: Customer,
  requestedAmount: number
): { allowed: boolean; remaining: number; projectedBalance: number; reason?: string } {
  const projectedBalance = customer.creditBalance + requestedAmount;
  const remaining = customer.creditLimit - customer.creditBalance;
  if (requestedAmount <= 0) {
    return { allowed: false, remaining, projectedBalance, reason: 'Amount must be greater than zero.' };
  }
  if (projectedBalance > customer.creditLimit) {
    return {
      allowed: false,
      remaining,
      projectedBalance,
      reason: `Exceeds ${customer.name}'s credit limit (${customer.creditLimit.toFixed(2)}). Available credit: ${Math.max(0, remaining).toFixed(2)}.`,
    };
  }
  return { allowed: true, remaining: customer.creditLimit - projectedBalance, projectedBalance };
}

export function filterHomeTransactions(
  transactions: Transaction[],
  todayISO: string,
  filter: HomeFilter
): Transaction[] {
  const todayList = transactions
    .filter((tx) => !tx.isVoided && tx.dateISO === todayISO)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  if (filter === 'all') return todayList;
  if (filter === 'sale') return todayList.filter((tx) => tx.type === 'sale');
  if (filter === 'expense') return todayList.filter((tx) => tx.type === 'expense');
  if (filter === 'credit') {
    return todayList.filter(
      (tx) => tx.paymentMethod === 'credit' || tx.type === 'credit_payment'
    );
  }
  return todayList;
}

export interface TodaySummary {
  salesTotal: number;
  cashAndBankSales: number;
  creditIssued: number;
  creditCollected: number;
  expensesTotal: number;
  restockSpend: number;
  netCashflow: number;
  transactionCount: number;
}

export function computeTodaySummary(transactions: Transaction[], todayISO: string): TodaySummary {
  const todayTx = transactions.filter((tx) => !tx.isVoided && tx.dateISO === todayISO);
  let salesTotal = 0;
  let cashAndBankSales = 0;
  let creditIssued = 0;
  let creditCollected = 0;
  let expensesTotal = 0;
  let restockSpend = 0;

  for (const tx of todayTx) {
    if (tx.type === 'sale') {
      salesTotal += tx.totalAmount;
      if (tx.paymentMethod === 'credit') {
        creditIssued += tx.totalAmount;
      } else {
        cashAndBankSales += tx.totalAmount;
      }
    } else if (tx.type === 'credit_payment') {
      creditCollected += tx.totalAmount;
    } else if (tx.type === 'expense') {
      expensesTotal += tx.totalAmount;
    } else if (tx.type === 'restock') {
      restockSpend += tx.totalAmount;
    }
  }

  return {
    salesTotal,
    cashAndBankSales,
    creditIssued,
    creditCollected,
    expensesTotal,
    restockSpend,
    netCashflow: cashAndBankSales + creditCollected - expensesTotal - restockSpend,
    transactionCount: todayTx.length,
  };
}

export type ReportPeriodMode = 'day' | 'month' | 'range';

export function filterTransactionsByPeriod(
  transactions: Transaction[],
  mode: ReportPeriodMode,
  selectedDay: string,
  selectedMonth: string,
  rangeStart?: string,
  rangeEnd?: string
): Transaction[] {
  return transactions.filter((tx) => {
    if (tx.isVoided) return false;
    if (mode === 'day') return tx.dateISO === selectedDay;
    if (mode === 'month') return tx.dateISO.startsWith(selectedMonth);
    if (mode === 'range') {
      if (rangeStart && tx.dateISO < rangeStart) return false;
      if (rangeEnd && tx.dateISO > rangeEnd) return false;
      return true;
    }
    return true;
  });
}

export interface ProductSalesAggregate {
  productId: string;
  productName: string;
  unitsSold: number;
  revenue: number;
  orderCount: number;
}

export function getTopSellingProducts(transactions: Transaction[]): ProductSalesAggregate[] {
  const map = new Map<string, ProductSalesAggregate>();
  for (const tx of transactions) {
    if (tx.isVoided || tx.type !== 'sale' || !tx.productId || !tx.productName) continue;
    const prev = map.get(tx.productId) || {
      productId: tx.productId,
      productName: tx.productName,
      unitsSold: 0,
      revenue: 0,
      orderCount: 0,
    };
    prev.unitsSold += tx.quantity || 0;
    prev.revenue += tx.totalAmount;
    prev.orderCount += 1;
    map.set(tx.productId, prev);
  }
  return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
}

export interface CustomerPurchaseAggregate {
  customerId: string;
  customerName: string;
  totalBought: number;
  creditTaken: number;
  orderCount: number;
}

export function getTopCustomers(transactions: Transaction[]): CustomerPurchaseAggregate[] {
  const map = new Map<string, CustomerPurchaseAggregate>();
  for (const tx of transactions) {
    if (tx.isVoided || tx.type !== 'sale' || !tx.customerId || !tx.customerName) continue;
    const prev = map.get(tx.customerId) || {
      customerId: tx.customerId,
      customerName: tx.customerName,
      totalBought: 0,
      creditTaken: 0,
      orderCount: 0,
    };
    prev.totalBought += tx.totalAmount;
    if (tx.paymentMethod === 'credit') {
      prev.creditTaken += tx.totalAmount;
    }
    prev.orderCount += 1;
    map.set(tx.customerId, prev);
  }
  return Array.from(map.values()).sort((a, b) => b.totalBought - a.totalBought);
}

export interface DailySeriesPoint {
  dateISO: string;
  label: string;
  sales: number;
  creditSales: number;
  expenses: number;
}

export function getDailySeries(transactions: Transaction[]): DailySeriesPoint[] {
  const map = new Map<string, DailySeriesPoint>();
  for (const tx of transactions) {
    if (tx.isVoided) continue;
    const existing = map.get(tx.dateISO) || {
      dateISO: tx.dateISO,
      label: tx.dateISO.slice(5), // MM-DD
      sales: 0,
      creditSales: 0,
      expenses: 0,
    };
    if (tx.type === 'sale') {
      existing.sales += tx.totalAmount;
      if (tx.paymentMethod === 'credit') {
        existing.creditSales += tx.totalAmount;
      }
    } else if (tx.type === 'expense') {
      existing.expenses += tx.totalAmount;
    }
    map.set(tx.dateISO, existing);
  }
  return Array.from(map.values()).sort((a, b) => a.dateISO.localeCompare(b.dateISO));
}

export interface ProductConcentrationSlice {
  productId: string;
  name: string;
  category: string;
  stockQty: number;
  stockValue: number;
  percentage: number;
  color: string;
}

const SLICE_PALETTE = [
  '#0f766e',
  '#1d4ed8',
  '#0369a1',
  '#b45309',
  '#4f46e5',
  '#334155',
  '#059669',
  '#9333ea',
];

export function getProductConcentration(
  products: Product[],
  mode: 'quantity' | 'value' = 'quantity'
): ProductConcentrationSlice[] {
  const total = products.reduce((sum, p) => {
    const metric = mode === 'value' ? p.stockQty * p.sellPrice : p.stockQty;
    return sum + Math.max(0, metric);
  }, 0);

  if (total === 0) return [];

  return products
    .map((p, index) => {
      const metric = mode === 'value' ? p.stockQty * p.sellPrice : p.stockQty;
      return {
        productId: p.id,
        name: p.name,
        category: p.category,
        stockQty: p.stockQty,
        stockValue: p.stockQty * p.sellPrice,
        percentage: Math.round((Math.max(0, metric) / total) * 1000) / 10,
        color: SLICE_PALETTE[index % SLICE_PALETTE.length],
      };
    })
    .filter((s) => s.percentage > 0)
    .sort((a, b) => b.percentage - a.percentage);
}

export function filterStockMovementsByDay(
  movements: StockMovement[],
  selectedDay: string | null,
  direction: 'all' | 'in' | 'out' = 'all'
): StockMovement[] {
  return movements
    .filter((m) => {
      if (selectedDay && m.dateISO !== selectedDay) return false;
      if (direction !== 'all' && m.direction !== direction) return false;
      return true;
    })
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

export function getCustomerMonthlyTrends(
  transactions: Transaction[],
  customerId: string
): Array<{ month: string; total: number; credit: number }> {
  const map = new Map<string, { month: string; total: number; credit: number }>();
  for (const tx of transactions) {
    if (tx.isVoided || tx.customerId !== customerId || tx.type !== 'sale') continue;
    const month = tx.dateISO.slice(0, 7);
    const prev = map.get(month) || { month, total: 0, credit: 0 };
    prev.total += tx.totalAmount;
    if (tx.paymentMethod === 'credit') {
      prev.credit += tx.totalAmount;
    }
    map.set(month, prev);
  }
  return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
}

export function getDefaultPermissionsForRole(role: UserRole): RolePermissions {
  if (role === 'admin') {
    return {
      canViewBalanceDissection: true,
      canRecordSales: true,
      canRecordRestock: true,
      canRecordExpense: true,
      canManageCreditLimits: true,
      canManageProducts: true,
      canViewReports: true,
      canManageSettings: true,
    };
  }
  if (role === 'manager') {
    return {
      canViewBalanceDissection: true,
      canRecordSales: true,
      canRecordRestock: true,
      canRecordExpense: true,
      canManageCreditLimits: true,
      canManageProducts: true,
      canViewReports: true,
      canManageSettings: false,
    };
  }
  return {
    canViewBalanceDissection: false,
    canRecordSales: true,
    canRecordRestock: false,
    canRecordExpense: true,
    canManageCreditLimits: false,
    canManageProducts: false,
    canViewReports: false,
    canManageSettings: false,
  };
}

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) {
    return match[1];
  }
  return trimmed;
}

export function hashPasscode(raw: string): string {
  const input = raw.trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) * 31);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `dbk_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function verifyUserPasscode(
  users: Array<{ email: string; name: string; active: boolean; passcodeHash?: string }>,
  identifier: string,
  passcode: string
): { index: number; error?: string } {
  const idLower = identifier.trim().toLowerCase();
  const rawPass = passcode.trim();
  if (!idLower || !rawPass) {
    return { index: -1, error: 'Enter both your email (or name) and store password.' };
  }
  const idx = users.findIndex(
    (u) =>
      u.email.toLowerCase() === idLower ||
      u.name.trim().toLowerCase() === idLower
  );
  if (idx === -1) {
    return { index: -1, error: 'No matching store account was found.' };
  }
  const user = users[idx];
  if (!user.active) {
    return { index: -1, error: 'This store account is currently deactivated.' };
  }
  if (!user.passcodeHash) {
    return {
      index: -1,
      error: 'No local password is set for this account. Sign in with Google or ask Admin to set a password.',
    };
  }
  if (user.passcodeHash !== hashPasscode(rawPass)) {
    return { index: -1, error: 'Incorrect password. Please check your password and try again.' };
  }
  return { index: idx };
}

export function resolveRestoredUser<
  T extends { id: string; email: string; active: boolean }
>(users: T[], savedUserIdOrEmail: string | null | undefined): T | null {
  if (!savedUserIdOrEmail) return null;
  const target = savedUserIdOrEmail.trim().toLowerCase();
  if (!target) return null;
  const found = users.find(
    (u) => u.active && (u.id.toLowerCase() === target || u.email.toLowerCase() === target)
  );
  return found || null;
}

