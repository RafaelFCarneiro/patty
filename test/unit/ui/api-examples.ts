import { AccountBalanceSchema, AccountBalancesResultSchema, AccountSchema } from '../../../src/models/account.js';
import { SettledBillSchema } from '../../../src/models/bill.js';
import { BudgetStatusOutSchema } from '../../../src/wire/out/budgets.js';
import { BillViewOut } from '../../../src/wire/out/bills.js';
import { CreateTransactionOut } from '../../../src/wire/out/transactions.js';
import { DashboardListItemSchema, DashboardSchema } from '../../../src/models/dashboard.js';
import { CategorySchema } from '../../../src/models/category.js';
import { CreditCardSchema } from '../../../src/models/credit-card.js';
import { TransactionViewSchema } from '../../../src/models/transaction.js';
import { TagSchema } from '../../../src/models/tag.js';

// Rows as the API's output schemas parse them: each example is a schema's own output (defaults applied, unknown
// fields stripped), so a page is never drawn from a row the API could not send.

export const ACCOUNT = AccountSchema.parse({
  id: 'acc-main',
  name: 'Main',
  type: 'checking',
  typeLabel: 'Checking',
  currency: 'USD',
  initialBalance: 100,
});

const ACCOUNT_BALANCE = AccountBalanceSchema.parse({
  ...ACCOUNT,
  balance: 90,
  income: 0,
  expenses: 10,
  transfersIn: 0,
  transfersOut: 0,
  buyLegs: 0,
  sellLegs: 0,
  projectedBalance: 90,
});

export const BALANCES = AccountBalancesResultSchema.parse({
  balances: [ACCOUNT_BALANCE],
  consolidatedNetWorth: { baseCurrency: ACCOUNT.currency, total: ACCOUNT_BALANCE.balance, excluded: [] },
});

export const CATEGORY = CategorySchema.parse({
  id: 'cat-housing',
  name: 'Housing',
  kind: 'expense',
  kindLabel: 'Expense',
  names: null,
});

export const TAG = TagSchema.parse({ id: 'tag-work', name: 'work' });

export const TRANSACTION = TransactionViewSchema.parse({
  id: 'tx-1',
  description: 'Rent',
  amount: 12.5,
  type: 'expense',
  typeLabel: 'Expense',
  status: 'effective',
  statusLabel: 'Effective',
  date: '2026-07-05',
  currency: ACCOUNT.currency,
  source: 'rest',
  idempotencyKey: 'key-1',
  classification: { method: 'rule', confidence: 1 },
  accountId: ACCOUNT.id,
  accountName: ACCOUNT.name,
  categoryId: CATEGORY.id,
  categoryName: CATEGORY.name,
});

export const PENDING_TRANSACTION = TransactionViewSchema.parse({
  ...TRANSACTION,
  id: 'tx-pending',
  status: 'pending',
  statusLabel: 'Pending',
  date: '2026-07-20',
});

export const CREDIT_CARD = CreditCardSchema.parse({
  id: 'card-1',
  name: 'Visa',
  currency: ACCOUNT.currency,
  closingDay: 5,
  dueDay: 15,
  limit: 1000,
  accountId: 'acc-card-1',
  paymentAccountId: ACCOUNT.id,
});

export const SETTLED_BILL = SettledBillSchema.parse({
  id: 'bill-1',
  month: 7,
  year: 2026,
  closeDate: '2026-07-05',
  dueDate: '2026-07-15',
  status: 'open',
  statusLabel: 'Open',
  paidAmount: 0,
  remaining: TRANSACTION.amount,
  partiallyPaid: false,
  payments: [],
});

export const BILL_VIEW = BillViewOut.parse({
  bill: SETTLED_BILL,
  cardName: CREDIT_CARD.name,
  transactions: [{ ...TRANSACTION, version: 1 }],
  total: TRANSACTION.amount,
});

export const DASHBOARD = DashboardSchema.parse({
  name: 'weekly',
  html: '<section><script>window.weekly = true;</script></section>',
  updatedAt: '2026-07-05T12:00:00.000Z',
  source: 'inline',
});

export const DASHBOARD_LIST_ITEM = DashboardListItemSchema.parse(DASHBOARD);

export const INCOME_TRANSACTION = TransactionViewSchema.parse({
  ...TRANSACTION,
  id: 'tx-salary',
  description: 'Salary',
  type: 'income',
  amount: 500,
  categoryName: 'Salary',
});

// A card purchase is booked on the card's own internal account, and names the card too.
export const CARD_TRANSACTION = TransactionViewSchema.parse({
  ...TRANSACTION,
  id: 'tx-card',
  description: 'Groceries',
  amount: 30,
  accountId: CREDIT_CARD.accountId,
  accountName: `Card: ${CREDIT_CARD.name}`,
  cardId: CREDIT_CARD.id,
  cardName: CREDIT_CARD.name,
  billId: SETTLED_BILL.id,
});

const MEASURE = (amount: number, limit: number) => ({ amount, pct: amount / limit });

export const BUDGET_STATUS = BudgetStatusOutSchema.parse({
  period: { month: 7, year: 2026 },
  categories: [
    {
      category: CATEGORY.name,
      lines: [
        {
          id: 'budget-1',
          currency: ACCOUNT.currency,
          limit: 100,
          period: 'monthly',
          kind: 'ongoing',
          category: CATEGORY.name,
          effective: MEASURE(TRANSACTION.amount, 100),
          committed: MEASURE(42.5, 100),
          pending: MEASURE(30, 100),
          remaining: 57.5,
        },
      ],
    },
  ],
  converted: { displayCurrency: ACCOUNT.currency, total: 42.5, stale: false, asOf: null, excluded: [] },
});

export const PENDING_TRANSFER = TransactionViewSchema.parse({
  ...PENDING_TRANSACTION,
  id: 'tx-pending-transfer',
  description: 'Savings',
  type: 'transfer',
  amount: 30,
  toAccountId: 'acc-reserve',
  toAccountName: 'Reserve',
  categoryId: undefined,
  categoryName: undefined,
});

export const CARD_PURCHASE_RESULT = CreateTransactionOut.parse({
  transaction: CARD_TRANSACTION,
  created: true,
  classification: { method: 'user', confidence: 1 },
});

/** The reply of a purchase the API already had (the idempotent replay). */
export const CARD_PURCHASE_REPLAY = CreateTransactionOut.parse({ ...CARD_PURCHASE_RESULT, created: false });
