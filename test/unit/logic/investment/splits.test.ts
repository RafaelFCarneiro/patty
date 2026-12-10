import { describe, expect, it } from 'vitest';
import { InvestmentEventType } from '../../../../src/models/investment/core.js';
import { openingEvent } from '../../fixtures/investment.js';
import * as splits from '../../../../src/logic/investment/splits.js';

describe('splits.quoteFactor — a quote taken before a split prices the units after it', () => {
  const split = (date: string, ratioFrom: number, ratioTo: number) =>
    openingEvent({ id: `s-${date}`, type: InvestmentEventType.enum.split, date, ratioFrom, ratioTo });

  it('scales a quote dated before the split by ratioFrom/ratioTo', () => {
    expect(splits.quoteFactor([split('2026-06-10', 1, 2)], '2026-06-01T12:00:00.000Z')).toBe(0.5);
  });

  it('leaves a quote dated on the split date, or after it, as it is', () => {
    expect(splits.quoteFactor([split('2026-06-10', 1, 2)], '2026-06-10T00:00:00.000Z')).toBe(1);
    expect(splits.quoteFactor([split('2026-06-10', 1, 2)], '2026-06-11T00:00:00.000Z')).toBe(1);
  });

  it('compounds every split after the quote and skips the ones before it', () => {
    const recorded = [split('2026-05-01', 1, 5), split('2026-06-10', 1, 2), split('2026-06-20', 1, 3)];
    expect(splits.quoteFactor(recorded, '2026-06-01T00:00:00.000Z')).toBeCloseTo(1 / 6, 12);
  });

  it('reads a quote written with an offset by its UTC date', () => {
    expect(splits.quoteFactor([split('2026-06-10', 1, 2)], '2026-06-09T22:00:00-03:00')).toBe(1);
  });

  it('reads the quote’s UTC date, not the local one', () => {
    const previousZone = process.env.TZ;
    process.env.TZ = 'America/Sao_Paulo';
    try {
      expect(splits.quoteFactor([split('2026-06-10', 1, 2)], '2026-06-10T00:30:00.000Z')).toBe(1);
      expect(splits.quoteFactor([split('2026-06-10', 1, 2)], '2026-06-09T23:30:00.000Z')).toBe(0.5);
    } finally {
      if (previousZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousZone;
    }
  });
});

describe('splits.openingFactor — a quote in an opening’s units', () => {
  const split = (date: string, ratioFrom: number, ratioTo: number) =>
    openingEvent({ id: `s-${date}`, type: InvestmentEventType.enum.split, date, ratioFrom, ratioTo });
  const factor = (recorded: ReturnType<typeof split>[], quoteDay: string, openingDate: string) =>
    splits.openingFactor(recorded, `${quoteDay}T12:00:00.000Z`, openingDate);

  it('applies a split between the quote and the opening', () => {
    expect(factor([split('2026-06-10', 1, 2)], '2026-06-01', '2026-06-20')).toBe(0.5);
  });

  it('leaves a quote alone when no split lies between it and the opening', () => {
    expect(factor([], '2026-06-01', '2026-06-20')).toBe(1);
    expect(factor([split('2026-05-01', 1, 2), split('2026-07-01', 1, 2)], '2026-06-01', '2026-06-20')).toBe(1);
  });

  it('does not apply a split dated on the opening date: the fold already puts the opening before it', () => {
    expect(factor([split('2026-06-20', 1, 2)], '2026-06-19', '2026-06-20')).toBe(1);
  });

  it('multiplies a backdated opening’s quote back across a split that came after the opening', () => {
    expect(factor([split('2026-06-10', 1, 2)], '2026-06-20', '2026-06-01')).toBe(2);
    expect(factor([split('2026-06-10', 1, 2)], '2026-06-10', '2026-06-01')).toBe(2);
  });

  it('undoes a split on the opening date for a quote taken after it', () => {
    expect(factor([split('2026-06-10', 1, 2)], '2026-06-20', '2026-06-10')).toBe(2);
  });

  it('ignores a split before a backdated opening and one after the quote', () => {
    expect(factor([split('2026-05-01', 1, 2), split('2026-07-01', 1, 2)], '2026-06-20', '2026-06-01')).toBe(1);
  });
});

describe('splits.byAsset — once across accounts, as often as one account records it', () => {
  const split = (id: string, overrides = {}) =>
    openingEvent({
      id,
      type: InvestmentEventType.enum.split,
      date: '2026-06-10',
      ratioFrom: 1,
      ratioTo: 2,
      ...overrides,
    });

  it('keeps only splits, grouped by asset', () => {
    const grouped = splits.byAsset([openingEvent(), split('s1'), split('s2', { assetId: 'asset-other' })]);
    expect(Object.keys(grouped)).toEqual(['asset-nu', 'asset-other']);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['s1']);
  });

  it('counts the same split recorded in two accounts once', () => {
    const grouped = splits.byAsset([split('a'), split('b', { accountId: 'acc-two' })]);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['a']);
  });

  it('counts equivalent ratios on one date, in two accounts, once', () => {
    const grouped = splits.byAsset([split('a'), split('b', { accountId: 'acc-two', ratioFrom: 2, ratioTo: 4 })]);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['a']);
  });

  it('keeps a split as often as one account records it', () => {
    const grouped = splits.byAsset([split('a'), split('b')]);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['a', 'b']);
  });

  it('keeps the largest count of any single account across accounts', () => {
    const grouped = splits.byAsset([
      split('a'),
      split('b'),
      split('c', { accountId: 'acc-two' }),
      split('d', { accountId: 'acc-three' }),
    ]);
    expect(grouped['asset-nu']).toHaveLength(2);
  });

  it('keeps the same ratio on another date, or another ratio on the same date', () => {
    const grouped = splits.byAsset([split('a'), split('b', { date: '2026-06-11' }), split('c', { ratioTo: 3 })]);
    expect(grouped['asset-nu']).toHaveLength(3);
  });
});
