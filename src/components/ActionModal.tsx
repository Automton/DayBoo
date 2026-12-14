import React, { useEffect, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import type {
  BankAccount,
  Customer,
  PaymentMethod,
  Product,
  RolePermissions,
  TransactionType,
} from '../types';
import { canIssueCredit, formatCurrency } from '../utils/ledger';

export interface ActionSubmission {
  type: TransactionType;
  productId?: string;
  quantity?: number;
  unitPrice?: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  bankAccountId?: string;
  customerId?: string;
  expenseCategory?: string;
  notes: string;
}

interface ActionModalProps {
  open: boolean;
  initialType: TransactionType;
  initialProductId?: string;
  initialCustomerId?: string;
  products: Product[];
  customers: Customer[];
  bankAccounts: BankAccount[];
  currencySymbol: string;
  permissions: RolePermissions;
  onClose: () => void;
  onSubmit: (payload: ActionSubmission) => void;
}

const EXPENSE_CATEGORIES = [
  'Logistics & Delivery',
  'Warehouse Utilities',
  'Staff & Wages',
  'Packaging & Supplies',
  'Rent & Maintenance',
  'Marketing & Admin',
  'Other',
];

export const ActionModal: React.FC<ActionModalProps> = ({
  open,
  initialType,
  initialProductId,
  initialCustomerId,
  products,
  customers,
  bankAccounts,
  currencySymbol,
  permissions,
  onClose,
  onSubmit,
}) => {
  const [txType, setTxType] = useState<TransactionType>(initialType);
  const [productId, setProductId] = useState<string>('');
  const [quantity, setQuantity] = useState<string>('1');
  const [unitPrice, setUnitPrice] = useState<string>('0');
  const [totalAmount, setTotalAmount] = useState<string>('0');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank');
  const [bankAccountId, setBankAccountId] = useState<string>('');
  const [customerId, setCustomerId] = useState<string>('');
  const [expenseCategory, setExpenseCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [notes, setNotes] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTxType(initialType);
    setError(null);
    setNotes('');

    const defaultProd =
      products.find((p) => p.id === initialProductId) || products[0];
    setProductId(defaultProd?.id || '');
    setQuantity('1');

    if (initialType === 'sale' && defaultProd) {
      setUnitPrice(String(defaultProd.sellPrice));
      setTotalAmount(String(defaultProd.sellPrice));
    } else if (initialType === 'restock' && defaultProd) {
      setUnitPrice(String(defaultProd.costPrice));
      setTotalAmount(String(defaultProd.costPrice));
    } else {
      setUnitPrice('0');
      setTotalAmount('');
    }

    const defaultAcc = bankAccounts[0]?.id || '';
    setBankAccountId(defaultAcc);
    setPaymentMethod(initialType === 'expense' ? 'cash' : 'bank');

    if (initialCustomerId) {
      setCustomerId(initialCustomerId);
    } else if (initialType === 'credit_payment') {
      const withDebt = customers.find((c) => c.creditBalance > 0) || customers[0];
      setCustomerId(withDebt?.id || '');
      if (withDebt && withDebt.creditBalance > 0) {
        setTotalAmount(String(withDebt.creditBalance));
      }
    } else {
      setCustomerId(customers[0]?.id || '');
    }
  }, [open, initialType, initialProductId, initialCustomerId, products, customers, bankAccounts]);

  if (!open) return null;

  const selectedProduct = products.find((p) => p.id === productId);
  const selectedCustomer = customers.find((c) => c.id === customerId);

  const handleTypeSwitch = (nextType: TransactionType) => {
    setTxType(nextType);
    setError(null);
    if (nextType === 'sale' && selectedProduct) {
      const q = Number(quantity) || 1;
      setUnitPrice(String(selectedProduct.sellPrice));
      setTotalAmount(String(selectedProduct.sellPrice * q));
      if (paymentMethod === 'credit' && !customerId && customers[0]) {
        setCustomerId(customers[0].id);
      }
    } else if (nextType === 'restock' && selectedProduct) {
      const q = Number(quantity) || 1;
      setUnitPrice(String(selectedProduct.costPrice));
      setTotalAmount(String(selectedProduct.costPrice * q));
      if (paymentMethod === 'credit') setPaymentMethod('bank');
    } else if (nextType === 'expense') {
      setPaymentMethod('cash');
      setTotalAmount('');
    } else if (nextType === 'credit_payment') {
      setPaymentMethod('bank');
      const withDebt = customers.find((c) => c.creditBalance > 0) || customers[0];
      setCustomerId(withDebt?.id || '');
      setTotalAmount(withDebt ? String(withDebt.creditBalance) : '');
    }
  };

  const handleProductChange = (nextProdId: string) => {
    setProductId(nextProdId);
    const prod = products.find((p) => p.id === nextProdId);
    if (prod) {
      const price = txType === 'restock' ? prod.costPrice : prod.sellPrice;
      const q = Number(quantity) || 1;
      setUnitPrice(String(price));
      setTotalAmount(String(price * q));
    }
  };

  const handleQtyOrPriceChange = (nextQty: string, nextPrice: string) => {
    setQuantity(nextQty);
    setUnitPrice(nextPrice);
    const q = Number(nextQty);
    const p = Number(nextPrice);
    if (!Number.isNaN(q) && !Number.isNaN(p) && q > 0 && p >= 0) {
      setTotalAmount(String(Math.round(q * p * 100) / 100));
    }
  };

  const parsedAmount = Number(totalAmount) || 0;
  const creditCheck =
    txType === 'sale' && paymentMethod === 'credit' && selectedCustomer
      ? canIssueCredit(selectedCustomer, parsedAmount)
      : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (txType === 'sale') {
      if (!selectedProduct) {
        setError('Please select a product.');
        return;
      }
      const qty = Number(quantity);
      if (!qty || qty <= 0) {
        setError('Quantity must be greater than zero.');
        return;
      }
      if (qty > selectedProduct.stockQty) {
        setError(
          `Insufficient stock: only ${selectedProduct.stockQty} ${selectedProduct.unitType.toLowerCase()}(s) remaining.`
        );
        return;
      }
      if (parsedAmount <= 0) {
        setError('Sale total must be greater than zero.');
        return;
      }
      if (paymentMethod === 'credit') {
        if (!selectedCustomer) {
          setError('Please select a customer for credit sales.');
          return;
        }
        const check = canIssueCredit(selectedCustomer, parsedAmount);
        if (!check.allowed) {
          setError(check.reason || 'Credit limit exceeded.');
          return;
        }
      } else if (!bankAccountId) {
        setError('Please select a bank or cash account.');
        return;
      }

      onSubmit({
        type: 'sale',
        productId: selectedProduct.id,
        quantity: qty,
        unitPrice: Number(unitPrice) || selectedProduct.sellPrice,
        totalAmount: parsedAmount,
        paymentMethod,
        bankAccountId: paymentMethod === 'credit' ? undefined : bankAccountId,
        customerId: selectedCustomer?.id,
        notes: notes.trim(),
      });
      return;
    }

    if (txType === 'restock') {
      if (!selectedProduct) {
        setError('Please select a product to restock.');
        return;
      }
      const qty = Number(quantity);
      if (!qty || qty <= 0) {
        setError('Restock quantity must be greater than zero.');
        return;
      }
      onSubmit({
        type: 'restock',
        productId: selectedProduct.id,
        quantity: qty,
        unitPrice: Number(unitPrice) || selectedProduct.costPrice,
        totalAmount: parsedAmount,
        paymentMethod: paymentMethod === 'credit' ? 'bank' : paymentMethod,
        bankAccountId: parsedAmount > 0 ? bankAccountId : undefined,
        notes: notes.trim() || `Restocked ${qty} ${selectedProduct.unitType}(s)`,
      });
      return;
    }

    if (txType === 'expense') {
      if (parsedAmount <= 0) {
        setError('Expense amount must be greater than zero.');
        return;
      }
      if (!bankAccountId) {
        setError('Select the account used to pay this expense.');
        return;
      }
      onSubmit({
        type: 'expense',
        totalAmount: parsedAmount,
        paymentMethod: paymentMethod === 'credit' ? 'cash' : paymentMethod,
        bankAccountId,
        expenseCategory,
        notes: notes.trim() || expenseCategory,
      });
      return;
    }

    if (txType === 'credit_payment') {
      if (!selectedCustomer) {
        setError('Please select a customer.');
        return;
      }
      if (parsedAmount <= 0) {
        setError('Repayment amount must be greater than zero.');
        return;
      }
      if (!bankAccountId) {
        setError('Select the receiving bank or cash account.');
        return;
      }
      onSubmit({
        type: 'credit_payment',
        totalAmount: parsedAmount,
        paymentMethod: paymentMethod === 'credit' ? 'bank' : paymentMethod,
        bankAccountId,
        customerId: selectedCustomer.id,
        notes: notes.trim() || `Credit repayment from ${selectedCustomer.name}`,
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="action-modal-title"
    >
      <div className="flex max-h-[86dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-6">
          <h2 id="action-modal-title" className="font-display text-lg font-semibold text-slate-900">
            Record Today&apos;s Action
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close action form"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Action Type Switcher */}
        <div className="shrink-0 border-b border-slate-100 px-5 py-3 sm:px-6">
          <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'sale', label: 'Sale', allowed: permissions.canRecordSales },
                { id: 'restock', label: 'Restock', allowed: permissions.canRecordRestock },
                { id: 'expense', label: 'Expense', allowed: permissions.canRecordExpense },
                { id: 'credit_payment', label: 'Credit Pay', allowed: permissions.canRecordSales },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!item.allowed}
                onClick={() => handleTypeSwitch(item.id)}
                className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  txType === item.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 disabled:opacity-40'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4 sm:px-6">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {(txType === 'sale' || txType === 'restock') && (
              <>
                <div>
                  <label htmlFor="action-product" className="block text-xs font-medium text-slate-700">
                    Product
                  </label>
                  {products.length === 0 ? (
                    <p className="mt-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      No products in your catalog yet. Add a product under Inventory first.
                    </p>
                  ) : (
                    <select
                      id="action-product"
                      value={productId}
                      onChange={(e) => handleProductChange(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.stockQty} {p.unitType}s · {p.unitsPerPack} pcs/unit)
                        </option>
                      ))}
                    </select>
                  )}
                {selectedProduct && (
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    SKU {selectedProduct.sku} · {selectedProduct.unitsPerPack} items per{' '}
                    {selectedProduct.unitType.toLowerCase()} · In stock: {selectedProduct.stockQty}{' '}
                    {selectedProduct.unitType.toLowerCase()}s (
                    {selectedProduct.stockQty * selectedProduct.unitsPerPack} total pieces)
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="action-qty" className="block text-xs font-medium text-slate-700">
                    Quantity ({selectedProduct?.unitType || 'Units'})
                  </label>
                  <input
                    id="action-qty"
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={quantity}
                    onChange={(e) => handleQtyOrPriceChange(e.target.value, unitPrice)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="action-unit-price" className="block text-xs font-medium text-slate-700">
                    {txType === 'restock' ? 'Cost' : 'Price'} per {selectedProduct?.unitType || 'Unit'} ({currencySymbol.trim()})
                  </label>
                  <input
                    id="action-unit-price"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={unitPrice}
                    onChange={(e) => handleQtyOrPriceChange(quantity, e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                  />
                </div>
              </div>
            </>
          )}

          {txType === 'expense' && (
            <div>
              <label htmlFor="expense-cat" className="block text-xs font-medium text-slate-700">
                Expense Category
              </label>
              <select
                id="expense-cat"
                value={expenseCategory}
                onChange={(e) => setExpenseCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(txType === 'sale' || txType === 'credit_payment') && (
            <div>
              <label htmlFor="action-customer" className="block text-xs font-medium text-slate-700">
                Customer {txType === 'sale' && paymentMethod !== 'credit' ? '(Recommended for Loyalty)' : '(Required)'}
              </label>
              <select
                id="action-customer"
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  if (txType === 'credit_payment') {
                    const cust = customers.find((c) => c.id === e.target.value);
                    if (cust) setTotalAmount(String(cust.creditBalance));
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                {txType === 'sale' && paymentMethod !== 'credit' && (
                  <option value="">Walk-in Customer</option>
                )}
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — Credit owed: {formatCurrency(c.creditBalance, currencySymbol)} / Limit:{' '}
                    {formatCurrency(c.creditLimit, currencySymbol)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Payment Method */}
          <div>
            <span className="block text-xs font-medium text-slate-700">Payment Method</span>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(['bank', 'cash', 'credit'] as PaymentMethod[])
                .filter((m) => (txType === 'sale' ? true : m !== 'credit'))
                .map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium capitalize transition-colors ${
                      paymentMethod === method
                        ? 'border-teal-700 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {method === 'bank' ? 'Bank Transfer' : method === 'cash' ? 'Cash' : 'On Credit'}
                  </button>
                ))}
            </div>
          </div>

          {paymentMethod !== 'credit' && (
            <div>
              <label htmlFor="action-bank" className="block text-xs font-medium text-slate-700">
                {txType === 'expense' || txType === 'restock'
                  ? 'Deduct From Account'
                  : 'Deposit Into Account'}
              </label>
              <select
                id="action-bank"
                value={bankAccountId}
                onChange={(e) => setBankAccountId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                {bankAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.institution})
                    {permissions.canViewBalanceDissection
                      ? ` — ${formatCurrency(acc.balance, currencySymbol)}`
                      : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="action-total" className="block text-xs font-medium text-slate-700">
              Total Amount ({currencySymbol.trim()})
            </label>
            <input
              id="action-total"
              type="number"
              min="0"
              step="0.01"
              required
              value={totalAmount}
              onChange={(e) => setTotalAmount(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-base font-semibold text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>

          {creditCheck && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                creditCheck.allowed
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {creditCheck.allowed
                ? `Credit sale approved. Projected balance: ${formatCurrency(
                    creditCheck.projectedBalance,
                    currencySymbol
                  )} (${formatCurrency(creditCheck.remaining, currencySymbol)} remaining limit).`
                : creditCheck.reason}
            </div>
          )}

            <div>
              <label htmlFor="action-notes" className="block text-xs font-medium text-slate-700">
                Notes / Reference
              </label>
              <input
                id="action-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional invoice number, delivery note, or remarks"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 sm:px-6">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap sm:flex-initial"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap sm:flex-initial"
            >
              Save{' '}
              {txType === 'sale'
                ? 'Sale'
                : txType === 'restock'
                ? 'Restock'
                : txType === 'expense'
                ? 'Expense'
                : 'Repayment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
