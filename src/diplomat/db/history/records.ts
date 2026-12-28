import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as R from 'remeda';
import { z } from 'zod';
import { NO_END_MONTH, SINCE_ALWAYS_MONTH } from '../../../models/budget.js';
import {
  HistoryField,
  HistoryRecordType,
  SnapshotKind,
  type HistoryName,
  type HistoryReference,
  type RecordSnapshot,
  type SnapshotValues,
} from '../../../models/history.js';
import { InvestmentEventType } from '../../../models/investment/core.js';
import type { Tx } from '../driver.js';
import {
  accounts,
  assetPrices,
  assets,
  bills,
  budgets,
  categories,
  creditCards,
  currencyRates,
  dashboards,
  investmentEvents,
  merchantCategory,
  merchants,
  recurringRules,
  tags,
  transactions,
  transactionTags,
  userSettings,
} from '../schema.js';
import {
  comparedOnly,
  INTERNAL,
  refers,
  shown,
  valuesOf,
  type RecordedTable,
  type Row,
  type TableRules,
} from './columns.js';
import * as names from './names.js';

const F = HistoryField.enum;

export type RecordDescription = {
  recordType: HistoryRecordType;
  own: RecordedTable;
  read: (tx: Tx, userId: string, recordId: string) => Promise<RecordSnapshot | null>;
};

type RowOf<Table extends SQLiteTable> = Record<keyof Table['_']['columns'] & string, unknown>;

type Members<Table extends SQLiteTable> = (tx: Tx, userId: string, row: RowOf<Table>) => Promise<SnapshotValues>;

type Spec<Table extends SQLiteTable> = {
  recordType: HistoryRecordType;
  own: { table: Table; rules: TableRules<Table> };
  find: (tx: Tx, userId: string, recordId: string) => Promise<Row | undefined>;
  label: (row: RowOf<Table>, values: SnapshotValues) => HistoryName;
  currency?: (tx: Tx, row: RowOf<Table>) => Promise<string | null> | string;
  members?: Members<Table>;
};

const recordOf = <Table extends SQLiteTable>(spec: Spec<Table>): RecordDescription => {
  const { recordType, own, find, label, currency, members } = spec;
  return {
    recordType,
    own,
    read: async (tx, userId, recordId) => {
      const found = await find(tx, userId, recordId);
      if (!found) return null;
      const row = found as RowOf<Table>;
      const values = { ...(await valuesOf(tx, userId, own.rules, row)), ...(await members?.(tx, userId, row)) };
      return { label: label(row, values), currency: (await currency?.(tx, row)) ?? null, values };
    },
  };
};

const rowWhere = async (tx: Tx, table: SQLiteTable, where: SQL | undefined): Promise<Row | undefined> => {
  const [row] = await tx.select().from(table).where(where);
  return row;
};

const ownedRow =
  (table: SQLiteTable & { id: AnySQLiteColumn; userId: AnySQLiteColumn }) =>
  (tx: Tx, userId: string, id: string): Promise<Row | undefined> =>
    rowWhere(tx, table, and(eq(table.id, id), eq(table.userId, userId)));

const sharedRow =
  (table: SQLiteTable & { id: AnySQLiteColumn }) =>
  (tx: Tx, _userId: string, id: string): Promise<Row | undefined> =>
    rowWhere(tx, table, eq(table.id, id));

const textOf = (value: unknown): string => z.string().parse(value);

const byName = (row: { name: unknown }): HistoryName => ({ name: textOf(row.name) });

const byDescription = (row: { description: unknown }): HistoryName => ({ name: textOf(row.description) });

const currencyOf = (_tx: Tx, row: { currency: unknown }): string => textOf(row.currency);

const NO_NAME: HistoryName = { name: '' };

const referencedName = (values: SnapshotValues, field: HistoryField): HistoryName => {
  const value = values[field];
  return value?.kind === SnapshotKind.enum.reference ? R.omit(value.ref, ['id']) : NO_NAME;
};

const setOf = (field: HistoryField, refs: HistoryReference[]): SnapshotValues =>
  refs.length === 0 ? {} : { [field]: { kind: SnapshotKind.enum.set, refs: R.sortBy(refs, (ref) => ref.id) } };

