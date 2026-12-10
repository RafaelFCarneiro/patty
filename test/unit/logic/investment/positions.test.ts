import { describe, expect, it } from 'vitest';
import { InvestmentEventType } from '../../../../src/models/investment/core.js';
import { openingEvent } from '../../fixtures/investment.js';
import * as investmentEvents from '../../../../src/logic/investment/events.js';
import * as positions from '../../../../src/logic/investment/positions.js';

describe('positions.fold / positions.foldAll — a position is derived, never stored', () => {
  it('an opening sets both quantity and average cost', () => {
    expect(positions.fold([openingEvent({ quantity: 10, unitCost: 8 })])).toEqual({ quantity: 10, avgCost: 8 });
  });

  it('no events is no position', () => {
    expect(positions.fold([])).toEqual({ quantity: 0, avgCost: 0 });
  });

  it('applies events in date order, whatever the order they are given in', () => {
    const early = openingEvent({ id: 'e1', date: '2026-01-01', quantity: 5, unitCost: 4 });
    const late = openingEvent({ id: 'e2', date: '2026-06-01', quantity: 7, unitCost: 6 });
    expect(positions.fold([late, early])).toEqual({ quantity: 7, avgCost: 6 });
  });

  it('folds each account × asset on its own', () => {
    const events = [
      openingEvent({ id: 'e1', accountId: 'acc-1', assetId: 'asset-nu', quantity: 10 }),
      openingEvent({ id: 'e2', accountId: 'acc-2', assetId: 'asset-nu', quantity: 20 }),
      openingEvent({ id: 'e3', accountId: 'acc-1', assetId: 'asset-kncr', quantity: 30 }),
    ];
    expect(positions.foldAll(events).map((p) => [p.accountId, p.assetId, p.quantity])).toEqual([
      ['acc-1', 'asset-nu', 10],
      ['acc-2', 'asset-nu', 20],
      ['acc-1', 'asset-kncr', 30],
    ]);
  });

  it('lists no events as no positions', () => {
    expect(positions.foldAll([])).toEqual([]);
  });

  it('recognizes an opening', () => {
    expect(investmentEvents.isOpening(openingEvent())).toBe(true);
    expect(investmentEvents.isOpening(openingEvent({ type: InvestmentEventType.enum.buy }))).toBe(false);
  });
});

const { buy, sell, split, opening } = InvestmentEventType.enum;

const trade = (type: InvestmentEventType, id: string, date: string, quantity: number, unitCost: number, fees = 0) =>
  openingEvent({ id, type, date, quantity, unitCost, fees, cashAccountId: 'acc-inv' });

const held = (quantity: number, unitCost: number) => openingEvent({ date: '2026-01-01', quantity, unitCost });

const splitOf = (id: string, date: string, ratioFrom: number, ratioTo: number) =>
  openingEvent({ id, type: split, date, quantity: 1, unitCost: 0, ratioFrom, ratioTo });

