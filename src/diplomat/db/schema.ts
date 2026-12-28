import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { GrantChannel, GrantStatus, type SignInDuration } from '../../models/auth/grant.js';
import { UserRole } from '../../models/auth/owner.js';
import type { Scope } from '../../models/auth/scope.js';
import { DEFAULT_SIGN_IN_CAP, SignInCap } from '../../models/auth/users.js';
import { PrincipalVia } from '../../models/auth/principal.js';
import { AccessTokenKind, type TokenAccess } from '../../models/auth/token.js';
import { AssetClass, AssetPricing } from '../../models/investment/asset.js';
import { BudgetKind, BudgetPeriod, NO_END_MONTH, SINCE_ALWAYS_MONTH } from '../../models/budget.js';
import { DemoCountry } from '../../models/demo/core.js';
import { DashboardSource } from '../../models/dashboard.js';
import { HistoryChangeKind, HistoryRecordType } from '../../models/history.js';
import { DEFAULT_INSTANCE_KIND, InstanceKind } from '../../models/instance.js';
import { InvestmentEventType } from '../../models/investment/core.js';
import { Locale, LocaleSource } from '../../models/locale.js';
import { RecurringPeriod } from '../../models/recurring.js';
import { ClassificationMethod, TransactionStatus } from '../../models/transaction.js';

// A zod 4 enum lists its members as `T[]`; drizzle wants a non-empty tuple. A zod enum is never empty, so this only
// tells the type system what the schema already guarantees.
const columnValues = <T extends string>(options: readonly T[]): [T, ...T[]] => options as [T, ...T[]];

// Owned rows name their user (RESTRICT); shared defaults carry null.
const ownerColumn = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' });
const sharedOrOwnerColumn = () => text('user_id').references(() => users.id, { onDelete: 'restrict' });

export const currencies = sqliteTable('currencies', {
  code: text('code').primaryKey(),
  symbol: text('symbol').notNull(),
  name: text('name').notNull(),
  // Fractional digits for display/rounding (fiat 2, USDC 6, BTC 8) — ADR-026 Phase 1. Defaults to
  // fiat's 2 so the migration backfill needs no per-row logic.
  decimals: integer('decimals').notNull().default(2),
});

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type', { enum: ['checking', 'savings', 'wallet', 'investment', 'credit'] }).notNull(),
  initialBalance: real('initial_balance').notNull().default(0),
  cashBeforeHoldings: real('cash_before_holdings'),
  currency: text('currency')
    .notNull()
    .references(() => currencies.code),
  // Optimistic-concurrency token for the generic versioned unit of work (ADR-021); unread/unbumped
  // by any flow not yet converted off its own repo write method.
  version: integer('version').notNull().default(0),
  userId: ownerColumn(),
});

export const creditCards = sqliteTable('credit_cards', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  closingDay: integer('closing_day').notNull(),
  dueDay: integer('due_day').notNull(),
  limitAmount: real('limit_amount'),
  currency: text('currency')
    .notNull()
    .references(() => currencies.code),
  accountId: text('account_id')
    .notNull()
    .references(() => accounts.id),
  paymentAccountId: text('payment_account_id').references(() => accounts.id),
  version: integer('version').notNull().default(0),
  userId: ownerColumn(),
});

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['expense', 'income', 'both'] }).notNull(),
    parentId: text('parent_id'),
    names: text('names'),
    version: integer('version').notNull().default(0),
    userId: sharedOrOwnerColumn(),
  },
  (t) => [foreignKey({ columns: [t.parentId], foreignColumns: [t.id] })],
);

export const merchants = sqliteTable('merchants', {
  key: text('key').primaryKey(),
});

export const merchantCategory = sqliteTable(
  'merchant_category',
  {
    merchantKey: text('merchant_key')
      .notNull()
      .references(() => merchants.key),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    weight: real('weight').notNull().default(1),
    origin: text('origin', { enum: [ClassificationMethod.enum.rule, ClassificationMethod.enum.history] }).notNull(),
    lastSeen: integer('last_seen'),
    userId: sharedOrOwnerColumn(),
  },
  (t) => [
    // NULLs are distinct in a UNIQUE index, hence one partial index per audience.
    uniqueIndex('merchant_category_shared_key')
      .on(t.merchantKey, t.categoryId)
      .where(sql`${t.userId} IS NULL`),
    index('merchant_category_category').on(t.categoryId, t.userId, t.merchantKey),
    uniqueIndex('merchant_category_user_key')
      .on(t.userId, t.merchantKey, t.categoryId)
      .where(sql`${t.userId} IS NOT NULL`),
    check(
      'merchant_category_origin_owner',
      sql`(${t.origin} = ${sql.raw(`'${ClassificationMethod.enum.rule}'`)} AND ${t.userId} IS NULL) OR (${t.origin} = ${sql.raw(`'${ClassificationMethod.enum.history}'`)} AND ${t.userId} IS NOT NULL)`,
    ),
  ],
);