const tagsOfTransaction: Members<typeof transactions> = async (tx, userId, row) => {
  const rows = await tx
    .select({ id: tags.id, name: tags.name })
    .from(transactionTags)
    .innerJoin(tags, eq(tags.id, transactionTags.tagId))
    .where(and(eq(transactionTags.transactionId, textOf(row.id)), eq(tags.userId, userId)));
  return setOf(F.tags, rows);
};

const transactionsOfTag: Members<typeof tags> = async (tx, userId, row) => {
  const rows = await tx
    .select({ id: transactions.id, name: transactions.description })
    .from(transactionTags)
    .innerJoin(transactions, eq(transactions.id, transactionTags.transactionId))
    // The unary plus keeps the planner on the tag's links, not on every transaction the person has.
    .where(and(eq(transactionTags.tagId, textOf(row.id)), sql`+${transactions.userId} = ${userId}`));
  return setOf(F.transactions, rows);
};

const merchantsOfCategory: Members<typeof categories> = async (tx, userId, row) => {
  const rows = await tx
    .select({ id: merchantCategory.merchantKey, name: merchantCategory.merchantKey })
    .from(merchantCategory)
    .where(and(eq(merchantCategory.categoryId, textOf(row.id)), eq(merchantCategory.userId, userId)));
  return setOf(F.merchants, rows);
};

const TRANSACTION_COLUMNS: TableRules<typeof transactions> = {
  id: INTERNAL,
  description: shown(F.description),
  amount: shown(F.amount),
  type: shown(F.type),
  status: shown(F.status),
  date: shown(F.date),
  currency: shown(F.currency),
  source: INTERNAL,
  idempotencyKey: INTERNAL,
  classificationMethod: INTERNAL,
  confidence: INTERNAL,
  rawInput: INTERNAL,
  fromAccountId: refers(F.account, names.account),
  toAccountId: refers(F.toAccount, names.account),
  creditCardId: refers(F.creditCard, names.card),
  categoryId: refers(F.category, names.category),
  subcategoryId: refers(F.subCategory, names.category),
  merchantKey: refers(F.merchant, names.merchant),
  note: shown(F.note),
  billId: refers(F.bill, names.bill),
  assetId: refers(F.asset, names.asset),
  version: INTERNAL,
  userId: INTERNAL,
};

const ACCOUNT_COLUMNS: TableRules<typeof accounts> = {
  id: INTERNAL,
  name: shown(F.name),
  type: shown(F.type),
  initialBalance: shown(F.initialBalance),
  cashBeforeHoldings: INTERNAL,
  currency: shown(F.currency),
  version: INTERNAL,
  userId: INTERNAL,
};

const CARD_COLUMNS: TableRules<typeof creditCards> = {
  id: INTERNAL,
  name: shown(F.name),
  closingDay: shown(F.closingDay),
  dueDay: shown(F.dueDay),
  limitAmount: shown(F.limit),
  currency: shown(F.currency),
  accountId: INTERNAL,
  paymentAccountId: refers(F.paymentAccount, names.account),
  version: INTERNAL,
  userId: INTERNAL,
};

const BILL_COLUMNS: TableRules<typeof bills> = {
  id: INTERNAL,
  creditCardId: refers(F.creditCard, names.card),
  month: shown(F.month),
  year: shown(F.year),
  closeDate: shown(F.closeDate),
  dueDate: shown(F.dueDate),
  status: shown(F.status),
  version: INTERNAL,
  userId: INTERNAL,
};

const BUDGET_COLUMNS: TableRules<typeof budgets> = {
  id: INTERNAL,
  categoryId: refers(F.category, names.category),
  currency: shown(F.currency),
  limitAmount: shown(F.limit),
  period: shown(F.period),
  kind: shown(F.kind),
  startMonth: shown(F.startMonth, SINCE_ALWAYS_MONTH),
  endMonth: shown(F.endMonth, NO_END_MONTH),
  version: INTERNAL,
  userId: INTERNAL,
};

const TAG_COLUMNS: TableRules<typeof tags> = {
  id: INTERNAL,
  name: shown(F.name),
  version: INTERNAL,
  userId: INTERNAL,
};

const CATEGORY_COLUMNS: TableRules<typeof categories> = {
  id: INTERNAL,
  name: shown(F.name),
  kind: shown(F.kind),
  parentId: refers(F.parent, names.category),
  names: INTERNAL,
  version: INTERNAL,
  userId: INTERNAL,
};

