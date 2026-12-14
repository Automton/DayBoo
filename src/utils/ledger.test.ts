import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLoyaltyTier,
  calculatePointsEarned,
  calculateTotalBalance,
  calculateTotalIndividualPieces,
  canIssueCredit,
  computeTodaySummary,
  extractSpreadsheetId,
  filterHomeTransactions,
  filterStockMovementsByDay,
  filterTransactionsByPeriod,
  formatCurrency,
  getDefaultPermissionsForRole,
  getProductConcentration,
  getStockStatus,
  getTopCustomers,
  getTopSellingProducts,
  hashPasscode,
  resolveCurrencyOption,
  resolveRestoredUser,
  verifyUserPasscode,
} from './ledger';
import type { BankAccount, Customer, Product, StockMovement, Transaction } from '../types';

test('calculates total balance across multiple bank and cash accounts', () => {
  const accounts: BankAccount[] = [
    {
      id: 'b1',
      name: 'Main Checking',
      institution: 'Commercial Bank',
      type: 'bank',
      accountNumberMasked: '••4821',
      balance: 14250.5,
      updatedAt: '2026-12-14T08:00:00Z',
    },
    {
      id: 'b2',
      name: 'Cash Drawer',
      institution: 'Store Register',
      type: 'cash',
      accountNumberMasked: 'Drawer 1',
      balance: 1840.25,
      updatedAt: '2026-12-14T08:00:00Z',
    },
  ];
  assert.equal(calculateTotalBalance(accounts), 16090.75);
});

test('calculates total individual pieces for bulk comforter packs', () => {
  const comforterPack: Product = {
    id: 'p1',
    sku: 'CMF-12',
    name: 'Queen Quilted Comforter Bulk Pack',
    category: 'Comforters',
    unitType: 'Pack',
    unitsPerPack: 12,
    packSpec: '8-15 pcs/pack (std 12)',
    costPrice: 180,
    sellPrice: 260,
    stockQty: 15,
    reorderLevel: 5,
    updatedAt: '2026-12-14T08:00:00Z',
  };
  assert.equal(calculateTotalIndividualPieces(comforterPack), 180);
  assert.equal(getStockStatus(comforterPack), 'healthy');
  assert.equal(getStockStatus({ ...comforterPack, stockQty: 4 }), 'low');
  assert.equal(getStockStatus({ ...comforterPack, stockQty: 0 }), 'out');
});

test('enforces customer credit limit and computes loyalty tier', () => {
  const customer: Customer = {
    id: 'c1',
    name: 'Selamawit Textiles',
    email: 'buyer@selamawit.example',
    phone: '+1-555-0101',
    creditLimit: 5000,
    creditBalance: 4200,
    loyaltyPoints: 1250,
    loyaltyTier: 'Gold',
    totalSpent: 31250,
    orderCount: 18,
    lastOrderDate: '2026-12-13',
  };

  const allowedResult = canIssueCredit(customer, 750);
  assert.equal(allowedResult.allowed, true);
  assert.equal(allowedResult.projectedBalance, 4950);

  const deniedResult = canIssueCredit(customer, 900);
  assert.equal(deniedResult.allowed, false);
  assert.equal(deniedResult.remaining, 800);

  assert.equal(calculateLoyaltyTier(200), 'Bronze');
  assert.equal(calculateLoyaltyTier(400), 'Silver');
  assert.equal(calculateLoyaltyTier(1200), 'Gold');
  assert.equal(calculateLoyaltyTier(2600), 'Platinum');
  assert.equal(calculatePointsEarned(260), 10);
});

