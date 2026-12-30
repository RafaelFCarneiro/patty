import { PASSWORD_MAX_LENGTH } from './auth/password.js';
import { z } from 'zod';
import { IsoDate } from './date.js';
import type { ValidationError } from './error.js';
import type { ACCOUNT_ENTITY_TAG } from './account.js';
import { PrincipalVia } from './auth/principal.js';
import type { BILL_ENTITY_TAG } from './bill.js';
import type { BUDGET_ENTITY_TAG } from './budget.js';
import type { CATEGORY_ENTITY_TAG } from './category.js';
import type { CREDIT_CARD_ENTITY_TAG } from './credit-card.js';
import type { CURRENCY_RATE_ENTITY_TAG } from './currency-rate.js';
import type { DASHBOARD_ENTITY_TAG } from './dashboard.js';
import type { ASSET_ENTITY_TAG, ASSET_PRICE_ENTITY_TAG } from './investment/asset.js';
import { InvestmentEventType, type INVESTMENT_EVENT_ENTITY_TAG } from './investment/core.js';
import type { Locale, USER_SETTINGS_ENTITY_TAG } from './locale.js';
import type { MERCHANT_CATEGORY_ENTITY_TAG, MERCHANT_ENTITY_TAG } from './merchant.js';
import { CURSOR_VERSION } from './page.js';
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

/** What a person calls a record; `names` holds a built-in category's translations. An investment event and a price
 *  are named by more than `name`, kept apart so each reader words them. */
export const HistoryNameSchema = z.object({
  name: z.string(),
  names: z.record(z.string(), z.string()).optional(),
  eventType: InvestmentEventType.optional(),
  asOf: z.string().optional(),
});
export type HistoryName = z.infer<typeof HistoryNameSchema>;

export const HistoryReferenceSchema = HistoryNameSchema.extend({ id: z.string() });
export type HistoryReference = z.infer<typeof HistoryReferenceSchema>;

export const HistoryScalar = z.union([z.string(), z.number(), z.boolean()]);
export type HistoryScalar = z.infer<typeof HistoryScalar>;

const HistoryValueSchema = z.union([HistoryScalar, HistoryReferenceSchema]);
export type HistoryValue = z.infer<typeof HistoryValueSchema>;

const ContentEntrySchema = z.strictObject({ field: HistoryField, contentChanged: z.literal(true) });
const SetEntrySchema = z.strictObject({
  field: HistoryField,
  added: z.array(HistoryReferenceSchema).optional(),
  removed: z.array(HistoryReferenceSchema).optional(),
});
const ValueEntrySchema = z.strictObject({
  field: HistoryField,
  from: HistoryValueSchema.optional(),
  to: HistoryValueSchema.optional(),
});
export type ValueEntry = z.infer<typeof ValueEntrySchema>;

export const HistoryFieldEntrySchema = z.union([ContentEntrySchema, SetEntrySchema, ValueEntrySchema]);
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

export type RecordedChange = Omit<HistoryChange, 'actionId'>;

export const SnapshotKind = z.enum(['scalar', 'reference', 'set', 'content']);

export type SnapshotValue =
  | { kind: typeof SnapshotKind.enum.scalar; value: HistoryScalar }
  | { kind: typeof SnapshotKind.enum.reference; ref: HistoryReference }
  | { kind: typeof SnapshotKind.enum.set; refs: HistoryReference[] }
  | { kind: typeof SnapshotKind.enum.content; content: string };

export type SnapshotValues = Partial<Record<HistoryField, SnapshotValue>>;

export type RecordSnapshot = { label: HistoryName; currency: string | null; values: SnapshotValues };

/** One record a transaction touched, as it was before the first write and as it is after the last. */
export type TouchedRecord = {
  recordType: HistoryRecordType;
  recordId: string;
  before: RecordSnapshot | null;
  after: RecordSnapshot | null;
};

export type DetailRule = (change: HistoryChangeKind, snapshot: RecordSnapshot) => boolean;

export type EntryOf = (
  field: HistoryField,
  before: SnapshotValue | undefined,
  after: SnapshotValue | undefined,
) => HistoryFieldEntry | null;

/** Clearing is a write of its own: not a `DomainEntityTag`, so nothing records it. */
export const HISTORY_CLEARING_ENTITY_TAG = 'history';

export const DEFAULT_ACTION_PAGE = 10;
export const MAX_ACTION_PAGE = 100;
export const MAX_CHANGES_PER_ACTION = 5;
export const MAX_LISTED_REFERENCES = 20;

const Day = IsoDate.pipe(z.iso.date());

export const ListChangesSchema = z.object({
  who: z.string().min(1).optional().describe("The caller's name, exact, ignoring case"),
  via: PrincipalVia.optional().describe(
    'How the caller connected; `session` is the browser and `owner` this computer without sign-in, neither with a name',
  ),
  from: Day.optional().describe('First day (YYYY-MM-DD, included), in the time zone of the computer PATTY runs on'),
  to: Day.optional().describe('Last day (YYYY-MM-DD, included), in the time zone of the computer PATTY runs on'),
  type: HistoryRecordType.optional().describe('Only changes to this type of record'),
  record: z.string().min(1).optional().describe("A record's id: only that record's own history"),
  action: z
    .string()
    .min(1)
    .optional()
    .describe('One action with all of its changes, paged by `limit` and `cursor`; the other filters still apply'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_ACTION_PAGE)
    .describe(`Actions per page (changes per page with \`action\`), at most ${MAX_ACTION_PAGE}`),
  cursor: z.string().min(1).optional().describe('`nextCursor` of the previous page of the same kind'),
});
export type ListChanges = z.infer<typeof ListChangesSchema>;