export const tags = sqliteTable(
  'tags',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    version: integer('version').notNull().default(0),
    userId: ownerColumn(),
  },
  (t) => [uniqueIndex('tags_user_name').on(t.userId, t.name)],
);

export const bills = sqliteTable(
  'bills',
  {
    id: text('id').primaryKey(),
    creditCardId: text('credit_card_id')
      .notNull()
      .references(() => creditCards.id),
    month: integer('month').notNull(),
    year: integer('year').notNull(),
    closeDate: text('close_date').notNull(),
    dueDate: text('due_date').notNull(),
    status: text('status', { enum: ['open', 'closed', 'paid'] }).notNull(),
    version: integer('version').notNull().default(0),
    userId: ownerColumn(),
  },
  (t) => [uniqueIndex('bills_card_month_year').on(t.creditCardId, t.month, t.year)],
);

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    description: text('description').notNull(),
    amount: real('amount').notNull(),
    type: text('type', { enum: ['income', 'expense', 'transfer'] }).notNull(),
    status: text('status', { enum: columnValues(TransactionStatus.options) })
      .notNull()
      .default(TransactionStatus.enum.effective),
    date: text('date').notNull(),
    currency: text('currency')
      .notNull()
      .references(() => currencies.code),
    source: text('source', { enum: ['mcp', 'rest', 'import'] }).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    classificationMethod: text('classification_method', { enum: columnValues(ClassificationMethod.options) }).notNull(),
    confidence: real('confidence').notNull(),
    rawInput: text('raw_input'),
    fromAccountId: text('from_account_id').references(() => accounts.id),
    toAccountId: text('to_account_id').references(() => accounts.id),
    creditCardId: text('credit_card_id').references(() => creditCards.id),
    categoryId: text('category_id').references(() => categories.id),
    subcategoryId: text('subcategory_id').references(() => categories.id),
    merchantKey: text('merchant_key').references(() => merchants.key),
    note: text('note'),
    billId: text('bill_id').references(() => bills.id),
    assetId: text('asset_id').references(() => assets.id),
    version: integer('version').notNull().default(0),
    userId: ownerColumn(),
  },
  (t) => [
    uniqueIndex('transactions_user_idempotency_key').on(t.userId, t.idempotencyKey),
    index('idx_transactions_user_date').on(t.userId, t.date),
    index('idx_transactions_date').on(t.date),
    index('idx_transactions_from_account').on(t.fromAccountId),
    index('idx_transactions_to_account').on(t.toAccountId),
    index('idx_transactions_category').on(t.categoryId),
    index('idx_transactions_status_date').on(t.status, t.date),
    // sub-category requires a parent category
    check('subcategory_requires_category', sql`${t.subcategoryId} IS NULL OR ${t.categoryId} IS NOT NULL`),
  ],
);

export const transactionTags = sqliteTable(
  'transaction_tags',
  {
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.transactionId, t.tagId] }), index('transaction_tags_tag').on(t.tagId)],
);

export const recurringRules = sqliteTable('recurring_rules', {
  id: text('id').primaryKey(),
  description: text('description').notNull(),
  amount: real('amount').notNull(),
  type: text('type', { enum: ['income', 'expense'] }).notNull(),
  period: text('period', { enum: columnValues(RecurringPeriod.options) }).notNull(),
  nextDue: text('next_due').notNull(),
  currency: text('currency')
    .notNull()
    .references(() => currencies.code),
  accountId: text('account_id').references(() => accounts.id),
  categoryId: text('category_id').references(() => categories.id),
  merchantKey: text('merchant_key').references(() => merchants.key),
  version: integer('version').notNull().default(0),
  userId: ownerColumn(),
});