test('filters home transactions strictly to today and computes daily summary', () => {
  const txs: Transaction[] = [
    {
      id: 't1',
      timestamp: '2026-12-14T09:10:00Z',
      dateISO: '2026-12-14',
      type: 'sale',
      productId: 'p1',
      productName: 'Comforter Pack',
      quantity: 2,
      unitPrice: 260,
      totalAmount: 520,
      paymentMethod: 'bank',
      notes: 'Paid transfer',
      recordedBy: 'Admin',
    },
    {
      id: 't2',
      timestamp: '2026-12-14T10:15:00Z',
      dateISO: '2026-12-14',
      type: 'sale',
      productId: 'p2',
      productName: 'Sheet Set',
      quantity: 5,
      unitPrice: 60,
      totalAmount: 300,
      paymentMethod: 'credit',
      customerId: 'c1',
      customerName: 'Selamawit',
      notes: 'Net 15 credit',
      recordedBy: 'Admin',
    },
    {
      id: 't3',
      timestamp: '2026-12-14T11:00:00Z',
      dateISO: '2026-12-14',
      type: 'expense',
      totalAmount: 85,
      paymentMethod: 'cash',
      notes: 'Delivery fuel',
      recordedBy: 'Admin',
    },
    {
      id: 't4',
      timestamp: '2026-12-13T16:00:00Z',
      dateISO: '2026-12-13',
      type: 'sale',
      totalAmount: 999,
      paymentMethod: 'cash',
      notes: 'Yesterday sale should not appear on Home',
      recordedBy: 'Admin',
    },
  ];

  assert.equal(filterHomeTransactions(txs, '2026-12-14', 'all').length, 3);
  assert.equal(filterHomeTransactions(txs, '2026-12-14', 'sale').length, 2);
  assert.equal(filterHomeTransactions(txs, '2026-12-14', 'expense').length, 1);
  assert.equal(filterHomeTransactions(txs, '2026-12-14', 'credit').length, 1);

  const summary = computeTodaySummary(txs, '2026-12-14');
  assert.equal(summary.salesTotal, 820);
  assert.equal(summary.cashAndBankSales, 520);
  assert.equal(summary.creditIssued, 300);
  assert.equal(summary.expensesTotal, 85);
  assert.equal(summary.netCashflow, 435);
});

test('aggregates reports by day/month and computes product concentration', () => {
  const txs: Transaction[] = [
    {
      id: 't1',
      timestamp: '2026-12-14T09:10:00Z',
      dateISO: '2026-12-14',
      type: 'sale',
      productId: 'p1',
      productName: 'Comforter Pack',
      quantity: 3,
      unitPrice: 260,
      totalAmount: 780,
      paymentMethod: 'bank',
      customerId: 'c1',
      customerName: 'Alpha Hotel',
      notes: '',
      recordedBy: 'Admin',
    },
    {
      id: 't2',
      timestamp: '2026-12-10T09:10:00Z',
      dateISO: '2026-12-10',
      type: 'sale',
      productId: 'p2',
      productName: 'Pillow Pack',
      quantity: 4,
      unitPrice: 100,
      totalAmount: 400,
      paymentMethod: 'credit',
      customerId: 'c2',
      customerName: 'Beta Suites',
      notes: '',
      recordedBy: 'Admin',
    },
  ];

  assert.equal(filterTransactionsByPeriod(txs, 'day', '2026-12-14', '2026-12').length, 1);
  assert.equal(filterTransactionsByPeriod(txs, 'month', '2026-12-14', '2026-12').length, 2);

  const topProducts = getTopSellingProducts(txs);
  assert.equal(topProducts[0].productId, 'p1');
  assert.equal(topProducts[0].revenue, 780);

  const topCustomers = getTopCustomers(txs);
  assert.equal(topCustomers[0].customerId, 'c1');
  assert.equal(topCustomers[1].creditTaken, 400);

  const products: Product[] = [
    {
      id: 'p1',
      sku: 'A',
      name: 'Comforter',
      category: 'Bedding',
      unitType: 'Pack',
      unitsPerPack: 10,
      costPrice: 100,
      sellPrice: 200,
      stockQty: 30,
      reorderLevel: 5,
      updatedAt: '',
    },
    {
      id: 'p2',
      sku: 'B',
      name: 'Sheets',
      category: 'Bedding',
      unitType: 'Pack',
      unitsPerPack: 10,
      costPrice: 50,
      sellPrice: 100,
      stockQty: 10,
      reorderLevel: 5,
      updatedAt: '',
    },
  ];

  const conc = getProductConcentration(products, 'quantity');
  assert.equal(conc[0].percentage, 75);
  assert.equal(conc[1].percentage, 25);
});

