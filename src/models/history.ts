import { z } from 'zod';
import type { ACCOUNT_ENTITY_TAG } from './account.js';
import { PrincipalVia } from './auth/principal.js';
import type { BILL_ENTITY_TAG } from './bill.js';
import type { BUDGET_ENTITY_TAG } from './budget.js';
import type { CATEGORY_ENTITY_TAG } from './category.js';
import type { CREDIT_CARD_ENTITY_TAG } from './credit-card.js';
import type { CURRENCY_RATE_ENTITY_TAG } from './currency-rate.js';
import type { DASHBOARD_ENTITY_TAG } from './dashboard.js';
import type { ASSET_ENTITY_TAG, ASSET_PRICE_ENTITY_TAG } from './investment/asset.js';
import type { INVESTMENT_EVENT_ENTITY_TAG } from './investment/core.js';
import type { USER_SETTINGS_ENTITY_TAG } from './locale.js';
import type { MERCHANT_CATEGORY_ENTITY_TAG, MERCHANT_ENTITY_TAG } from './merchant.js';
import type { RECURRING_ENTITY_TAG } from './recurring.js';
import type { TAG_ENTITY_TAG } from './tag.js';
import type { TRANSACTION_ENTITY_TAG } from './transaction.js';
import type { TRANSACTION_TAG_ENTITY_TAG } from './transaction-tag.js';

/** Every entity tag a user's write can carry. A tag missing here cannot be registered, and each one here must say how
 *  it is recorded. */
export type DomainEntityTag =
  | typeof ACCOUNT_ENTITY_TAG
  | typeof ASSET_ENTITY_TAG
  | typeof ASSET_PRICE_ENTITY_TAG
  | typeof BILL_ENTITY_TAG
  | typeof BUDGET_ENTITY_TAG
  | typeof CATEGORY_ENTITY_TAG
  | typeof CREDIT_CARD_ENTITY_TAG
  | typeof CURRENCY_RATE_ENTITY_TAG
  | typeof DASHBOARD_ENTITY_TAG
  | typeof INVESTMENT_EVENT_ENTITY_TAG
  | typeof MERCHANT_CATEGORY_ENTITY_TAG
  | typeof MERCHANT_ENTITY_TAG
  | typeof RECURRING_ENTITY_TAG
  | typeof TAG_ENTITY_TAG
  | typeof TRANSACTION_ENTITY_TAG
  | typeof TRANSACTION_TAG_ENTITY_TAG
  | typeof USER_SETTINGS_ENTITY_TAG;

export const HistoryRecordType = z.enum([
  'transaction',
  'account',
  'credit_card',
  'bill',
  'budget',
  'tag',
  'category',
  'recurring_rule',
  'investment_event',
  'asset',
  'asset_price',
  'currency_rate',
  'dashboard',
  'settings',
  'merchant',
  'merchant_rule',
]);
export type HistoryRecordType = z.infer<typeof HistoryRecordType>;

export const HistoryChangeKind = z.enum(['created', 'edited', 'deleted']);
export type HistoryChangeKind = z.infer<typeof HistoryChangeKind>;

export const HistoryField = z.enum([
  'account',
  'amount',
  'asOf',
  'asset',
  'assetClass',
  'bill',
  'cashAccount',
  'category',
  'closeDate',
  'closingDay',
  'content',
  'creditCard',
  'currency',
  'date',
  'description',
  'dueDate',
  'dueDay',
  'exchange',
  'fees',
  'from',
  'initialBalance',
  'kind',
  'language',
  'baseCurrency',
  'limit',
  'merchant',
  'merchants',
  'month',
  'name',
  'nextDue',
  'note',
  'parent',
  'paymentAccount',
  'period',
  'price',
  'pricing',
  'quantity',
  'rate',
  'ratioFrom',
  'ratioTo',
  'source',
  'status',
  'subCategory',
  'symbol',
  'tags',
  'to',
  'toAccount',
  'transactions',
  'type',
  'unitCost',
  'year',
]);
export type HistoryField = z.infer<typeof HistoryField>;

/** What a person calls a record; `names` holds a built-in category's translations. */
export const HistoryNameSchema = z.object({
  name: z.string(),
  names: z.record(z.string(), z.string()).optional(),
});
export type HistoryName = z.infer<typeof HistoryNameSchema>;

export const HistoryReferenceSchema = HistoryNameSchema.extend({ id: z.string() });
export type HistoryReference = z.infer<typeof HistoryReferenceSchema>;

export const HistoryScalar = z.union([z.string(), z.number(), z.boolean()]);
export type HistoryScalar = z.infer<typeof HistoryScalar>;

const HistoryValueSchema = z.union([HistoryScalar, HistoryReferenceSchema]);
export type HistoryValue = z.infer<typeof HistoryValueSchema>;

export const HistoryFieldEntrySchema = z.union([
  z.strictObject({ field: HistoryField, contentChanged: z.literal(true) }),
  z.strictObject({
    field: HistoryField,
    added: z.array(HistoryReferenceSchema).optional(),
    removed: z.array(HistoryReferenceSchema).optional(),
  }),
  z.strictObject({ field: HistoryField, from: HistoryValueSchema.optional(), to: HistoryValueSchema.optional() }),
]);
export type HistoryFieldEntry = z.infer<typeof HistoryFieldEntrySchema>;

export const HistoryActionSchema = z.object({
  id: z.string(),
  at: z.string(),
  via: PrincipalVia,
  credentialId: z.string().nullable(),
  callerName: z.string().nullable(),
});
export type HistoryAction = z.infer<typeof HistoryActionSchema>;

export const HistoryChangeSchema = z.object({
  actionId: z.string(),
  recordType: HistoryRecordType,
  recordId: z.string(),
  label: HistoryNameSchema,
  change: HistoryChangeKind,
  currency: z.string().nullable(),
  detail: z.boolean(),
  fields: z.array(HistoryFieldEntrySchema),
});
export type HistoryChange = z.infer<typeof HistoryChangeSchema>;

/** A change as the comparison finds it, before it belongs to an action. */
export type RecordedChange = Omit<HistoryChange, 'actionId'>;

export const SnapshotKind = z.enum(['scalar', 'reference', 'set', 'content']);

export type SnapshotValue =
  | { kind: typeof SnapshotKind.enum.scalar; value: HistoryScalar }
  | { kind: typeof SnapshotKind.enum.reference; ref: HistoryReference }
  | { kind: typeof SnapshotKind.enum.set; refs: HistoryReference[] }
  | { kind: typeof SnapshotKind.enum.content; content: string };

/** An empty value is absent, never null. */
export type SnapshotValues = Partial<Record<HistoryField, SnapshotValue>>;

export type RecordSnapshot = { label: HistoryName; currency: string | null; values: SnapshotValues };

/** One record a transaction touched, as it was before the first write and as it is after the last. */
export type TouchedRecord = {
  recordType: HistoryRecordType;
  recordId: string;
  before: RecordSnapshot | null;
  after: RecordSnapshot | null;
};