export const dashboards = sqliteTable(
  'dashboards',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    // Nullable — a source: 'file' row resolves content from `path` at read time instead
    // (ADR-027 Phase 2); exactly one of html/path is non-null per source, enforced below.
    html: text('html'),
    source: text('source', { enum: columnValues(DashboardSource.options) })
      .notNull()
      .default(DashboardSource.enum.inline),
    path: text('path'),
    updatedAt: text('updated_at').notNull(),
    version: integer('version').notNull().default(0),
    userId: sharedOrOwnerColumn(),
  },
  (t) => [
    // Unique among the shared defaults and, separately, among each user's own (partial indexes: NULLs are distinct).
    uniqueIndex('dashboards_shared_name')
      .on(t.name)
      .where(sql`${t.userId} IS NULL`),
    uniqueIndex('dashboards_user_name')
      .on(t.userId, t.name)
      .where(sql`${t.userId} IS NOT NULL`),
    check(
      'dashboard_source_owner',
      sql`(${t.source} = 'file' AND ${t.userId} IS NULL) OR (${t.source} = 'inline' AND ${t.userId} IS NOT NULL)`,
    ),
    check(
      'dashboard_source_content',
      sql`(${t.source} = 'inline' AND ${t.html} IS NOT NULL AND ${t.path} IS NULL) OR (${t.source} = 'file' AND ${t.html} IS NULL AND ${t.path} IS NOT NULL)`,
    ),
  ],
);

export const budgets = sqliteTable(
  'budgets',
  {
    id: text('id').primaryKey(),
    // The budgeted node's own id — a top-level category or sub-category (both rows in
    // `categories`); one column, so `UNIQUE` needs no nullable discriminator (Feature Design 015).
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    currency: text('currency')
      .notNull()
      .references(() => currencies.code),
    limitAmount: real('limit_amount').notNull(),
    period: text('period', { enum: columnValues(BudgetPeriod.options) })
      .notNull()
      .default(BudgetPeriod.enum.monthly),
    kind: text('kind', { enum: columnValues(BudgetKind.options) })
      .notNull()
      .default(BudgetKind.enum.ongoing),
    startMonth: text('start_month').notNull().default(SINCE_ALWAYS_MONTH),
    endMonth: text('end_month').notNull().default(NO_END_MONTH),
    version: integer('version').notNull().default(0),
    userId: ownerColumn(),
  },
  (t) => [
    uniqueIndex('budgets_user_target_months').on(
      t.userId,
      t.categoryId,
      t.currency,
      t.period,
      t.kind,
      t.startMonth,
      t.endMonth,
    ),
  ],
);

// The instance-wide singleton; preferences live in user_settings. `max_sign_in_duration` is the longest a stdio
// sign-in may last; `instance_kind` is what this database says it is (`demo` only when the demo seeder made it);
// `demo_seeded_at` is when that seeder finished (null on a standard database, and on an interrupted demo);
// `demo_country` is the data set it seeded (null off the demo, and on a demo seeded before it was recorded).
export const settings = sqliteTable('settings', {
  id: text('id').primaryKey().default('singleton'),
  maxSignInDuration: text('max_sign_in_duration', { enum: columnValues(SignInCap.options) })
    .notNull()
    .default(DEFAULT_SIGN_IN_CAP),
  instanceKind: text('instance_kind', { enum: columnValues(InstanceKind.options) })
    .notNull()
    .default(DEFAULT_INSTANCE_KIND),
  demoSeededAt: text('demo_seeded_at'),
  demoCountry: text('demo_country', { enum: columnValues(DemoCountry.options) }),
  confirmationKey: text('confirmation_key'),
  version: integer('version').notNull().default(0),
});

// One row per user; none means the defaults apply.
export const userSettings = sqliteTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  locale: text('locale', { enum: columnValues(Locale.options) })
    .notNull()
    .default(Locale.enum.en),
  localeSource: text('locale_source', { enum: columnValues(LocaleSource.options) })
    .notNull()
    .default(LocaleSource.enum.default),
  // Nullable — unset means "derive from locale" (pt->BRL, en/es->USD), resolved at read time by
  // logic/locale.ts's resolveBaseCurrency (ADR-026 Phase 2); no DB default, unlike locale/localeSource,
  // since there is no third "explicit vs inferred" source to track here.
  baseCurrency: text('base_currency').references(() => currencies.code),
  version: integer('version').notNull().default(0),
});

