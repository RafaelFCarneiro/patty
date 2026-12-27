import { and, eq, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as R from 'remeda';
import { z } from 'zod';
import {
  HistoryField,
  HistoryRecordType,
  SnapshotKind,
  type HistoryName,
  type HistoryReference,
  type RecordSnapshot,
  type SnapshotValues,
} from '../../../models/history.js';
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
  contentOnly,
  INTERNAL,
  refers,
  shown,
  valuesOf,
  type RecordedTable,
  type Row,
  type TableRules,
} from './columns.js';
import {
  accountName,
  assetCurrency,
  assetName,
  billName,
  billNameOf,
  cardName,
  categoryName,
  categoryNameOf,
  merchantName,
  tagName,
  transactionName,
} from './names.js';

const F = HistoryField.enum;

export type RecordDescription = {
  recordType: HistoryRecordType;
  /** The tables a snapshot is made of; the first holds the record's own row. */
  tables: readonly RecordedTable[];
  read: (tx: Tx, userId: string, recordId: string) => Promise<RecordSnapshot | null>;
};

/** A set the record owns in another table: a transaction's tags, a tag's transactions. */
type Members = { from: RecordedTable; read: (tx: Tx, userId: string, row: Row) => Promise<SnapshotValues> };

type Spec = {
  recordType: HistoryRecordType;
  own: RecordedTable;
  find: (tx: Tx, userId: string, recordId: string) => Promise<Row | undefined>;
  label: (row: Row, values: SnapshotValues) => HistoryName;
  currency?: (tx: Tx, row: Row) => Promise<string | null> | string;
  members?: Members;
};

const recordOf = ({ recordType, own, find, label, currency, members }: Spec): RecordDescription => ({
  recordType,
  tables: members ? [own, members.from] : [own],
  read: async (tx, userId, recordId) => {
    const row = await find(tx, userId, recordId);
    if (!row) return null;
    const values = { ...(await valuesOf(tx, userId, own.rules, row)), ...(await members?.read(tx, userId, row)) };
    return { label: label(row, values), currency: (await currency?.(tx, row)) ?? null, values };
  },
});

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

const textOf = (row: Row, column: string): string => z.string().parse(row[column]);

const namedBy =
  (column: string) =>
  (row: Row): HistoryName => ({ name: textOf(row, column) });

const currencyOf = (_tx: Tx, row: Row): string => textOf(row, 'currency');

const referencedName = (values: SnapshotValues, field: HistoryField): HistoryName => {
  const value = values[field];
  return value?.kind === SnapshotKind.enum.reference ? R.omit(value.ref, ['id']) : { name: '' };
};

const setOf = (field: HistoryField, refs: HistoryReference[]): SnapshotValues =>
  refs.length === 0 ? {} : { [field]: { kind: SnapshotKind.enum.set, refs: R.sortBy(refs, (ref) => ref.id) } };

const tagsOfTransaction: Members['read'] = async (tx, userId, row) => {
  const rows = await tx
    .select({ id: tags.id, name: tags.name })
    .from(transactionTags)
    .innerJoin(tags, eq(tags.id, transactionTags.tagId))
    .where(and(eq(transactionTags.transactionId, textOf(row, 'id')), eq(tags.userId, userId)));
  return setOf(F.tags, rows);
};

const transactionsOfTag: Members['read'] = async (tx, userId, row) => {
  const rows = await tx
    .select({ id: transactions.id, name: transactions.description })
    .from(transactionTags)
    .innerJoin(transactions, eq(transactions.id, transactionTags.transactionId))
    .where(and(eq(transactionTags.tagId, textOf(row, 'id')), eq(transactions.userId, userId)));
  return setOf(F.transactions, rows);
};

