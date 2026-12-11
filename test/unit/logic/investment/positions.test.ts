import { describe, expect, it } from 'vitest';
import * as R from 'remeda';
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

  it('counts a sale of 5e-10 from an empty position as a shortfall, reported unrounded', () => {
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

  it('folds the floating-point residue of a large position to 0: 1e9 sold in thirds', () => {
    const events = [
      openingEvent({ quantity: 1e9, unitCost: 1, date: '2026-01-01' }),
      trade(sell, 's1', '2026-02-01', 333333333.3, 1),
      trade(sell, 's2', '2026-02-02', 333333333.3, 1),
      trade(sell, 's3', '2026-02-03', 333333333.4, 1),
    ];
    const result = positions.timeline(events);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  it('keeps a remainder of 1e-4 on a 1e9 position instead of folding it to 0', () => {
    const events = [
      openingEvent({ quantity: 1e9, unitCost: 1, date: '2026-01-01' }),
      trade(sell, 's', '2026-02-01', 1e9 - 1e-4, 1),
    ];
    const result = positions.timeline(events);
    expect(result.state.quantity).toBeCloseTo(1e-4, 7);
    expect(result.shortfall).toBeNull();
  });

  it('still reports a shortfall of 1e-4 on a large position', () => {
    const events = [
      openingEvent({ quantity: 1e9, unitCost: 1, date: '2026-01-01' }),
      trade(sell, 's', '2026-02-01', 1e9 + 1e-4, 1),
    ];
    const shortfall = positions.timeline(events).shortfall;
    expect(shortfall?.date).toBe('2026-02-01');
    expect(shortfall?.quantity).toBeCloseTo(1e-4, 7);
  });

  const nearlyAllSold = [
    openingEvent({ quantity: 1e9, unitCost: 1, date: '2026-01-01' }),
    trade(sell, 's1', '2026-02-01', 999999999, 1),
  ];

  it('judges a small oversell by the position left, not by its past size: 1e9, sell 999999999, sell 1.00005', () => {
    const result = positions.timeline([...nearlyAllSold, trade(sell, 's2', '2026-02-02', 1.00005, 1)]);
    expect(result.shortfall?.date).toBe('2026-02-02');
    expect(result.shortfall?.quantity).toBeCloseTo(5e-5, 9);
  });

  it('keeps a small real holding left after a big sale: 1e9, sell 999999999, sell 0.99995', () => {
    const result = positions.timeline([...nearlyAllSold, trade(sell, 's2', '2026-02-02', 0.99995, 1)]);
    expect(result.shortfall).toBeNull();
    expect(result.state.quantity).toBeCloseTo(5e-5, 9);
  });

  it('sells 1 held off in 1000 pieces of 0.001 to exactly 0', () => {
    const result = positions.timeline([
      openingEvent({ quantity: 1, unitCost: 8, date: '2026-01-01' }),
      ...R.times(1000, (index) => trade(sell, `s${String(index).padStart(4, '0')}`, '2026-02-01', 0.001, 9)),
    ]);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  const smallSells = (count: number, quantity: number) =>
    R.times(count, (index) => trade(sell, `s${String(index).padStart(3, '0')}`, '2026-02-01', quantity, 9));

  it.each([
    ['1 held, 100 sells of 0.01', 1, 100, 0.01],
    ['10 held, 100 sells of 0.1', 10, 100, 0.1],
    ['7.7 held, 110 sells of 0.07', 7.7, 110, 0.07],
  ])('sells a position off in small pieces to exactly 0: %s', (_name, held, count, quantity) => {
    const result = positions.timeline([
      openingEvent({ quantity: held, unitCost: 8, date: '2026-01-01' }),
      ...smallSells(count, quantity),
    ]);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  it('still ends at exactly 0 after a split between the opening and many small sells', () => {
    const result = positions.timeline([
      openingEvent({ quantity: 3, unitCost: 8, date: '2026-01-01' }),
      splitOf('split', '2026-01-15', 1, 3),
      ...smallSells(90, 0.1),
    ]);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  it('still refuses a real shortfall after many small sells: 1 held, 101 sells of 0.01', () => {
    const result = positions.timeline([
      openingEvent({ quantity: 1, unitCost: 8, date: '2026-01-01' }),
      ...smallSells(101, 0.01),
    ]);
    expect(result.shortfall?.date).toBe('2026-02-01');
    expect(result.shortfall?.quantity).toBeCloseTo(0.01, 8);
  });

  const buysOf = (count: number, quantity: number) =>
    R.times(count, (index) => trade(buy, `b${String(index).padStart(4, '0')}`, '2026-01-02', quantity, 9));

  const folded = (events: ReturnType<typeof trade>[]) => positions.fold(events).quantity;

  it('a position emptied and reopened small gets its own bound: 1e9 sold, 1 bought, 1 + 1e-7 sold is short', () => {
    const result = positions.timeline([
      ...emptied,
      trade(buy, 'b', '2026-03-01', 1, 1),
      trade(sell, 's2', '2026-04-01', 1 + 1e-7, 1),
    ]);
    expect(result.shortfall?.date).toBe('2026-04-01');
    expect(result.shortfall?.quantity).toBeCloseTo(1e-7, 12);
  });

  it('scales the bound up with a split: 1000 buys of 0.001, split 1:1000, the folded units sold end at 0', () => {
    const bought = buysOf(1000, 0.001);
    const split = splitOf('split', '2026-01-03', 1, 1000);
    const quantity = folded([...bought, split]);
    const result = positions.timeline([...bought, split, trade(sell, 's', '2026-02-01', Math.round(quantity), 9)]);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  it('scales the bound down with a split: 1000 buys of 0.001, split 10:1, a real 5e-13 remainder is kept', () => {
    const bought = buysOf(1000, 0.001);
    const split = splitOf('split', '2026-01-03', 10, 1);
    const result = positions.timeline([...bought, split, trade(sell, 's', '2026-02-01', 0.1 - 5e-13, 9)]);
    expect(result.shortfall).toBeNull();
    expect(result.state.quantity).toBeCloseTo(5e-13, 15);
  });

  it.each([
    ['3 buys of 0.1 sold as 0.3', 3, 0.1, 0.3],
    ['1000 buys of 0.001 sold as 1', 1000, 0.001, 1],
  ])('sells accumulated buys whole to exactly 0: %s', (_name, count, quantity, sold) => {
    const result = positions.timeline([...buysOf(count, quantity), trade(sell, 's', '2026-02-01', sold, 9)]);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  it('an awkward split ratio still ends at exactly 0: 5 bought, split 3:7, 11.666666666666666 sold', () => {
    const result = positions.timeline([
      trade(buy, 'b', '2026-01-02', 5, 9),
      splitOf('split', '2026-01-03', 3, 7),
      trade(sell, 's', '2026-02-01', 11.666666666666666, 9),
    ]);
    expect(result.state.quantity).toBe(0);
    expect(result.shortfall).toBeNull();
  });

  const emptied = [
    openingEvent({ quantity: 1e9, unitCost: 1, date: '2026-01-01' }),
    trade(sell, 's1', '2026-02-01', 1e9, 1),
  ];

  it('a sell after the position is fully sold is still short', () => {
    const result = positions.timeline([...emptied, trade(sell, 's2', '2026-03-01', 5e-5, 1)]);
    expect(result.shortfall).toEqual({ date: '2026-03-01', quantity: 5e-5 });
  });

  it('a small re-buy after a full sale gets its own tolerance', () => {
    const result = positions.timeline([
      ...emptied,
      trade(buy, 'b', '2026-03-01', 1e-5, 1),
      trade(sell, 's2', '2026-04-01', 5e-5, 1),
    ]);
    expect(result.shortfall?.date).toBe('2026-04-01');
    expect(result.shortfall?.quantity).toBeCloseTo(4e-5, 10);
  });

  it('keeps a real remainder after a re-buy following a full sale', () => {
    const result = positions.timeline([
      ...emptied,
      trade(buy, 'b', '2026-03-01', 1, 1),
      trade(sell, 's2', '2026-04-01', 1 - 1e-6, 1),
    ]);
    expect(result.state.quantity).toBeCloseTo(1e-6, 10);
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