export const currencyRates = sqliteTable(
  'currency_rates',
  {
    id: text('id').primaryKey(),
    // 1 unit of fromCode = `rate` units of toCode, as of `asOf` (ADR-026 Phase 2).
    fromCode: text('from_code')
      .notNull()
      .references(() => currencies.code),
    toCode: text('to_code')
      .notNull()
      .references(() => currencies.code),
    rate: real('rate').notNull(),
    asOf: text('as_of').notNull(),
    // Free-text provenance (e.g. "PTAX", "coingecko") — agent-supplied, never validated against a
    // fixed list; nullable since the agent may not always report one.
    source: text('source'),
    version: integer('version').notNull().default(0),
  },
  (t) => [uniqueIndex('currency_rates_from_to').on(t.fromCode, t.toCode)],
);

export const assets = sqliteTable(
  'assets',
  {
    id: text('id').primaryKey(),
    symbol: text('symbol').notNull(),
    exchange: text('exchange').notNull(),
    name: text('name').notNull(),
    assetClass: text('asset_class', { enum: columnValues(AssetClass.options) }).notNull(),
    currency: text('currency')
      .notNull()
      .references(() => currencies.code),
    pricing: text('pricing', { enum: columnValues(AssetPricing.options) }).notNull(),
    version: integer('version').notNull().default(0),
  },
  (t) => [uniqueIndex('assets_symbol_exchange').on(t.symbol, t.exchange)],
);

export const assetPrices = sqliteTable(
  'asset_prices',
  {
    id: text('id').primaryKey(),
    assetId: text('asset_id')
      .notNull()
      .references(() => assets.id),
    price: real('price').notNull(),
    asOf: text('as_of').notNull(),
    source: text('source'),
    version: integer('version').notNull().default(0),
  },
  (t) => [uniqueIndex('asset_prices_asset_as_of').on(t.assetId, t.asOf)],
);

export const investmentEvents = sqliteTable(
  'investment_events',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    assetId: text('asset_id')
      .notNull()
      .references(() => assets.id),
    type: text('type', { enum: columnValues(InvestmentEventType.options) }).notNull(),
    date: text('date').notNull(),
    quantity: real('quantity').notNull(),
    unitCost: real('unit_cost').notNull(),
    fees: real('fees'),
    cashAccountId: text('cash_account_id').references(() => accounts.id),
    ratioFrom: integer('ratio_from'),
    ratioTo: integer('ratio_to'),
    idempotencyKey: text('idempotency_key').notNull(),
    note: text('note'),
    version: integer('version').notNull().default(0),
    userId: ownerColumn(),
  },
  (t) => [
    uniqueIndex('investment_events_user_idempotency_key').on(t.userId, t.idempotencyKey),
    uniqueIndex('investment_events_one_opening')
      .on(t.userId, t.accountId, t.assetId)
      .where(sql`${t.type} = ${sql.raw(`'${InvestmentEventType.enum.opening}'`)}`),
    index('idx_investment_events_user_account').on(t.userId, t.accountId),
    index('idx_investment_events_asset').on(t.assetId),
  ],
);

// ADR-033 §2/§7. `username`/`password_hash` are null until the owner row (inserted by migration on
// every database) is claimed through the setup code; `username` holds the normalized form, so the
// plain UNIQUE index is case-insensitive.
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').unique(),
  passwordHash: text('password_hash'),
  role: text('role', { enum: columnValues(UserRole.options) }).notNull(),
  createdAt: text('created_at').notNull(),
  disabledAt: text('disabled_at'),
  lastLoginAt: text('last_login_at'),
  credentialsChangedAt: text('credentials_changed_at'),
  version: integer('version').notNull().default(0),
});

// An invitation to claim one unclaimed user. Only sha256(code) is stored. Users are disabled, never
// deleted, so both references are RESTRICT: an invite can never outlive its user's row or the admin's.
export const invites = sqliteTable(
  'invites',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    codeHash: text('code_hash').notNull().unique(),
    // Null = issued from the trusted terminal, which acts as no user.
    createdBy: text('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    // At most one unclaimed invite per user: issuing a new one removes the previous in the same batch.
    uniqueIndex('invites_one_open_per_user')
      .on(table.userId)
      .where(sql`${table.usedAt} IS NULL`),
  ],
);

// Only sha256(token) is stored — a database read never yields a usable session.
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  version: integer('version').notNull().default(0),
});

