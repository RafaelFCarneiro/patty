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

describe('trades.build / splitEvent', () => {
  it('a trade stores its price as the unit cost, its fees (default 0) and the cash account', () => {
    expect(trades.build(sell, DRAFT, INPUT)).toEqual({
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
    expect(trades.build(buy, DRAFT, { ...INPUT, fees: undefined, note: 'n' })).toMatchObject({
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
  const sale = trades.build(sell, DRAFT, INPUT);

  it('is the same for other fees or another cash account, and differs by the discriminator', () => {
    const other = trades.build(sell, { ...DRAFT, cash: { id: 'acc-cash' } }, { ...INPUT, fees: 9 });
    expect(trades.buildKey(other)).toBe(trades.buildKey(sale));
    expect(trades.buildKey(sale, 'second')).not.toBe(trades.buildKey(sale));
  });

  it('keeps a quote finer than a cent apart', () => {
    const fine = trades.build(sell, DRAFT, { ...INPUT, price: 12.0004 });
    expect(trades.buildKey(fine)).not.toBe(trades.buildKey(sale));
  });
});

describe('trades.decide', () => {
  it('plans a new sell: created, realized P&L on the timeline, the position after', () => {
    const sale = trades.build(sell, DRAFT, INPUT);
    const plan = trades.decide(facts(sale))._unsafeUnwrap();
    expect(plan.created).toBe(true);
    expect(plan.timeline.state).toEqual({ quantity: 6, avgCost: 8 });
    expect(plan.timeline.realized['event-new']).toBe(4 * 12 - 1 - 4 * 8);
  });

  it('answers a recorded event as it is stored, without counting it twice', () => {
    const recorded = { ...trades.build(sell, { ...DRAFT, id: 'stored' }, INPUT) };
    const plan = trades
      .decide(facts(trades.build(sell, DRAFT, INPUT), { recorded, events: [OPENING, recorded] }))
      ._unsafeUnwrap();
    expect(plan.created).toBe(false);
    expect(plan.event.id).toBe('stored');
    expect(plan.timeline.state.quantity).toBe(6);
  });

  it('refuses a sell beyond what is held, with the date and the shortfall', () => {
    const sale = trades.build(sell, DRAFT, { ...INPUT, quantity: 13 });
    expect(trades.decide(facts(sale))._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 3 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('refuses a sell dated before the opening that holds the units', () => {
    const early = trades.build(sell, DRAFT, { ...INPUT, quantity: 1, date: '2025-12-31' });
    expect(trades.decide(facts(early))._unsafeUnwrapErr()).toEqual(
      investmentErrors.precedesOpening('NYSE:NU', { type: 'sell', date: '2025-12-31', openingDate: '2026-01-01' }),
    );
  });

  it('refuses a sell of units never held, with the date and the shortfall', () => {
    const sale = trades.build(sell, DRAFT, INPUT);
    expect(trades.decide(facts(sale, { events: [] }))._unsafeUnwrapErr()).toEqual(
      investmentErrors.negativePosition('NYSE:NU', { date: '2026-03-01', quantity: 4 }),
    );
  });

  it('answers a replay even when the rules would now refuse the cash account', () => {
    const recorded = { ...trades.build(sell, { ...DRAFT, id: 'stored' }, INPUT) };
    const brl = { ...investmentAccount({ id: 'acc-cash', name: 'Reais' }), currency: 'BRL' as const };
    const plan = trades
      .decide(facts(trades.build(sell, DRAFT, INPUT), { recorded, events: [OPENING, recorded], cash: brl }))
      ._unsafeUnwrap();
    expect(plan.created).toBe(false);
    expect(plan.event).toBe(recorded);
  });

  it('refuses an account that is not an investment account', () => {
    const buyEvent = trades.build(buy, DRAFT, INPUT);
    const checking = investmentAccount({ type: AccountType.enum.checking });
    expect(trades.decide(facts(buyEvent, { account: checking }))._unsafeUnwrapErr()).toMatchObject({
      issues: [expect.stringContaining('positions live in investment accounts')],
    });
  });

  it('refuses a cash account in another currency than the asset', () => {
    const buyEvent = trades.build(buy, DRAFT, INPUT);
    const brl = investmentAccount({ id: 'acc-brl', name: 'Reais', currency: 'BRL' });
    expect(trades.decide(facts(buyEvent, { cash: brl }))._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['cash account "Reais" is in BRL but NYSE:NU is quoted in USD — cash and asset must share a currency'],
    });
  });

  it('refuses a credit account as the cash account', () => {
    const buyEvent = trades.build(buy, DRAFT, INPUT);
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
    const sale = trades.build(sell, DRAFT, INPUT);
    expect(trades.guardTimeline([OPENING, sale], kncrAsset()).isOk()).toBe(true);
    expect(trades.guardTimeline([sale], kncrAsset())._unsafeUnwrapErr()).toMatchObject({
      issues: ['B3:KNCR11 would be short by 4 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });
});

describe('trades.buildResult / sellResult', () => {
  const sale = trades.build(sell, DRAFT, INPUT);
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
      .decide(facts(trades.build(sell, DRAFT, { ...INPUT, price: 12.3456, fees: 0 })))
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
  const early = trades.build(buy, DRAFT, { ...INPUT, date: '2025-12-01' });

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

describe('trades.decideEdit — an edit passes the rules of a new event and leaves the position whole', () => {
  const stored = { ...trades.build(buy, DRAFT, INPUT), version: 2 };
  const editFacts = (entity: typeof stored, events: InvestmentEvent[] = [OPENING, stored]) => ({
    entity,
    snapshot: { ...investmentAccount(), version: 1 },
    asset: nuAsset(),
    events,
    cash: { ...investmentAccount(), version: 1 },
    today: '2026-11-18',
  });

  it('answers the timeline with the edited event in place of the stored one', () => {
    const timeline = trades.decideEdit(editFacts({ ...stored, quantity: 6 }))._unsafeUnwrap();
    expect(timeline.state.quantity).toBe(16);
  });

  it('refuses an edit that leaves an opening dated after today, not a buy dated ahead', () => {
    const moved = { ...OPENING, date: '2026-11-19', version: 2 };
    const result = trades.decideEdit(editFacts(moved, [moved]));
    expect(result._unsafeUnwrapErr()).toEqual(investmentErrors.futureOpening('2026-11-19'));
    expect(trades.decideEdit(editFacts({ ...stored, date: '2026-11-19' })).isOk()).toBe(true);
  });

  it('refuses an edit that leaves a later sell short', () => {
    const sale = trades.build(sell, { ...DRAFT, id: 'sale' }, { ...INPUT, quantity: 12, date: '2026-04-01' });
    const result = trades.decideEdit(editFacts({ ...stored, quantity: 1 }, [OPENING, stored, sale]));
    expect(result._unsafeUnwrapErr()).toMatchObject({ issues: [expect.stringContaining('short by')] });
  });

  it('refuses a cash account that is not in the asset currency', () => {
    const facts = { ...editFacts(stored), cash: { ...investmentAccount(), currency: 'BRL' as const, version: 1 } };
    expect(trades.decideEdit(facts)._unsafeUnwrapErr()).toMatchObject({ code: 'validation' });
  });
});

describe('trades.decideDeletion — what the rest of the position and the account look like after', () => {
  const stored = trades.build(buy, DRAFT, INPUT);
  const sale = trades.build(sell, { ...DRAFT, id: 'sale' }, { ...INPUT, quantity: 12, date: '2026-04-01' });
  const account = { initialBalance: 5, cashBeforeHoldings: 100 };

  it('refuses a deletion that leaves a later sell short', () => {
    const result = trades.decideDeletion({ event: stored, account, events: [OPENING, stored, sale], asset: nuAsset() });
    expect(result._unsafeUnwrapErr()).toMatchObject({ issues: [expect.stringContaining('short by')] });
  });

  it('gives the remembered cash back only with the account’s last event', () => {
    const last = trades.decideDeletion({ event: stored, account, events: [stored], asset: nuAsset() })._unsafeUnwrap();
    expect(last.after).toEqual({ initialBalance: 100, cashBeforeHoldings: null, restored: true });
    const notLast = trades
      .decideDeletion({ event: stored, account, events: [OPENING, stored], asset: nuAsset() })
      ._unsafeUnwrap();
    expect(notLast.after).toMatchObject({ restored: false });
  });

  it('only guards the events of the deleted event’s asset', () => {
    const otherSale = { ...trades.build(sell, { ...DRAFT, id: 'other' }, INPUT), assetId: 'asset-kncr' };
    const result = trades.decideDeletion({ event: stored, account, events: [stored, otherSale], asset: nuAsset() });
    expect(result.isOk()).toBe(true);
  });
});

describe('trades.resolveResponse — the response once the insert is persisted', () => {
  const planned = trades.buildResult({
    plan: trades.decide(facts(trades.build(buy, DRAFT, INPUT)))._unsafeUnwrap(),
    decimals: 2,
    settlement: { account: investmentAccount(), asset: nuAsset(), cash: investmentAccount() },
  });

  it('carries the persisted id and whether this write created it', () => {
    const outcome = { entity: 'investment_event', applied: false, read: 'stored-id' };
    const response = trades.resolveResponse(planned, outcome);
    expect(response.event.id).toBe('stored-id');
    expect(response.created).toBe(false);
    expect(response.position).toEqual(planned.position);
  });
});
