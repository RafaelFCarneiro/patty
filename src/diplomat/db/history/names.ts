import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { HistoryName } from '../../../models/history.js';
import type { Tx } from '../driver.js';
import { accounts, assets, bills, categories, creditCards, tags, transactions } from '../schema.js';
import { visibleWhere } from '../queries/scope.js';
import type { Named } from './columns.js';

const Translations = z.record(z.string(), z.string());

export const categoryNameOf = (name: unknown, names: unknown): HistoryName => ({
  name: z.string().parse(name),
  ...(typeof names === 'string' ? { names: Translations.parse(JSON.parse(names)) } : {}),
});

export const billNameOf = (card: string, month: number, year: number): HistoryName => ({
  name: `${card} ${year}-${String(month).padStart(2, '0')}`,
});

export const accountName: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: accounts.name })
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
  return row;
};

export const cardName: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: creditCards.name })
    .from(creditCards)
    .where(and(eq(creditCards.id, id), eq(creditCards.userId, userId)));
  return row;
};

export const billName: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ card: creditCards.name, month: bills.month, year: bills.year })
    .from(bills)
    .innerJoin(creditCards, eq(creditCards.id, bills.creditCardId))
    .where(and(eq(bills.id, id), eq(bills.userId, userId)));
  return row && billNameOf(row.card, row.month, row.year);
};

export const categoryName: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: categories.name, names: categories.names })
    .from(categories)
    .where(visibleWhere(categories.userId, userId, eq(categories.id, id)));
  return row && categoryNameOf(row.name, row.names);
};

export const tagName: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: tags.name })
    .from(tags)
    .where(and(eq(tags.id, id), eq(tags.userId, userId)));
  return row;
};

export const transactionName: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: transactions.description })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)));
  return row;
};

export const assetName: Named = async (tx, _userId, id) => {
  const [row] = await tx.select({ name: assets.symbol }).from(assets).where(eq(assets.id, id));
  return row;
};

/** A merchant's key is its name. */
export const merchantName = async (_tx: Tx, _userId: string, key: string): Promise<HistoryName> => ({ name: key });

export const assetCurrency = async (tx: Tx, assetId: string): Promise<string | null> => {
  const [row] = await tx.select({ currency: assets.currency }).from(assets).where(eq(assets.id, assetId));
  return row?.currency ?? null;
};
