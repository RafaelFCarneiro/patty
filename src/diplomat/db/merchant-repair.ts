import { and, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as R from 'remeda';
import * as merchant from '../../logic/merchant.js';
import { LOG_PREFIX } from '../../models/package.js';
import { RECURRING_ENTITY_TAG } from '../../models/recurring.js';
import { TRANSACTION_ENTITY_TAG, TransactionType } from '../../models/transaction.js';
import * as changeEventLog from './change-events.js';
import type { Db, Tx } from './driver.js';
import { merchants, recurringRules, transactions } from './schema.js';
import { BRAND_KEYS, BUILT_IN_KEYS } from './seed/merchant-rules.js';

const MERCHANT_TABLES = { [TRANSACTION_ENTITY_TAG]: transactions, [RECURRING_ENTITY_TAG]: recurringRules };
type Entity = keyof typeof MERCHANT_TABLES;

type Stored = { id: string; userId: string; description: string; merchantKey: string | null };
type Repair = { entity: Entity; id: string; userId: string; merchantKey: string };
type Reader = Pick<Db, 'select'>;

const SEED_KEYS = { builtInKeys: BUILT_IN_KEYS, brandKeys: BRAND_KEYS };

/** SQLite caps the variables one statement binds. */
const VALUES_PER_STATEMENT = 500;

export const SKIPPED_MESSAGE = `${LOG_PREFIX} could not repair merchant names, trying again at the next start:`;
const UNKNOWN_FAILURE = 'unknown failure';

/** Only the database's reason: the error itself quotes the query and its parameters, which carry merchant names.
 *  Without one, the error's kind, which quotes neither. */
const databaseReasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return UNKNOWN_FAILURE;
  return error.cause instanceof Error ? error.cause.message : error.name;
};

export const logSkipped = (error: unknown): void => console.warn(`${SKIPPED_MESSAGE} ${databaseReasonOf(error)}`);

const repairsOf = (entity: Entity, rows: readonly Stored[]): Repair[] =>
  rows.flatMap(({ id, userId, description, merchantKey: stored }) => {
    const merchantKey = merchant.repairedName(stored, description, SEED_KEYS);
    return merchantKey ? [{ entity, id, userId, merchantKey }] : [];
  });

const findTransactionRepairs = async (db: Reader): Promise<Repair[]> => {
  const rows = await db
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

const findRuleRepairs = async (db: Reader): Promise<Repair[]> => {
  const rows = await db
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

const findRepairs = async (db: Reader): Promise<Repair[]> => [
  ...(await findTransactionRepairs(db)),
  ...(await findRuleRepairs(db)),
];

const applyRepairs = async (tx: Tx, repairs: readonly Repair[]): Promise<void> => {
  const keys = R.unique(repairs.map(({ merchantKey }) => merchantKey));
  for (const chunk of R.chunk(keys, VALUES_PER_STATEMENT)) {
    await tx
      .insert(merchants)
      .values(chunk.map((key) => ({ key })))
      .onConflictDoNothing();
  }
  const sameName = R.groupBy(repairs, ({ entity, merchantKey }) => `${entity}:${merchantKey}`);
  for (const group of R.values(sameName)) {
    const [{ entity, merchantKey }] = group;
    const table = MERCHANT_TABLES[entity];
    const ids = group.map(({ id }) => id);
    for (const chunk of R.chunk(ids, VALUES_PER_STATEMENT)) {
      await tx
        .update(table)
        .set({ merchantKey, version: sql`${table.version} + 1` })
        .where(inArray(table.id, chunk));
    }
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
export const repairMerchants = async (db: Db): Promise<void> => {
  // A transaction takes the write lock at once: only open one when there is something to write.
  if ((await findRepairs(db)).length === 0) return;
  await db.transaction(async (tx) => {
    const repairs = await findRepairs(tx);
    if (repairs.length === 0) return;
    await applyRepairs(tx, repairs);
    await announceRepairs(tx, repairs);
  });
};