// Only sha256(token) is stored; `prefix` is display-only. `scopes` is a JSON array of the `Scope` enum. `kind` says
// what minted it — a person at the token page (`pat`) or a stdio sign-in (`stdio`, ADR-034), which also records the
// client that asked and the profile it signs in.
export const accessTokens = sqliteTable('access_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: columnValues(AccessTokenKind.options) })
    .notNull()
    .default(AccessTokenKind.enum.pat),
  clientName: text('client_name'),
  profile: text('profile'),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  prefix: text('prefix').notNull(),
  scopes: text('scopes', { mode: 'json' }).$type<Scope[]>().notNull(),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at'),
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),
  version: integer('version').notNull().default(0),
});

export const setupCodes = sqliteTable('setup_codes', {
  id: text('id').primaryKey(),
  codeHash: text('code_hash').notNull().unique(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  version: integer('version').notNull().default(0),
});

// ADR-034 §3: a pending/answered stdio (or `patty login`) sign-in. Only sha256(device code) is stored — the
// plaintext lives in the asking process. The user code is unique among PENDING grants only, so a finished one
// never blocks a fresh code; `user_id` is set by the approval and is whoever approved.
export const clientGrants = sqliteTable(
  'client_grants',
  {
    id: text('id').primaryKey(),
    deviceCodeHash: text('device_code_hash').notNull().unique(),
    userCode: text('user_code').notNull(),
    clientName: text('client_name').notNull(),
    clientVersion: text('client_version').notNull(),
    profile: text('profile').notNull(),
    channel: text('channel', { enum: columnValues(GrantChannel.options) })
      .notNull()
      .default(GrantChannel.enum.stdio),
    hintAccess: text('hint_access').$type<TokenAccess>(),
    hintDuration: text('hint_duration').$type<SignInDuration>(),
    status: text('status', { enum: columnValues(GrantStatus.options) })
      .notNull()
      .default(GrantStatus.enum.pending),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    scopes: text('scopes', { mode: 'json' }).$type<Scope[]>(),
    duration: text('duration').$type<SignInDuration>(),
    createdAt: text('created_at').notNull(),
    approvedAt: text('approved_at'),
    expiresAt: text('expires_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('client_grants_pending_user_code')
      .on(table.userCode)
      .where(sql`${table.status} = ${sql.raw(`'${GrantStatus.enum.pending}'`)}`),
    index('client_grants_user_code_idx').on(table.userCode),
  ],
);

// ADR-036 §1: change notifications between the processes that share this file. Infrastructure, not a domain
// table: no repo, no applier, no `user_id` ownership (the column only says whose change it announces), not in
// `Tenancy`. It holds entity tags, never data; only `diplomat/db/change-events.ts` and the composition root's
// relay and appending bus touch it. Rows live minutes (`CHANGE_EVENT_RETENTION_MS`).
export const changeEvents = sqliteTable(
  'change_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: text('user_id'),
    entities: text('entities').notNull(),
    origin: text('origin').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('change_events_created_at_idx').on(table.createdAt)],
);

// No row refers to a domain row, so history outlives the record, the token and the session it names; rows are only
// added or cleared.
export const historyActions = sqliteTable(
  'history_actions',
  {
    id: text('id').primaryKey(),
    userId: ownerColumn(),
    at: text('at').notNull(),
    via: text('via', { enum: columnValues(PrincipalVia.options) }).notNull(),
    credentialId: text('credential_id'),
    callerName: text('caller_name'),
  },
  (t) => [index('history_actions_user_at').on(t.userId, t.at, t.id)],
);

// `label` and `fields` are JSON. `id` is the order of the changes inside an action.
export const historyChanges = sqliteTable(
  'history_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    actionId: text('action_id')
      .notNull()
      .references(() => historyActions.id, { onDelete: 'cascade' }),
    userId: ownerColumn(),
    recordType: text('record_type', { enum: columnValues(HistoryRecordType.options) }).notNull(),
    recordId: text('record_id').notNull(),
    label: text('label').notNull(),
    change: text('change', { enum: columnValues(HistoryChangeKind.options) }).notNull(),
    currency: text('currency'),
    isDetail: integer('is_detail', { mode: 'boolean' }).notNull(),
    fields: text('fields').notNull(),
  },
  (t) => [
    index('history_changes_action').on(t.actionId, t.id),
    index('history_changes_record').on(t.userId, t.recordType, t.recordId),
  ],
);