test('filters stock movements by day and checks staff vs admin permissions', () => {
  const movements: StockMovement[] = [
    {
      id: 'm1',
      timestamp: '2026-12-14T09:00:00Z',
      dateISO: '2026-12-14',
      productId: 'p1',
      productName: 'Comforter',
      unitType: 'Pack',
      unitsPerPack: 12,
      direction: 'out',
      quantity: 2,
      reason: 'Sale',
      referenceId: 't1',
      recordedBy: 'Admin',
    },
    {
      id: 'm2',
      timestamp: '2026-12-12T09:00:00Z',
      dateISO: '2026-12-12',
      productId: 'p1',
      productName: 'Comforter',
      unitType: 'Pack',
      unitsPerPack: 12,
      direction: 'in',
      quantity: 10,
      reason: 'Restock',
      referenceId: 't0',
      recordedBy: 'Admin',
    },
  ];

  assert.equal(filterStockMovementsByDay(movements, '2026-12-14', 'all').length, 1);
  assert.equal(filterStockMovementsByDay(movements, null, 'in').length, 1);

  const adminPerms = getDefaultPermissionsForRole('admin');
  const staffPerms = getDefaultPermissionsForRole('staff');
  assert.equal(adminPerms.canManageSettings, true);
  assert.equal(staffPerms.canManageSettings, false);
  assert.equal(staffPerms.canRecordSales, true);
});

test('extracts spreadsheet ID from URL or raw ID and verifies user passcodes', () => {
  assert.equal(
    extractSpreadsheetId(
      'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'
    ),
    '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
  );
  assert.equal(extractSpreadsheetId('  my-sheet-123  '), 'my-sheet-123');

  const users = [
    {
      email: 'owner@daybook.example',
      name: 'Owner',
      active: true,
      passcodeHash: hashPasscode('secret123'),
    },
    {
      email: 'locked@daybook.example',
      name: 'Locked Staff',
      active: false,
      passcodeHash: hashPasscode('pass'),
    },
  ];

  assert.equal(verifyUserPasscode(users, 'owner@daybook.example', 'secret123').index, 0);
  assert.equal(verifyUserPasscode(users, 'owner@daybook.example', 'wrong').index, -1);
  assert.match(
    verifyUserPasscode(users, 'locked@daybook.example', 'pass').error || '',
    /deactivated/i
  );
});

test('formats ETB and USD currencies and resolves currency presets', () => {
  assert.equal(formatCurrency(42145.5), 'ETB 42,145.50');
  assert.equal(formatCurrency(-145, 'ETB '), '-ETB 145.00');
  assert.equal(formatCurrency(1200, '$'), '$1,200.00');
  assert.equal(resolveCurrencyOption('ETB ').code, 'ETB');
  assert.equal(resolveCurrencyOption('$').code, 'USD');
});

test('restores active saved session user and ignores deactivated or unknown users', () => {
  const users = [
    { id: 'u1', email: 'owner@daybook.example', active: true },
    { id: 'u2', email: 'cashier@daybook.example', active: false },
  ];
  assert.equal(resolveRestoredUser(users, 'u1')?.email, 'owner@daybook.example');
  assert.equal(resolveRestoredUser(users, 'OWNER@daybook.example')?.id, 'u1');
  assert.equal(resolveRestoredUser(users, 'u2'), null);
  assert.equal(resolveRestoredUser(users, 'missing'), null);
});

