import { and, eq, isNotNull, ne, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as R from 'remeda';
import * as merchant from '../../logic/merchant.js';
import { LOG_PREFIX } from '../../models/package.js';
import { RECURRING_ENTITY_TAG } from '../../models/recurring.js';
import { TRANSACTION_ENTITY_TAG, TransactionType } from '../../models/transaction.js';
import * as changeEventLog from './change-events.js';
import type { Db, Tx } from './driver.js';
import { merchants, recurringRules, transactions } from './schema.js';
import { BRAND_KEYS, DEFAULT_MERCHANT_RULES } from './seed/merchant-rules.js';

/** The tables that store a merchant, by the entity a change to their rows is announced as. */
const TABLE_OF = { [TRANSACTION_ENTITY_TAG]: transactions, [RECURRING_ENTITY_TAG]: recurringRules };
type Entity = keyof typeof TABLE_OF;

type Stored = { id: string; userId: string; description: string; merchantKey: string | null };
type Repair = { entity: Entity; id: string; userId: string; merchantKey: string };

const BUILT_IN_KEYS: ReadonlySet<string> = new Set(DEFAULT_MERCHANT_RULES.map(({ key }) => key));

/** SQLite caps the variables one statement binds. */
const KEYS_PER_INSERT = 500;

export const SKIPPED_MESSAGE = `${LOG_PREFIX} could not repair merchant names, trying again at the next start:`;
const UNKNOWN_FAILURE = 'unknown failure';

/** Only the database's reason: the error itself quotes the query and its parameters, which carry merchant names.
 *  Without one, the error's kind, which quotes neither. */
const databaseReasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return UNKNOWN_FAILURE;
  return error.cause instanceof Error ? error.cause.message : error.name;
};

export const logSkipped = (error: unknown): void => console.warn(`${SKIPPED_MESSAGE} ${databaseReasonOf(error)}`);

const brandsIn = (description: string) => {
  const normalized = merchant.normalizeMerchant(description);
  return [...BRAND_KEYS]
    .filter((key) => merchant.containsWords(normalized, key))
    .map((merchantKey) => ({ merchantKey, isBrand: true }));
};

/** A missing merchant is only filled where the query selects it: on a card transaction. */
const repairsOf = (entity: Entity, rows: readonly Stored[]): Repair[] =>
  rows.flatMap(({ id, userId, description, merchantKey: stored }) => {
    if (stored !== null && !merchant.isAutoNamed(stored, description, BUILT_IN_KEYS)) return [];
    const merchantKey = merchant.nameOf(description, brandsIn(description));
    return merchantKey && merchantKey !== stored ? [{ entity, id, userId, merchantKey }] : [];
  });

const findTransactionRepairs = async (tx: Tx): Promise<Repair[]> => {
  const rows = await tx
    .select({
      id: transactions.id,
      userId: transactions.userId,
      description: transactions.description,
      merchantKey: transactions.merchantKey,
    })
    .from(transactions)
    .where(
      and(
        ne(transactions.type, TransactionType.enum.transfer),
        or(isNotNull(transactions.merchantKey), isNotNull(transactions.creditCardId)),
      ),
    );
  return repairsOf(TRANSACTION_ENTITY_TAG, rows);
};

const findRuleRepairs = async (tx: Tx): Promise<Repair[]> => {
  const rows = await tx
    .select({
      id: recurringRules.id,
      userId: recurringRules.userId,
      description: recurringRules.description,
      merchantKey: recurringRules.merchantKey,
    })
    .from(recurringRules)
    .where(isNotNull(recurringRules.merchantKey));
  return repairsOf(RECURRING_ENTITY_TAG, rows);
};

const applyRepairs = async (tx: Tx, repairs: readonly Repair[]): Promise<void> => {
  const keys = R.unique(repairs.map(({ merchantKey }) => merchantKey));
  for (const chunk of R.chunk(keys, KEYS_PER_INSERT)) {
    await tx
      .insert(merchants)
      .values(chunk.map((key) => ({ key })))
      .onConflictDoNothing();
  }
  for (const { entity, id, merchantKey } of repairs) {
    const table = TABLE_OF[entity];
    await tx
      .update(table)
      .set({ merchantKey, version: sql`${table.version} + 1` })
      .where(eq(table.id, id));
  }
};

/** A server already running on this database relays these, so its open dashboards refresh. */
const announceRepairs = async (tx: Tx, repairs: readonly Repair[]): Promise<void> => {
  const origin = randomUUID();
  const createdAt = new Date().toISOString();
  for (const [userId, own] of R.entries(R.groupBy(repairs, (repair) => repair.userId))) {
    const event = { userId, entities: R.unique(own.map((repair) => repair.entity)) };
    await changeEventLog.insertRow(tx, { event, origin, createdAt });
  }
};

/** Renames the merchants PATTY chose by itself, every user's. SQL cannot reproduce the normalization, so no
 *  migration. */
export const repairMerchants = (db: Db): Promise<void> =>
  db.transaction(async (tx) => {
    const repairs = [...(await findTransactionRepairs(tx)), ...(await findRuleRepairs(tx))];
    if (repairs.length === 0) return;
    await applyRepairs(tx, repairs);
    await announceRepairs(tx, repairs);
  });
