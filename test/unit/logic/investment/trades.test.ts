import { describe, expect, it } from 'vitest';
import * as trades from '../../../../src/logic/investment/trades.js';
import { AccountType } from '../../../../src/models/account.js';
import {
  InvestmentEventType,
  investmentErrors,
  type EventFacts,
  type InvestmentEvent,
  type TradeInput,
} from '../../../../src/models/investment/core.js';
import { investmentAccount, kncrAsset, nuAsset, openingEvent } from '../../fixtures/investment.js';

const { buy, sell } = InvestmentEventType.enum;

const INPUT: TradeInput = { account: 'Nu', asset: 'NU', quantity: 4, price: 12, fees: 1, date: '2026-03-01' };
const DRAFT = { id: 'event-new', account: investmentAccount(), asset: nuAsset(), cash: investmentAccount() };
const OPENING = openingEvent({ date: '2026-01-01', quantity: 10, unitCost: 8 });

const facts = (candidate: InvestmentEvent, overrides: Partial<EventFacts> = {}): EventFacts => ({
  candidate,
  idempotencyKey: trades.buildKey(candidate),
  recorded: undefined,
  events: [OPENING],
  account: investmentAccount(),
  asset: nuAsset(),
  cash: investmentAccount(),
  ...overrides,
});

describe('trades.buildTrade / splitEvent', () => {
  it('a trade stores its price as the unit cost, its fees (default 0) and the cash account', () => {
    expect(trades.buildTrade(sell, DRAFT, INPUT)).toEqual({
      id: 'event-new',
      accountId: 'acc-inv',
      assetId: 'asset-nu',
      type: 'sell',
      date: '2026-03-01',
      quantity: 4,
      unitCost: 12,
      fees: 1,
      cashAccountId: 'acc-inv',
      ratioFrom: null,
      ratioTo: null,
      note: null,
    });
    expect(trades.buildTrade(buy, DRAFT, { ...INPUT, fees: undefined, note: 'n' })).toMatchObject({
      fees: 0,
      note: 'n',
    });
  });

  it('a split stores its ratio and the inert quantity and cost every event carries', () => {
    expect(
      trades.buildSplit(DRAFT, { account: 'Nu', asset: 'NU', ratioFrom: 1, ratioTo: 2, date: '2026-04-01' }),
    ).toMatchObject({
      type: 'split',
      quantity: 1,
      unitCost: 0,
      fees: null,
      cashAccountId: null,
      ratioFrom: 1,
      ratioTo: 2,
    });
  });
});

describe('trades.buildKey — fees and the cash account are not part of the identity', () => {
  const sale = trades.buildTrade(sell, DRAFT, INPUT);

  it('is the same for other fees or another cash account, and differs by the discriminator', () => {
    const other = trades.buildTrade(sell, { ...DRAFT, cash: { id: 'acc-cash' } }, { ...INPUT, fees: 9 });
    expect(trades.buildKey(other)).toBe(trades.buildKey(sale));
    expect(trades.buildKey(sale, 'second')).not.toBe(trades.buildKey(sale));
  });

  it('keeps a quote finer than a cent apart', () => {
    const fine = trades.buildTrade(sell, DRAFT, { ...INPUT, price: 12.0004 });
    expect(trades.buildKey(fine)).not.toBe(trades.buildKey(sale));
  });
});