export const HistoryCursorKind = z.enum(['actions', 'changes']);

export const ActionCursorSchema = z.strictObject({
  v: z.literal(CURSOR_VERSION),
  kind: z.literal(HistoryCursorKind.enum.actions),
  at: z.iso.datetime(),
  id: z.string(),
});
export type ActionKey = Pick<HistoryAction, 'at' | 'id'>;

export const ChangeCursorSchema = z.strictObject({
  v: z.literal(CURSOR_VERSION),
  kind: z.literal(HistoryCursorKind.enum.changes),
  action: z.string(),
  detail: z.boolean(),
  id: z.number().int(),
});
export type ChangeKey = Pick<z.infer<typeof ChangeCursorSchema>, 'detail' | 'id'>;

export const historyErrors = {
  invalidCursor: {
    code: 'validation',
    issues: ['cursor is malformed, stale, or does not match the requested page — start a fresh first page'],
  } satisfies ValidationError,
  anotherAccount: {
    code: 'validation',
    issues: ['this page was opened by another account — open it again'],
  } satisfies ValidationError,
};

export type HistoryFilter = {
  action?: string;
  via?: PrincipalVia;
  /** Names exactly as stored; none matches no action. */
  callerNames?: readonly string[];
  since?: string;
  before?: string;
  recordType?: HistoryRecordType;
  recordId?: string;
};

export type RecordFilter = HistoryFilter & { recordId: string };

export type ReadAction = ListChanges & { action: string };

export type StoredChange = HistoryChange & { id: number };

export const ChangeCountSchema = z.object({
  actionId: z.string(),
  type: HistoryRecordType,
  change: HistoryChangeKind,
  detail: z.boolean(),
  count: z.number().int(),
});
export type ChangeCount = z.infer<typeof ChangeCountSchema>;

export const HistoryCallerSchema = HistoryActionSchema.pick({ via: true, callerName: true });
export type HistoryCaller = z.infer<typeof HistoryCallerSchema>;

export type HistoryExtent = { count: number; since: string; lastChangeId: number };

/** `account` is whose page announced what goes: another one signing in over it clears nothing. */
export const ClearHistorySchema = z.object({
  account: z.string().min(1),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  upTo: z.number().int().positive(),
});
export type ClearHistory = z.infer<typeof ClearHistorySchema>;

export type ActionFacts = {
  action: HistoryAction;
  counts: readonly ChangeCount[];
  changes: readonly HistoryChange[];
};

export type ReferenceChanges = Pick<z.infer<typeof SetEntrySchema>, 'added' | 'removed'>;

export type ReadingAs = { locale: Locale; maxReferences: number | null };

const ReferenceViewSchema = z.object({ id: z.string(), name: z.string() });
const ValueViewSchema = z.union([HistoryScalar, ReferenceViewSchema]);

const FieldViewSchema = z.union([
  z.strictObject({
    field: HistoryField,
    contentChanged: z.literal(true).describe('It changed; the content itself is not kept'),
  }),
  z.strictObject({
    field: HistoryField,
    added: z.array(ReferenceViewSchema).optional(),
    removed: z.array(ReferenceViewSchema).optional(),
    more: z
      .number()
      .int()
      .optional()
      .describe('How many more were added or removed than listed; read the `action` to get them all'),
  }),
  z.strictObject({
    field: HistoryField,
    from: ValueViewSchema.optional().describe('Absent on a create, or when there was no value'),
    to: ValueViewSchema.optional().describe('Absent on a delete, or when the value was removed'),
  }),
]);
export type FieldView = z.infer<typeof FieldViewSchema>;

const ChangeViewSchema = z.object({
  type: HistoryRecordType,
  id: z.string().describe("The record's id; it may no longer exist"),
  label: z
    .string()
    .describe('What the person calls the record, copied when the change was made; a symbol for an event or a price'),
  eventType: InvestmentEventType.optional().describe("An investment event's type"),
  asOf: z.string().optional().describe("An asset price's instant"),
  change: HistoryChangeKind,
  currency: z.string().optional().describe("The currency of the record's amounts"),
  detail: z.literal(true).optional().describe('A change made on the way to another one'),
  fields: z.array(FieldViewSchema),
});
export type ChangeView = z.infer<typeof ChangeViewSchema>;

const CallerViewSchema = z.object({
  via: PrincipalVia,
  name: z
    .string()
    .optional()
    .describe('Absent for `owner` and for the browser (`session`), except an older browser entry that kept a username'),
});
export type CallerView = z.infer<typeof CallerViewSchema>;

const CountViewSchema = z.object({ type: HistoryRecordType, change: HistoryChangeKind, count: z.number().int() });
export type CountView = z.infer<typeof CountViewSchema>;

const ActionViewSchema = z.object({
  id: z.string(),
  at: z.string().describe('When the call started, ISO 8601'),
  caller: CallerViewSchema,
  counts: z
    .array(CountViewSchema)
    .describe('Changes by type and kind; details are left out unless there is nothing else'),
  changes: z
    .array(ChangeViewSchema)
    .describe(`In a list, the first ${MAX_CHANGES_PER_ACTION}, details last; with \`action\`, a page of all of them`),
  changeCount: z.number().int().describe('How many changes the action has (that match `type` and `record`)'),
});
export type ActionView = z.infer<typeof ActionViewSchema>;

export const HistoryPageSchema = z.object({
  items: z.array(ActionViewSchema).describe('Newest first'),
  callers: z.array(CallerViewSchema).optional().describe('First page only: who can be filtered by'),
  nextCursor: z.string().optional().describe('Opaque cursor for the next page; absent on the last page'),
});
export type HistoryPage = z.infer<typeof HistoryPageSchema>;
