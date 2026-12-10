import { describe, expect, it } from 'vitest';
import { InvestmentEventType } from '../../../../src/models/investment/core.js';
import * as legs from '../../../../src/logic/investment/legs.js';
import { openingEvent } from '../../fixtures/investment.js';

const buy = (overrides = {}) =>
  openingEvent({ id: 'b', type: InvestmentEventType.enum.buy, quantity: 10, unitCost: 5, fees: 2, ...overrides });
const sell = (overrides = {}) =>
  openingEvent({ id: 's', type: InvestmentEventType.enum.sell, quantity: 4, unitCost: 6, fees: 1, ...overrides });

describe('buyLeg / sellLeg — the cash a trade moves', () => {
  it('a buy takes quantity × price plus fees out, a sell puts quantity × price less fees in', () => {
    expect(legs.buyLeg(buy())).toBe(52);
    expect(legs.sellLeg(sell())).toBe(23);
  });

  it('no fees recorded is no fees', () => {
    expect(legs.buyLeg(buy({ fees: null }))).toBe(50);
    expect(legs.sellLeg(sell({ fees: null }))).toBe(24);
  });
});

describe('through — the legs dated on or before a date', () => {
  const trades = [buy({ date: '2026-11-10' }), sell({ date: '2026-11-12' }), buy({ id: 'b2', date: '2026-11-20' })];

  it('counts a leg dated on the date itself and none after it', () => {
    expect(legs.through(trades, '2026-11-10')).toEqual({ buyLegs: 52, sellLegs: 0 });
    expect(legs.through(trades, '2026-11-09')).toEqual({ buyLegs: 0, sellLegs: 0 });
    expect(legs.through(trades, '2026-11-12')).toEqual({ buyLegs: 52, sellLegs: 23 });
  });

  it('sums every leg of a side', () => {
    expect(legs.through(trades, '2026-11-30')).toEqual({ buyLegs: 104, sellLegs: 23 });
  });

  it('ignores events that are not a buy or a sell', () => {
    expect(legs.through([openingEvent({ date: '2026-11-01' })], '2026-11-30')).toEqual({ buyLegs: 0, sellLegs: 0 });
  });
});

describe('ahead — the net still to move after today, through a horizon', () => {
  const trades = [sell({ date: '2026-11-18' }), buy({ date: '2026-11-25' }), buy({ id: 'b2', date: '2026-12-10' })];

  it('does not count a leg dated today: it is already in the balance', () => {
    expect(legs.ahead(trades, '2026-11-18', '2026-11-18')).toBe(0);
  });

  it('counts the legs after today up to and including the horizon', () => {
    expect(legs.ahead(trades, '2026-11-18', '2026-11-25')).toBe(-52);
    expect(legs.ahead(trades, '2026-11-18', '2026-12-31')).toBe(-104);
  });
});

describe('cashAccountIds — the cash accounts a write reads for their version', () => {
  it('keeps each id once and drops the absent ones and the investment account itself', () => {
    expect(legs.cashAccountIds('inv', ['c1', null, undefined, 'inv', 'c1', 'c2'])).toEqual(['c1', 'c2']);
  });
});

describe('cashAccountId — the single cash account a write reads for its version', () => {
  it('is the id given, and none for an absent id or the investment account itself', () => {
    expect(legs.cashAccountId('inv', 'c1')).toBe('c1');
    expect(legs.cashAccountId('inv', 'inv')).toBeUndefined();
    expect(legs.cashAccountId('inv', null)).toBeUndefined();
    expect(legs.cashAccountId('inv', undefined)).toBeUndefined();
  });
});
