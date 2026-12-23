import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import * as R from 'remeda';
import * as merchant from '../../logic/merchant.js';
import { TransactionType } from '../../models/transaction.js';
import type { Db, Tx } from './driver.js';
import { merchants, transactions } from './schema.js';

type Repair = { id: string; merchantKey: string };

const findRepairs = async (tx: Tx): Promise<Repair[]> => {
  const rows = await tx
    .select({ id: transactions.id, description: transactions.description })
    .from(transactions)
    .where(
      and(
        isNotNull(transactions.creditCardId),
        ne(transactions.type, TransactionType.enum.transfer),
        isNull(transactions.merchantKey),
      ),
    );
  return rows.flatMap(({ id, description }) => {
    const merchantKey = merchant.keyOf(description);
    return merchantKey ? [{ id, merchantKey }] : [];
  });
};

const applyRepairs = async (tx: Tx, repairs: readonly Repair[]): Promise<void> => {
  const keys = R.unique(repairs.map(({ merchantKey }) => merchantKey));
  await tx
    .insert(merchants)
    .values(keys.map((key) => ({ key })))
    .onConflictDoNothing();
  for (const { id, merchantKey } of repairs) {
    await tx
      .update(transactions)
      .set({ merchantKey, version: sql`${transactions.version} + 1` })
      .where(and(eq(transactions.id, id), isNull(transactions.merchantKey)));
  }
};

/** Card purchases stored without a merchant, every user's. SQL cannot reproduce the normalization, so no migration. */
export const repairCardMerchants = (db: Db): Promise<void> =>
  db.transaction(async (tx) => {
    const repairs = await findRepairs(tx);
    if (repairs.length > 0) await applyRepairs(tx, repairs);
  });