describe('positions.timeline — buy, sell and split at average cost (Feature Design 023 §2)', () => {
  it('a buy adds the units and blends the price and the fees into the average cost', () => {
    const events = [
      openingEvent({ quantity: 10, unitCost: 8, date: '2026-01-01' }),
      trade(buy, 'b', '2026-02-01', 10, 10, 20),
    ];
    expect(positions.fold(events)).toEqual({ quantity: 20, avgCost: (80 + 100 + 20) / 20 });
  });

  it('a buy with no position starts one at price plus fees per unit', () => {
    expect(positions.fold([trade(buy, 'b', '2026-02-01', 4, 5, 2)])).toEqual({ quantity: 4, avgCost: 5.5 });
  });

  it('a bonus buy at price 0 lowers the average cost', () => {
    const events = [held(10, 10), trade(buy, 'b', '2026-12-01', 10, 0)];
    expect(positions.fold(events)).toEqual({ quantity: 20, avgCost: 5 });
  });

  it('a sell lowers the units, keeps the average cost, and realizes qty·price − fees − qty·avg', () => {
    const sale = trade(sell, 's', '2026-03-01', 4, 12, 1);
    const result = positions.timeline([held(10, 8), sale]);
    expect(result.state).toEqual({ quantity: 6, avgCost: 8 });
    expect(result.realized).toEqual({ s: 4 * 12 - 1 - 4 * 8 });
    expect(result.shortfall).toBeNull();
  });

  it('a partial sell realizes only the units sold, and a loss is negative', () => {
    const result = positions.timeline([held(10, 8), trade(sell, 's', '2026-03-01', 2, 5)]);
    expect(result.realized.s).toBe(-6);
    expect(result.state.quantity).toBe(8);
  });

  it('a sell after a buy uses the blended average, not the opening cost', () => {
    const events = [held(10, 8), trade(buy, 'b', '2026-02-01', 10, 12), trade(sell, 's', '2026-03-01', 5, 11)];
    const result = positions.timeline(events);
    expect(result.state).toEqual({ quantity: 15, avgCost: 10 });
    expect(result.realized.s).toBe(5 * 11 - 5 * 10);
  });

  it('a buy after a full sell starts again at price plus fees per unit, ignoring the old average cost', () => {
    const events = [held(10, 50), trade(sell, 's', '2026-02-01', 10, 60), trade(buy, 'b', '2026-03-01', 4, 5, 2)];
    expect(positions.fold(events)).toEqual({ quantity: 4, avgCost: 5.5 });
  });

  it('a split multiplies the units by to/from and divides the average cost, so the cost basis is unchanged', () => {
    const events = [held(10, 8), splitOf('x', '2026-02-01', 1, 2)];
    expect(positions.fold(events)).toEqual({ quantity: 20, avgCost: 4 });
    expect(positions.fold([held(10, 8), splitOf('y', '2026-02-01', 10, 1)])).toEqual({
      quantity: 1,
      avgCost: 80,
    });
  });

  it('a split after buys applies to everything bought before it, a buy after it is at the new price', () => {
    const events = [
      trade(buy, 'b1', '2026-01-01', 10, 20),
      splitOf('x', '2026-02-01', 1, 2),
      trade(buy, 'b2', '2026-03-01', 20, 5),
    ];
    expect(positions.fold(events)).toEqual({ quantity: 40, avgCost: 7.5 });
  });

  it('puts events that share a date in the order opening, split, buy, sell, then by id', () => {
    const events = [
      trade(sell, 'a-sell', '2026-05-01', 15, 10),
      trade(buy, 'b-buy', '2026-05-01', 5, 10),
      splitOf('c-split', '2026-05-01', 1, 2),
      openingEvent({ id: 'd-opening', type: opening, date: '2026-05-01', quantity: 5, unitCost: 10 }),
      trade(buy, 'a-buy', '2026-05-01', 5, 10),
    ];
    expect(positions.ordered(events).map((event) => event.id)).toEqual([
      'd-opening',
      'c-split',
      'a-buy',
      'b-buy',
      'a-sell',
    ]);
    const result = positions.timeline(events);
    expect(result.shortfall).toBeNull();
    expect(result.state.quantity).toBe(5);
  });

  it('lets a same-day sell see that day’s buys', () => {
    const events = [trade(sell, 's', '2026-05-01', 5, 10), trade(buy, 'b', '2026-05-01', 5, 8)];
    expect(positions.timeline(events).shortfall).toBeNull();
  });

  it('reports the first date the position goes short, and by how much', () => {
    const events = [
      openingEvent({ quantity: 10, unitCost: 8, date: '2026-01-01' }),
      trade(sell, 's1', '2026-02-01', 12, 9),
      trade(sell, 's2', '2026-03-01', 1, 9),
    ];
    expect(positions.timeline(events).shortfall).toEqual({ date: '2026-02-01', quantity: 2 });
  });

  it('counts a sale below the old absolute residue from an empty position as a shortfall, reported unrounded', () => {
    const events = [trade(sell, 's', '2026-02-01', 5e-10, 9)];
    expect(positions.timeline(events).shortfall).toEqual({ date: '2026-02-01', quantity: 5e-10 });
  });

  it.each([
    ['10 sold as 3.3, 3.3, 3.4', [3.3, 3.3, 3.4], 10],
    ['0.3 sold as 0.1 then 0.2', [0.1, 0.2], 0.3],
  ])('still folds floating-point residue to exactly 0 with no shortfall: %s', (_name, sales, held) => {
    const events = [
      openingEvent({ quantity: held, unitCost: 8, date: '2026-01-01' }),
      ...sales.map((quantity, index) => trade(sell, `s${index}`, `2026-02-0${index + 1}`, quantity, 9)),
    ];
    const result = positions.timeline(events);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  it('is short when a sell is dated before the buy that covers it', () => {
    const events = [trade(buy, 'b', '2026-05-02', 5, 8), trade(sell, 's', '2026-05-01', 5, 10)];
    expect(positions.timeline(events).shortfall).toEqual({ date: '2026-05-01', quantity: 5 });
  });

  it('absorbs float residue: selling every fractional unit leaves zero, not a shortfall', () => {
    const events = [trade(buy, 'b', '2026-01-01', 0.1 + 0.2, 10), trade(sell, 's', '2026-01-02', 0.3, 10)];
    const result = positions.timeline(events);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  it('drops a fully sold position from foldAll but keeps what is held', () => {
    const events = [
      openingEvent({ id: 'o1', assetId: 'asset-nu', date: '2026-01-01', quantity: 5, unitCost: 1 }),
      trade(sell, 's1', '2026-03-01', 5, 2),
      openingEvent({ id: 'o2', assetId: 'asset-kncr', quantity: 3, unitCost: 1 }),
    ];
    expect(positions.foldAll(events).map((p) => p.assetId)).toEqual(['asset-kncr']);
  });

  it('keeps the opening type table exhaustive: an opening resets whatever came before it', () => {
    expect(
      positions.fold([
        trade(buy, 'b', '2026-01-01', 1, 1),
        openingEvent({ id: 'z', type: opening, date: '2026-01-01', quantity: 9, unitCost: 2 }),
      ]).quantity,
    ).toBe(10);
  });
});

describe('positions.timeline — an opening is the first event of its position', () => {
  const opening = openingEvent({ id: 'op', quantity: 5, unitCost: 8, date: '2026-02-01' });

  it('flags the earliest event dated before the opening', () => {
    const earlier = trade(buy, 'b', '2026-01-01', 10, 10);
    expect(positions.timeline([opening, earlier]).precedesOpening).toEqual({
      type: 'buy',
      date: '2026-01-01',
      openingDate: '2026-02-01',
    });
  });

  it('accepts trades on or after the opening date, and positions with no opening', () => {
    const sameDay = trade(buy, 'b', '2026-02-01', 10, 10);
    expect(positions.timeline([opening, sameDay]).precedesOpening).toBeNull();
    expect(positions.timeline([trade(buy, 'b', '2026-01-01', 10, 10)]).precedesOpening).toBeNull();
  });
});

describe('positions.countsToday — holdings follow the legs, which settle through today', () => {
  const today = '2026-06-01';
  const future = '2026-06-02';
  const keep = (events: ReturnType<typeof openingEvent>[]) => events.filter(positions.countsToday(today));

  it('drops a buy, a sell and a split dated after today', () => {
    const events = [InvestmentEventType.enum.buy, InvestmentEventType.enum.sell, InvestmentEventType.enum.split].map(
      (type) => openingEvent({ type, date: future }),
    );
    expect(keep(events)).toEqual([]);
  });

  it('keeps an event dated today or before', () => {
    const events = [openingEvent({ type: InvestmentEventType.enum.buy, date: today })];
    expect(keep(events)).toEqual(events);
  });

  it('keeps an opening whatever its date, since its cash conversion is immediate', () => {
    const events = [openingEvent({ date: future })];
    expect(keep(events)).toEqual(events);
  });
});

describe('positions.quoteSplitFactor — a quote taken before a split prices the units after it', () => {
  const split = (date: string, ratioFrom: number, ratioTo: number) =>
    openingEvent({ id: `s-${date}`, type: InvestmentEventType.enum.split, date, ratioFrom, ratioTo });

  it('scales a quote dated before the split by ratioFrom/ratioTo', () => {
    expect(positions.quoteSplitFactor([split('2026-06-10', 1, 2)], '2026-06-01T12:00:00.000Z')).toBe(0.5);
  });

  it('leaves a quote dated on the split date, or after it, as it is', () => {
    expect(positions.quoteSplitFactor([split('2026-06-10', 1, 2)], '2026-06-10T00:00:00.000Z')).toBe(1);
    expect(positions.quoteSplitFactor([split('2026-06-10', 1, 2)], '2026-06-11T00:00:00.000Z')).toBe(1);
  });

  it('compounds every split after the quote and skips the ones before it', () => {
    const splits = [split('2026-05-01', 1, 5), split('2026-06-10', 1, 2), split('2026-06-20', 1, 3)];
    expect(positions.quoteSplitFactor(splits, '2026-06-01T00:00:00.000Z')).toBeCloseTo(1 / 6, 12);
  });

  it('reads a quote written with an offset by its UTC date', () => {
    expect(positions.quoteSplitFactor([split('2026-06-10', 1, 2)], '2026-06-09T22:00:00-03:00')).toBe(1);
  });

  it('reads the quote’s UTC date, not the local one', () => {
    const previousZone = process.env.TZ;
    process.env.TZ = 'America/Sao_Paulo';
    try {
      expect(positions.quoteSplitFactor([split('2026-06-10', 1, 2)], '2026-06-10T00:30:00.000Z')).toBe(1);
      expect(positions.quoteSplitFactor([split('2026-06-10', 1, 2)], '2026-06-09T23:30:00.000Z')).toBe(0.5);
    } finally {
      if (previousZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousZone;
    }
  });
});

describe('positions.openingSplitFactor — a quote in an opening’s units', () => {
  const split = (date: string, ratioFrom: number, ratioTo: number) =>
    openingEvent({ id: `s-${date}`, type: InvestmentEventType.enum.split, date, ratioFrom, ratioTo });
  const factor = (splits: ReturnType<typeof split>[], quoteDay: string, openingDate: string) =>
    positions.openingSplitFactor(splits, `${quoteDay}T12:00:00.000Z`, openingDate);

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

describe('positions.splitsByAsset — once across accounts, as often as one account records it', () => {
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
    const grouped = positions.splitsByAsset([openingEvent(), split('s1'), split('s2', { assetId: 'asset-other' })]);
    expect(Object.keys(grouped)).toEqual(['asset-nu', 'asset-other']);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['s1']);
  });

  it('counts the same split recorded in two accounts once', () => {
    const grouped = positions.splitsByAsset([split('a'), split('b', { accountId: 'acc-two' })]);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['a']);
  });

  it('counts equivalent ratios on one date, in two accounts, once', () => {
    const grouped = positions.splitsByAsset([
      split('a'),
      split('b', { accountId: 'acc-two', ratioFrom: 2, ratioTo: 4 }),
    ]);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['a']);
  });

  it('keeps a split as often as one account records it', () => {
    const grouped = positions.splitsByAsset([split('a'), split('b')]);
    expect(grouped['asset-nu']!.map((event) => event.id)).toEqual(['a', 'b']);
  });

  it('keeps the largest count of any single account across accounts', () => {
    const grouped = positions.splitsByAsset([
      split('a'),
      split('b'),
      split('c', { accountId: 'acc-two' }),
      split('d', { accountId: 'acc-three' }),
    ]);
    expect(grouped['asset-nu']).toHaveLength(2);
  });

  it('keeps the same ratio on another date, or another ratio on the same date', () => {
    const grouped = positions.splitsByAsset([
      split('a'),
      split('b', { date: '2026-06-11' }),
      split('c', { ratioTo: 3 }),
    ]);
    expect(grouped['asset-nu']).toHaveLength(3);
  });
});
