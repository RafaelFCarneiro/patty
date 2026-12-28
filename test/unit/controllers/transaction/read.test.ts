import { describe, expect, it, vi } from 'vitest';
import type { Deps } from '../../../../src/controllers/deps.js';
import { searchTransactions } from '../../../../src/controllers/transaction/read.js';
import { periodErrors } from '../../../../src/models/date.js';
import { Locale } from '../../../../src/models/locale.js';
import { SearchTransactionsSchema } from '../../../../src/models/transaction.js';

const PARTIAL = [
  ['a month alone', { month: 9 }],
  ['a year alone', { year: 2026 }],
  ['a month beside from', { month: 9, from: '2026-09-01' }],
  ['a year beside from', { year: 2026, from: '2026-09-01' }],
] as const;

const COMBINED = [
  ['from', { month: 9, year: 2026, from: '2026-01-01' }],
  ['to', { month: 9, year: 2026, to: '2027-01-01' }],
  ['a whole range', { month: 9, year: 2026, from: '2026-01-01', to: '2027-01-01' }],
] as const;

const COMPLETE = [
  ['month and year', { month: 9, year: 2026 }, { from: '2026-09-01', to: '2026-10-01' }],
  ['neither', {}, { from: null, to: null }],
] as const;

const inputOf = (period: object) => SearchTransactionsSchema.parse({ sort: 'date', dir: 'desc', limit: 50, ...period });

const depsWith = (search: Deps['transactions']['search']): Deps =>
  ({ locale: async () => Locale.enum.en, transactions: { search } }) as unknown as Deps;

describe('searchTransactions — period', () => {
  it.each(PARTIAL)('refuses %s without searching', async (_, period) => {
    const search = vi.fn();
    const result = await searchTransactions(depsWith(search), inputOf(period));
    expect(result._unsafeUnwrapErr()).toEqual(periodErrors.partialPeriod);
    expect(search).not.toHaveBeenCalled();
  });

  it.each(COMBINED)('refuses a month and year beside %s without searching', async (_, period) => {
    const search = vi.fn();
    const result = await searchTransactions(depsWith(search), inputOf(period));
    expect(result._unsafeUnwrapErr()).toEqual(periodErrors.exclusivePeriodRange);
    expect(search).not.toHaveBeenCalled();
  });

  it.each(COMPLETE)('searches with %s', async (_, period, range) => {
    const search = vi.fn(async () => ({ items: [], hasMore: false }));
    const result = await searchTransactions(depsWith(search), inputOf(period));
    expect(result.isOk()).toBe(true);
    expect(search).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(range));
  });
});