const MERCHANT_RULE_COLUMNS: TableRules<typeof merchantCategory> = {
  merchantKey: refers(F.merchant, names.merchant),
  categoryId: refers(F.category, names.category),
  weight: INTERNAL,
  origin: INTERNAL,
  lastSeen: INTERNAL,
  userId: INTERNAL,
};

const MERCHANT_COLUMNS: TableRules<typeof merchants> = { key: shown(F.merchant) };

const RECURRING_COLUMNS: TableRules<typeof recurringRules> = {
  id: INTERNAL,
  description: shown(F.description),
  amount: shown(F.amount),
  type: shown(F.type),
  period: shown(F.period),
  nextDue: shown(F.nextDue),
  currency: shown(F.currency),
  accountId: refers(F.account, names.account),
  categoryId: refers(F.category, names.category),
  merchantKey: refers(F.merchant, names.merchant),
  version: INTERNAL,
  userId: INTERNAL,
};

const EVENT_COLUMNS: TableRules<typeof investmentEvents> = {
  id: INTERNAL,
  accountId: refers(F.account, names.account),
  assetId: refers(F.asset, names.asset),
  type: shown(F.type),
  date: shown(F.date),
  quantity: shown(F.quantity),
  unitCost: shown(F.unitCost),
  fees: shown(F.fees),
  cashAccountId: refers(F.cashAccount, names.account),
  ratioFrom: shown(F.ratioFrom),
  ratioTo: shown(F.ratioTo),
  idempotencyKey: INTERNAL,
  note: shown(F.note),
  version: INTERNAL,
  userId: INTERNAL,
};

const ASSET_COLUMNS: TableRules<typeof assets> = {
  id: INTERNAL,
  symbol: shown(F.symbol),
  exchange: shown(F.exchange),
  name: shown(F.name),
  assetClass: shown(F.assetClass),
  currency: shown(F.currency),
  pricing: shown(F.pricing),
  version: INTERNAL,
};

const PRICE_COLUMNS: TableRules<typeof assetPrices> = {
  id: INTERNAL,
  assetId: refers(F.asset, names.asset),
  price: shown(F.price),
  asOf: shown(F.asOf),
  source: shown(F.source),
  version: INTERNAL,
};

const RATE_COLUMNS: TableRules<typeof currencyRates> = {
  id: INTERNAL,
  fromCode: shown(F.from),
  toCode: shown(F.to),
  rate: shown(F.rate),
  asOf: shown(F.asOf),
  source: shown(F.source),
  version: INTERNAL,
};

const DASHBOARD_COLUMNS: TableRules<typeof dashboards> = {
  id: INTERNAL,
  name: shown(F.name),
  html: comparedOnly(F.content),
  source: INTERNAL,
  path: INTERNAL,
  updatedAt: INTERNAL,
  version: INTERNAL,
  userId: INTERNAL,
};

const SETTINGS_COLUMNS: TableRules<typeof userSettings> = {
  userId: INTERNAL,
  locale: shown(F.language),
  localeSource: INTERNAL,
  baseCurrency: shown(F.baseCurrency),
  version: INTERNAL,
};

export const transaction = recordOf({
  recordType: HistoryRecordType.enum.transaction,
  own: { table: transactions, rules: TRANSACTION_COLUMNS },
  find: ownedRow(transactions),
  label: byDescription,
  currency: currencyOf,
  members: tagsOfTransaction,
});

export const account = recordOf({
  recordType: HistoryRecordType.enum.account,
  own: { table: accounts, rules: ACCOUNT_COLUMNS },
  find: ownedRow(accounts),
  label: byName,
  currency: currencyOf,
});

export const card = recordOf({
  recordType: HistoryRecordType.enum.credit_card,
  own: { table: creditCards, rules: CARD_COLUMNS },
  find: ownedRow(creditCards),
  label: byName,
  currency: currencyOf,
});

export const bill = recordOf({
  recordType: HistoryRecordType.enum.bill,
  own: { table: bills, rules: BILL_COLUMNS },
  find: ownedRow(bills),
  label: (row, values) =>
    names.billName(referencedName(values, F.creditCard).name, Number(row.month), Number(row.year)),
});

