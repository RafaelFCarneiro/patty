import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { LocalizedNamesSchema } from '../../../models/category.js';
import type { HistoryName } from '../../../models/history.js';
import type { Tx } from '../driver.js';
import { accounts, assets, bills, categories, creditCards } from '../schema.js';
import { visibleWhere } from '../queries/scope.js';
import type { Named } from './columns.js';

export const categoryName = (name: unknown, names: unknown): HistoryName => {
  const translations = typeof names === 'string' ? LocalizedNamesSchema.parse(JSON.parse(names)) : null;
  return { name: z.string().parse(name), ...(translations ? { names: translations } : {}) };
};

export const billName = (card: string, month: number, year: number): HistoryName => ({
  name: `${card} ${year}-${String(month).padStart(2, '0')}`,
});

export const account: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: accounts.name })
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
  return row;
};

export const card: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: creditCards.name })
    .from(creditCards)
    .where(and(eq(creditCards.id, id), eq(creditCards.userId, userId)));
  return row;
};

export const bill: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ card: creditCards.name, month: bills.month, year: bills.year })
    .from(bills)
    .innerJoin(creditCards, and(eq(creditCards.id, bills.creditCardId), eq(creditCards.userId, userId)))
    .where(and(eq(bills.id, id), eq(bills.userId, userId)));
  return row && billName(row.card, row.month, row.year);
};

export const category: Named = async (tx, userId, id) => {
  const [row] = await tx
    .select({ name: categories.name, names: categories.names })
    .from(categories)
    .where(visibleWhere(categories.userId, userId, eq(categories.id, id)));
  return row && categoryName(row.name, row.names);
};

export const asset: Named = async (tx, _userId, id) => {
  const [row] = await tx.select({ name: assets.symbol }).from(assets).where(eq(assets.id, id));
  return row;
};

/** A merchant's key is its name. */
export const merchant = async (_tx: Tx, _userId: string, key: string): Promise<HistoryName> => ({ name: key });

export const assetCurrency = async (tx: Tx, assetId: string): Promise<string | null> => {
  const [row] = await tx.select({ currency: assets.currency }).from(assets).where(eq(assets.id, assetId));
  return row?.currency ?? null;
};
