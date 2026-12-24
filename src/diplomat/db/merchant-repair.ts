import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as R from 'remeda';
import * as merchant from '../../logic/merchant.js';
import { LOG_PREFIX } from '../../models/package.js';
import { TRANSACTION_ENTITY_TAG, TransactionType } from '../../models/transaction.js';
import * as changeEventLog from './change-events.js';
import type { Db, Tx } from './driver.js';
import { merchants, transactions } from './schema.js';

type Repair = { id: string; userId: string; merchantKey: string };

/** SQLite caps the variables one statement binds. */
const KEYS_PER_INSERT = 500;

export const SKIPPED_MESSAGE = `${LOG_PREFIX} could not repair card merchants, trying again at the next start:`;
const UNKNOWN_FAILURE = 'unknown failure';

/** Only the database's reason: the error itself quotes the query and its parameters, which carry merchant names.
 *  Without one, the error's kind, which quotes neither. */
const databaseReasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return UNKNOWN_FAILURE;
  return error.cause instanceof Error ? error.cause.message : error.name;
};

export const logSkipped = (error: unknown): void => console.warn(`${SKIPPED_MESSAGE} ${databaseReasonOf(error)}`);

const findRepairs = async (tx: Tx): Promise<Repair[]> => {
  const rows = await tx
    .select({ id: transactions.id, userId: transactions.userId, description: transactions.description })
    .from(transactions)
    .where(
      and(
        isNotNull(transactions.creditCardId),
        ne(transactions.type, TransactionType.enum.transfer),
        isNull(transactions.merchantKey),
      ),
    );
  return rows.flatMap(({ id, userId, description }) => {
    const merchantKey = merchant.keyOf(description);
    return merchantKey ? [{ id, userId, merchantKey }] : [];
  });
};

const applyRepairs = async (tx: Tx, repairs: readonly Repair[]): Promise<void> => {
  const keys = R.unique(repairs.map(({ merchantKey }) => merchantKey));
  for (const chunk of R.chunk(keys, KEYS_PER_INSERT)) {
    await tx
      .insert(merchants)
      .values(chunk.map((key) => ({ key })))
      .onConflictDoNothing();
  }
  for (const { id, merchantKey } of repairs) {
    await tx
      .update(transactions)
      .set({ merchantKey, version: sql`${transactions.version} + 1` })
      .where(and(eq(transactions.id, id), isNull(transactions.merchantKey)));
  }
};

/** A server already running on this database relays these, so its open dashboards refresh. */
const announceRepairs = async (tx: Tx, repairs: readonly Repair[]): Promise<void> => {
  const origin = randomUUID();
  const createdAt = new Date().toISOString();
  for (const userId of R.unique(repairs.map((repair) => repair.userId))) {
    const event = { userId, entities: [TRANSACTION_ENTITY_TAG] };
    await changeEventLog.insertRow(tx, { event, origin, createdAt });
  }
};

/** Card purchases stored without a merchant, every user's. SQL cannot reproduce the normalization, so no migration. */
export const repairCardMerchants = (db: Db): Promise<void> =>
  db.transaction(async (tx) => {
    const repairs = await findRepairs(tx);
    if (repairs.length === 0) return;
    await applyRepairs(tx, repairs);
    await announceRepairs(tx, repairs);
  });