describe('trades.decide', () => {
  it('plans a new sell: created, realized P&L on the timeline, the position after', () => {
    const sale = trades.buildTrade(sell, DRAFT, INPUT);
    const plan = trades.decide(facts(sale))._unsafeUnwrap();
    expect(plan.created).toBe(true);
    expect(plan.timeline.state).toEqual({ quantity: 6, avgCost: 8 });
    expect(plan.timeline.realized['event-new']).toBe(4 * 12 - 1 - 4 * 8);
  });

  it('answers a recorded event as it is stored, without counting it twice', () => {
    const recorded = { ...trades.buildTrade(sell, { ...DRAFT, id: 'stored' }, INPUT) };
    const plan = trades
      .decide(facts(trades.buildTrade(sell, DRAFT, INPUT), { recorded, events: [OPENING, recorded] }))
      ._unsafeUnwrap();
    expect(plan.created).toBe(false);
    expect(plan.event.id).toBe('stored');
    expect(plan.timeline.state.quantity).toBe(6);
  });

  it('refuses a sell beyond what is held, with the date and the shortfall', () => {
    const sale = trades.buildTrade(sell, DRAFT, { ...INPUT, quantity: 13 });
    expect(trades.decide(facts(sale))._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 3 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('refuses a sell dated before the units are held', () => {
    const early = trades.buildTrade(sell, DRAFT, { ...INPUT, quantity: 1, date: '2025-12-31' });
    expect(trades.decide(facts(early))._unsafeUnwrapErr()).toMatchObject({ code: 'validation' });
  });

  it('refuses an account that is not an investment account', () => {
    const buyEvent = trades.buildTrade(buy, DRAFT, INPUT);
    const checking = investmentAccount({ type: AccountType.enum.checking });
    expect(trades.decide(facts(buyEvent, { account: checking }))._unsafeUnwrapErr()).toMatchObject({
      issues: [expect.stringContaining('positions live in investment accounts')],
    });
  });

  it('refuses a cash account in another currency than the asset', () => {
    const buyEvent = trades.buildTrade(buy, DRAFT, INPUT);
    const brl = investmentAccount({ id: 'acc-brl', name: 'Reais', currency: 'BRL' });
    expect(trades.decide(facts(buyEvent, { cash: brl }))._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['cash account "Reais" is in BRL but NYSE:NU is quoted in USD — cash and asset must share a currency'],
    });
  });

  it('refuses a credit account as the cash account', () => {
    const buyEvent = trades.buildTrade(buy, DRAFT, INPUT);
    const card = investmentAccount({ id: 'acc-card', name: 'Card', type: AccountType.enum.credit });
    expect(trades.decide(facts(buyEvent, { cash: card }))._unsafeUnwrapErr()).toMatchObject({
      issues: [expect.stringContaining('cash settles on')],
    });
  });

  it('refuses a split that changes nothing', () => {
    const noop = trades.buildSplit(DRAFT, { account: 'Nu', asset: 'NU', ratioFrom: 3, ratioTo: 3, date: '2026-04-01' });
    expect(trades.decide(facts(noop, { cash: undefined }))._unsafeUnwrapErr()).toMatchObject({
      issues: [expect.stringContaining('changes nothing')],
    });
  });

  it('plans a split with no cash account and doubles the position', () => {
    const doubling = trades.buildSplit(DRAFT, {
      account: 'Nu',
      asset: 'NU',
      ratioFrom: 1,
      ratioTo: 2,
      date: '2026-04-01',
    });
    expect(trades.decide(facts(doubling, { cash: undefined }))._unsafeUnwrap().timeline.state).toEqual({
      quantity: 20,
      avgCost: 4,
    });
  });
});

describe('trades.guardTimeline — an edited or removed event must leave the position whole', () => {
  it('passes a whole timeline and refuses one that goes short, naming the asset', () => {
    const sale = trades.buildTrade(sell, DRAFT, INPUT);
    expect(trades.guardTimeline([OPENING, sale], kncrAsset()).isOk()).toBe(true);
    expect(trades.guardTimeline([sale], kncrAsset())._unsafeUnwrapErr()).toMatchObject({
      issues: ['B3:KNCR11 would be short by 4 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });
});

describe('trades.buildResult / sellResult', () => {
  const sale = trades.buildTrade(sell, DRAFT, INPUT);
  const plan = trades.decide(facts(sale))._unsafeUnwrap();
  const parts = {
    plan,
    settlement: { account: investmentAccount(), asset: nuAsset(), cash: investmentAccount() },
    decimals: 2,
  };

  it('shows the event, the position after with its cost basis, and whether it was created', () => {
    expect(trades.buildResult(parts)).toMatchObject({
      event: { id: 'event-new', type: 'sell', quantity: 4, avgCost: 12, fees: 1, cashAccount: 'Nu Holdings (NYSE:NU)' },
      position: { account: 'Nu Holdings (NYSE:NU)', asset: 'NYSE:NU', quantity: 6, avgCost: 8, costBasis: 48 },
      created: true,
    });
  });

  it('adds the realized P&L of a sell, rounded to the currency decimals', () => {
    expect(trades.buildSellResult(parts).realizedPnl).toBe(15);
    const fractional = trades
      .decide(facts(trades.buildTrade(sell, DRAFT, { ...INPUT, price: 12.3456, fees: 0 })))
      ._unsafeUnwrap();
    expect(trades.buildSellResult({ ...parts, plan: fractional }).realizedPnl).toBe(17.38);
  });
});

describe('trades.guardCash — the one rule for where cash lands, for trades and dividends', () => {
  it('accepts an owned account in the asset currency', () => {
    expect(trades.guardCash(investmentAccount(), nuAsset()).isOk()).toBe(true);
  });

  it('refuses a cash account in another currency than the asset', () => {
    expect(
      trades.guardCash(investmentAccount({ name: 'Reais', currency: 'BRL' }), nuAsset())._unsafeUnwrapErr(),
    ).toEqual({
      code: 'validation',
      issues: ['cash account "Reais" is in BRL but NYSE:NU is quoted in USD — cash and asset must share a currency'],
    });
  });

  it('refuses a credit account', () => {
    expect(trades.guardCash(investmentAccount({ type: 'credit' }), nuAsset())._unsafeUnwrapErr()).toMatchObject({
      code: 'validation',
    });
  });
});

describe('a trade dated before the position’s opening', () => {
  const early = trades.buildTrade(buy, DRAFT, { ...INPUT, date: '2025-12-01' });

  it('is refused on create, naming both dates', () => {
    expect(trades.decide(facts(early))._unsafeUnwrapErr()).toEqual(
      investmentErrors.precedesOpening('NYSE:NU', { type: 'buy', date: '2025-12-01', openingDate: '2026-01-01' }),
    );
  });

  it('is refused by guardTimeline for an edit or a deletion that leaves it there', () => {
    expect(trades.guardTimeline([OPENING, early], nuAsset())._unsafeUnwrapErr()).toMatchObject({
      issues: [expect.stringContaining('precedes the opening on 2026-01-01')],
    });
  });
});
