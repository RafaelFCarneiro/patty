import { describe, expect, it, vi } from 'vitest';
import { aggregateSpending } from '../../../src/controllers/aggregate.js';
import type { Deps } from '../../../src/controllers/deps.js';
import {
  AggregateSpendingSchema,
  aggregateErrors,
  type ResolvedAggregateSpending,
} from '../../../src/models/aggregate.js';
import { periodErrors } from '../../../src/models/date.js';
import { Locale } from '../../../src/models/locale.js';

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
  ['a range only', { from: '2026-09-01' }, { from: '2026-09-01', to: null }],
] as const;

const depsWith = (aggregate: Deps['transactions']['aggregate']): Deps =>
  ({
    locale: async () => Locale.enum.en,
    currencies: { list: async () => [] },
    transactions: { aggregate },
  }) as unknown as Deps;

const inputOf = (period: object) =>
  AggregateSpendingSchema.parse({
    groupBy: 'category',
    metric: 'sum',
    sort: 'desc',
    limit: 50,
    ...period,
  }) as ResolvedAggregateSpending;

describe('aggregateSpending — period', () => {
  it.each(PARTIAL)('refuses %s without reading', async (_, period) => {
    const aggregate = vi.fn();
    const result = await aggregateSpending(depsWith(aggregate), inputOf(period));
    expect(result._unsafeUnwrapErr()).toEqual(periodErrors.partialPeriod);
    expect(aggregate).not.toHaveBeenCalled();
  });

  it.each(COMBINED)('refuses a month and year beside %s without reading', async (_, period) => {
    const aggregate = vi.fn();
    const result = await aggregateSpending(depsWith(aggregate), inputOf(period));
    expect(result._unsafeUnwrapErr()).toEqual(periodErrors.exclusivePeriodRange);
    expect(aggregate).not.toHaveBeenCalled();
  });

  it.each(COMPLETE)('aggregates with %s', async (_, period, range) => {
    const aggregate = vi.fn(async () => []);
    const result = await aggregateSpending(depsWith(aggregate), inputOf(period));
    expect(result.isOk()).toBe(true);
    expect(aggregate).toHaveBeenCalledWith(expect.objectContaining(range));
  });

  it('still refuses no period at all', async () => {
    const result = await aggregateSpending(depsWith(vi.fn()), inputOf({}));
    expect(result._unsafeUnwrapErr()).toEqual(aggregateErrors.missingPeriod);
  });
});