const merchantsOfCategory: Members['read'] = async (tx, userId, row) => {
  const rows = await tx
    .select({ id: merchantCategory.merchantKey, name: merchantCategory.merchantKey })
    .from(merchantCategory)
    .where(and(eq(merchantCategory.categoryId, textOf(row, 'id')), eq(merchantCategory.userId, userId)));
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
  fromAccountId: refers(F.account, accountName),
  toAccountId: refers(F.toAccount, accountName),
  creditCardId: refers(F.creditCard, cardName),
  categoryId: refers(F.category, categoryName),
  subcategoryId: refers(F.subCategory, categoryName),
  merchantKey: refers(F.merchant, merchantName),
  note: shown(F.note),
  billId: refers(F.bill, billName),
  assetId: refers(F.asset, assetName),
  version: INTERNAL,
  userId: INTERNAL,
};

const LINK_OF_TRANSACTION: TableRules<typeof transactionTags> = {
  transactionId: INTERNAL,
  tagId: refers(F.tags, tagName),
};

const LINK_OF_TAG: TableRules<typeof transactionTags> = {
  transactionId: refers(F.transactions, transactionName),
  tagId: INTERNAL,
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
  paymentAccountId: refers(F.paymentAccount, accountName),
  version: INTERNAL,
  userId: INTERNAL,
};

const BILL_COLUMNS: TableRules<typeof bills> = {
  id: INTERNAL,
  creditCardId: refers(F.creditCard, cardName),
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
  categoryId: refers(F.category, categoryName),
  currency: shown(F.currency),
  limitAmount: shown(F.limit),
  period: shown(F.period),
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
  parentId: refers(F.parent, categoryName),
  names: INTERNAL,
  version: INTERNAL,
  userId: INTERNAL,
};

const MERCHANT_RULE_COLUMNS: TableRules<typeof merchantCategory> = {
  merchantKey: refers(F.merchant, merchantName),
  categoryId: refers(F.category, categoryName),
  weight: INTERNAL,
  origin: INTERNAL,
  lastSeen: INTERNAL,
  userId: INTERNAL,
};

const LEARNED_OF_CATEGORY: TableRules<typeof merchantCategory> = {
  ...MERCHANT_RULE_COLUMNS,
  merchantKey: refers(F.merchants, merchantName),
  categoryId: INTERNAL,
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
  accountId: refers(F.account, accountName),
  categoryId: refers(F.category, categoryName),
  merchantKey: refers(F.merchant, merchantName),
  version: INTERNAL,
  userId: INTERNAL,
};