export const budget = recordOf({
  recordType: HistoryRecordType.enum.budget,
  own: { table: budgets, rules: BUDGET_COLUMNS },
  find: ownedRow(budgets),
  label: (_row, values) => referencedName(values, F.category),
  currency: currencyOf,
});

export const tag = recordOf({
  recordType: HistoryRecordType.enum.tag,
  own: { table: tags, rules: TAG_COLUMNS },
  find: ownedRow(tags),
  label: byName,
  members: transactionsOfTag,
});

export const category = recordOf({
  recordType: HistoryRecordType.enum.category,
  own: { table: categories, rules: CATEGORY_COLUMNS },
  find: ownedRow(categories),
  label: (row) => names.categoryName(row.name, row.names),
  members: merchantsOfCategory,
});

export const merchant = recordOf({
  recordType: HistoryRecordType.enum.merchant,
  own: { table: merchants, rules: MERCHANT_COLUMNS },
  find: (tx, _userId, key) => rowWhere(tx, merchants, eq(merchants.key, key)),
  label: (row) => ({ name: textOf(row.key) }),
});

const RuleId = z.tuple([z.string(), z.string()]);

/** A learned rule has no id of its own: its history names it by merchant and category. */
export const encodeRuleId = (merchantKey: string, categoryId: string): string =>
  JSON.stringify(RuleId.parse([merchantKey, categoryId]));

const learnedRow = (tx: Tx, userId: string, recordId: string): Promise<Row | undefined> => {
  const [key, categoryId] = RuleId.parse(JSON.parse(recordId));
  const { merchantKey, categoryId: category, userId: owner } = merchantCategory;
  return rowWhere(tx, merchantCategory, and(eq(merchantKey, key), eq(category, categoryId), eq(owner, userId)));
};

export const merchantRule = recordOf({
  recordType: HistoryRecordType.enum.merchant_rule,
  own: { table: merchantCategory, rules: MERCHANT_RULE_COLUMNS },
  find: learnedRow,
  label: (row) => ({ name: textOf(row.merchantKey) }),
});

export const recurring = recordOf({
  recordType: HistoryRecordType.enum.recurring_rule,
  own: { table: recurringRules, rules: RECURRING_COLUMNS },
  find: ownedRow(recurringRules),
  label: byDescription,
  currency: currencyOf,
});

export const event = recordOf({
  recordType: HistoryRecordType.enum.investment_event,
  own: { table: investmentEvents, rules: EVENT_COLUMNS },
  find: ownedRow(investmentEvents),
  label: (row, values) => ({
    name: referencedName(values, F.asset).name,
    eventType: InvestmentEventType.parse(row.type),
  }),
  currency: (tx, row) => names.assetCurrency(tx, textOf(row.assetId)),
});

export const asset = recordOf({
  recordType: HistoryRecordType.enum.asset,
  own: { table: assets, rules: ASSET_COLUMNS },
  find: sharedRow(assets),
  label: (row) => ({ name: textOf(row.symbol) }),
});

export const price = recordOf({
  recordType: HistoryRecordType.enum.asset_price,
  own: { table: assetPrices, rules: PRICE_COLUMNS },
  find: sharedRow(assetPrices),
  label: (row, values) => ({ name: referencedName(values, F.asset).name, asOf: textOf(row.asOf) }),
  currency: (tx, row) => names.assetCurrency(tx, textOf(row.assetId)),
});

export const rate = recordOf({
  recordType: HistoryRecordType.enum.currency_rate,
  own: { table: currencyRates, rules: RATE_COLUMNS },
  find: sharedRow(currencyRates),
  label: (row) => ({ name: `${textOf(row.fromCode)} → ${textOf(row.toCode)}` }),
});

export const dashboard = recordOf({
  recordType: HistoryRecordType.enum.dashboard,
  own: { table: dashboards, rules: DASHBOARD_COLUMNS },
  find: ownedRow(dashboards),
  label: byName,
});

export const settings = recordOf({
  recordType: HistoryRecordType.enum.settings,
  own: { table: userSettings, rules: SETTINGS_COLUMNS },
  find: (tx, userId) => rowWhere(tx, userSettings, eq(userSettings.userId, userId)),
  label: () => NO_NAME,
});
