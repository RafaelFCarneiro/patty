import { TransactionViewSchema } from '../../../src/models/transaction.js';
import { contract, PATH } from './api-contract.js';
import { TRANSACTION } from './api-examples.js';

// What the comparative and projections dashboards share: a month of entries as /api/transactions answers them.

/** An entry of the API's own shape: the example, with the fields a test varies. */
export const view = (overrides: Record<string, unknown> = {}) =>
  TransactionViewSchema.parse({ ...TRANSACTION, ...overrides });

export type View = ReturnType<typeof view>;

const requestedMonth = (url: string) => {
  const query = new URLSearchParams(url.split('?')[1]);
  return `${query.get('year')}-${String(query.get('month')).padStart(2, '0')}`;
};

/** The API with the entries of each month (`YYYY-MM`) as one page, and the same page for any month not named. */
export const apiOfMonths = (byMonth: Record<string, View[]>, fallback: View[] = []) =>
  contract().serve('GET', PATH.transactions, (url: string) => ({ items: byMonth[requestedMonth(url)] ?? fallback }));

/** The API answering every month with the same entries. */
export const apiOfEntries = (items: View[]) => apiOfMonths({}, items);

/** The API walking a cursor: the first page names the next, the last names none. */
export const apiOfPages = (first: View[], last: View[]) =>
  contract().serve('GET', PATH.transactions, (url: string) =>
    url.includes('cursor=page-2') ? { items: last } : { items: first, nextCursor: 'page-2' },
  );

/** The reply of the API for a month without entries. */
export const EMPTY_PAGE = { items: [] };