const EVENT_COLUMNS: TableRules<typeof investmentEvents> = {
  id: INTERNAL,
  accountId: refers(F.account, accountName),
  assetId: refers(F.asset, assetName),
  type: shown(F.type),
  date: shown(F.date),
  quantity: shown(F.quantity),
  unitCost: shown(F.unitCost),
  fees: shown(F.fees),
  cashAccountId: refers(F.cashAccount, accountName),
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
  assetId: refers(F.asset, assetName),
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
  html: contentOnly(F.content),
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

export const transactionRecord = recordOf({
  recordType: HistoryRecordType.enum.transaction,
  own: { table: transactions, rules: TRANSACTION_COLUMNS },
  find: ownedRow(transactions),
  label: namedBy('description'),
  currency: currencyOf,
  members: { from: { table: transactionTags, rules: LINK_OF_TRANSACTION }, read: tagsOfTransaction },
});

export const accountRecord = recordOf({
  recordType: HistoryRecordType.enum.account,
  own: { table: accounts, rules: ACCOUNT_COLUMNS },
  find: ownedRow(accounts),
  label: namedBy('name'),
  currency: currencyOf,
});

export const cardRecord = recordOf({
  recordType: HistoryRecordType.enum.credit_card,
  own: { table: creditCards, rules: CARD_COLUMNS },
  find: ownedRow(creditCards),
  label: namedBy('name'),
  currency: currencyOf,
});

export const billRecord = recordOf({
  recordType: HistoryRecordType.enum.bill,
  own: { table: bills, rules: BILL_COLUMNS },
  find: ownedRow(bills),
  label: (row, values) =>
    billNameOf(referencedName(values, F.creditCard).name, Number(row['month']), Number(row['year'])),
});

export const budgetRecord = recordOf({
  recordType: HistoryRecordType.enum.budget,
  own: { table: budgets, rules: BUDGET_COLUMNS },
  find: ownedRow(budgets),
  label: (_row, values) => referencedName(values, F.category),
  currency: currencyOf,
});

export const tagRecord = recordOf({
  recordType: HistoryRecordType.enum.tag,
  own: { table: tags, rules: TAG_COLUMNS },
  find: ownedRow(tags),
  label: namedBy('name'),
  members: { from: { table: transactionTags, rules: LINK_OF_TAG }, read: transactionsOfTag },
});

export const categoryRecord = recordOf({
  recordType: HistoryRecordType.enum.category,
  own: { table: categories, rules: CATEGORY_COLUMNS },
  find: ownedRow(categories),
  label: (row) => categoryNameOf(row['name'], row['names']),
  members: { from: { table: merchantCategory, rules: LEARNED_OF_CATEGORY }, read: merchantsOfCategory },
});

export const merchantRecord = recordOf({
  recordType: HistoryRecordType.enum.merchant,
  own: { table: merchants, rules: MERCHANT_COLUMNS },
  find: (tx, _userId, key) => rowWhere(tx, merchants, eq(merchants.key, key)),
  label: namedBy('key'),
});

const RuleId = z.tuple([z.string(), z.string()]);

const learnedRow = (tx: Tx, userId: string, recordId: string): Promise<Row | undefined> => {
  const [key, categoryId] = RuleId.parse(JSON.parse(recordId));
  const { merchantKey, categoryId: category, userId: owner } = merchantCategory;
  return rowWhere(tx, merchantCategory, and(eq(merchantKey, key), eq(category, categoryId), eq(owner, userId)));
};

export const merchantRuleRecord = recordOf({
  recordType: HistoryRecordType.enum.merchant_rule,
  own: { table: merchantCategory, rules: MERCHANT_RULE_COLUMNS },
  find: learnedRow,
  label: namedBy('merchantKey'),
});

export const recurringRecord = recordOf({
  recordType: HistoryRecordType.enum.recurring_rule,
  own: { table: recurringRules, rules: RECURRING_COLUMNS },
  find: ownedRow(recurringRules),
  label: namedBy('description'),
  currency: currencyOf,
});

export const eventRecord = recordOf({
  recordType: HistoryRecordType.enum.investment_event,
  own: { table: investmentEvents, rules: EVENT_COLUMNS },
  find: ownedRow(investmentEvents),
  label: (row, values) => ({ name: `${textOf(row, 'type')} ${referencedName(values, F.asset).name}` }),
  currency: (tx, row) => assetCurrency(tx, textOf(row, 'assetId')),
});

export const assetRecord = recordOf({
  recordType: HistoryRecordType.enum.asset,
  own: { table: assets, rules: ASSET_COLUMNS },
  find: sharedRow(assets),
  label: namedBy('symbol'),
});

export const priceRecord = recordOf({
  recordType: HistoryRecordType.enum.asset_price,
  own: { table: assetPrices, rules: PRICE_COLUMNS },
  find: sharedRow(assetPrices),
  label: (row, values) => ({ name: `${referencedName(values, F.asset).name} ${textOf(row, 'asOf')}` }),
  currency: (tx, row) => assetCurrency(tx, textOf(row, 'assetId')),
});

export const rateRecord = recordOf({
  recordType: HistoryRecordType.enum.currency_rate,
  own: { table: currencyRates, rules: RATE_COLUMNS },
  find: sharedRow(currencyRates),
  label: (row) => ({ name: `${textOf(row, 'fromCode')} → ${textOf(row, 'toCode')}` }),
});

export const dashboardRecord = recordOf({
  recordType: HistoryRecordType.enum.dashboard,
  own: { table: dashboards, rules: DASHBOARD_COLUMNS },
  find: ownedRow(dashboards),
  label: namedBy('name'),
});

export const settingsRecord = recordOf({
  recordType: HistoryRecordType.enum.settings,
  own: { table: userSettings, rules: SETTINGS_COLUMNS },
  find: (tx, userId) => rowWhere(tx, userSettings, eq(userSettings.userId, userId)),
  label: () => ({ name: '' }),
});
