import { describe, expect, it } from 'vitest';
import { AccountType } from '../../../../src/models/account.js';
import { investmentErrors, investmentWarnings, type OpeningFacts } from '../../../../src/models/investment/core.js';
import {
  FRESH,
  NO_ACTIVITY,
  investmentAccount,
  nuAsset,
  openingEvent,
  priceOf,
  valuationContext,
} from '../../fixtures/investment.js';
import * as idempotency from '../../../../src/logic/investment/idempotency.js';
import * as opening from '../../../../src/logic/investment/opening.js';
import * as positions from '../../../../src/logic/investment/positions.js';
import * as splits from '../../../../src/logic/investment/splits.js';
import * as valuation from '../../../../src/logic/investment/valuation.js';

describe('opening.plan', () => {
  const facts = (overrides: Partial<OpeningFacts> = {}): OpeningFacts => ({
    id: 'event-new',
    today: '2026-11-18',
    input: { account: 'Nu Holdings (NYSE:NU)', asset: 'NU', quantity: 10, avgCost: 8 },
    account: investmentAccount(),
    asset: nuAsset(),
    price: undefined,
    assetEvents: [],
    decimals: 2,
    ...NO_ACTIVITY,
    ...overrides,
  });

  it('refuses an opening dated after a trade already on the position', () => {
    const earlier = openingEvent({ id: 'b', type: 'buy', date: '2026-10-01', fees: 0, cashAccountId: 'acc-inv' });
    const error = opening.plan(facts({ assetEvents: [earlier] }))._unsafeUnwrapErr();
    expect(error).toEqual(
      investmentErrors.precedesOpening('NYSE:NU', { type: 'buy', date: '2026-10-01', openingDate: '2026-11-18' }),
    );
  });

  it('plans an opening at the given average cost, dated today, with the account’s cash at 0', () => {
    const plan = opening.plan(facts())._unsafeUnwrap();
    expect(plan.event).toEqual({
      id: 'event-new',
      accountId: 'acc-inv',
      assetId: 'asset-nu',
      type: 'opening',
      date: '2026-11-18',
      quantity: 10,
      unitCost: 8,
      fees: null,
      cashAccountId: null,
      ratioFrom: null,
      ratioTo: null,
      note: null,
    });
    expect(plan.initialBalance).toBe(0);
    expect(plan.warnings).toEqual([]);
    expect(plan.idempotencyKey).toBe(idempotency.deriveKey(plan.event, 2));
  });

  it('plans the account after the opening: the cash that stays, and the cash from before the holdings', () => {
    const plan = (cash: number, remainingCash?: number, before: number | null = null) =>
      opening
        .plan(
          facts({
            account: investmentAccount({ initialBalance: cash, cashBeforeHoldings: before }),
            input: { account: 'x', asset: 'NU', quantity: 1, avgCost: 1, remainingCash },
          }),
        )
        ._unsafeUnwrap();
    expect(plan(500, 85)).toMatchObject({ initialBalance: 85, cashBeforeHoldings: 500 });
    expect(plan(500)).toMatchObject({ initialBalance: 0, cashBeforeHoldings: 500 });
    expect(plan(85, 85)).toMatchObject({ initialBalance: 85, cashBeforeHoldings: null });
    expect(plan(85, 0, 700)).toMatchObject({ initialBalance: 0, cashBeforeHoldings: 700 });
  });

  describe('an account that already has activity — remainingCash is the balance after', () => {
    const active = (remainingCash: number | undefined, transactions = 2) =>
      opening
        .plan(
          facts({
            account: investmentAccount({ initialBalance: 100, cashBeforeHoldings: null }),
            input: { account: 'x', asset: 'NU', quantity: 1, avgCost: 1, remainingCash },
            activity: {
              transactions,
              movements: { income: 1000, expenses: 250, transfersIn: 0, transfersOut: 0, buyLegs: 0, sellLegs: 0 },
            },
          }),
        )
        ._unsafeUnwrap();

    it('sets the starting balance to remainingCash minus the net movements, remembering the old one', () => {
      expect(active(85)).toMatchObject({ initialBalance: -665, cashBeforeHoldings: 100 });
      expect(active(undefined)).toMatchObject({ initialBalance: -750, cashBeforeHoldings: 100 });
    });

    it('reports the activity it offset, and warns about it', () => {
      const plan = active(0);
      expect(plan.existingActivity).toEqual({ transactions: 2, net: 750 });
      expect(plan.warnings).toEqual([investmentWarnings.existingActivity(2, 750)]);
    });

    it('rounds the reported net to the account decimals, in the response and the warning', () => {
      const plan = opening
        .plan(
          facts({
            activity: {
              transactions: 2,
              movements: { income: 0.1, expenses: 0, transfersIn: 0.2, transfersOut: 0, buyLegs: 0, sellLegs: 0 },
            },
          }),
        )
        ._unsafeUnwrap();
      expect(plan.existingActivity).toEqual({ transactions: 2, net: 0.3 });
      expect(plan.warnings).toEqual([investmentWarnings.existingActivity(2, 0.3)]);
    });

    it('does not warn when the account has no transactions', () => {
      const plan = opening.plan(facts())._unsafeUnwrap();
      expect(plan.existingActivity).toEqual({ transactions: 0, net: 0 });
      expect(plan.warnings).toEqual([]);
    });

    it('carries the activity into the response', () => {
      const plan = active(0);
      expect(opening.result(plan, investmentAccount(), nuAsset(), 2).existingActivity).toEqual(plan.existingActivity);
    });
  });

  it('does not let the account’s cash change the idempotency key', () => {
    const base = opening.plan(facts())._unsafeUnwrap();
    const replacing = opening.plan(facts({ account: investmentAccount({ initialBalance: 9 }) }))._unsafeUnwrap();
    expect(replacing.idempotencyKey).toBe(base.idempotencyKey);
  });

  it('carries the date, the note and the remaining cash the caller gave', () => {
    const plan = opening
      .plan(
        facts({
          input: {
            account: 'x',
            asset: 'NU',
            quantity: 1,
            avgCost: 1,
            date: '2026-10-05',
            remainingCash: 85,
            note: 'n',
          },
        }),
      )
      ._unsafeUnwrap();
    expect(plan.event).toMatchObject({ date: '2026-10-05', note: 'n' });
    expect(plan.initialBalance).toBe(85);
  });

  it('takes an explicit average cost of 0 as given (bonus shares), never as missing', () => {
    const plan = opening
      .plan(
        facts({ input: { account: 'x', asset: 'NU', quantity: 1, avgCost: 0 }, price: priceOf(nuAsset(), 13, FRESH) }),
      )
      ._unsafeUnwrap();
    expect(plan.event.unitCost).toBe(0);
    expect(plan.warnings).toEqual([]);
  });

  it('defaults the average cost to the latest price and warns that P&L starts there', () => {
    const plan = opening
      .plan(facts({ input: { account: 'x', asset: 'NU', quantity: 10 }, price: priceOf(nuAsset(), 13.2, FRESH) }))
      ._unsafeUnwrap();
    expect(plan.event.unitCost).toBe(13.2);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toContain('P&L for NYSE:NU starts at the latest price (13.2');
  });

  it('is refused with no average cost and no price: set a price or give avgCost', () => {
    const refusal = opening.plan(facts({ input: { account: 'x', asset: 'NU', quantity: 10 } }))._unsafeUnwrapErr();
    expect(refusal).toEqual(investmentErrors.noPriceNoCost('NYSE:NU'));
    expect(refusal).toMatchObject({
      code: 'validation',
      issues: [expect.stringContaining('set a price or give avgCost')],
    });
  });

  it('is refused on an account that is not an investment account', () => {
    expect(
      opening.plan(facts({ account: investmentAccount({ type: AccountType.enum.checking }) }))._unsafeUnwrapErr(),
    ).toEqual(investmentErrors.notInvestmentAccount('Nu Holdings (NYSE:NU)', 'checking'));
  });

  it('is refused for a second opening of the same account and asset', () => {
    expect(
      opening.plan(facts({ assetEvents: [openingEvent({ id: 'old', quantity: 99 })] }))._unsafeUnwrapErr(),
    ).toEqual(investmentErrors.openingExists('Nu Holdings (NYSE:NU)', 'NYSE:NU'));
  });

  it('builds the result with the cost basis rounded to the asset currency’s decimals', () => {
    const plan = opening
      .plan(facts({ input: { account: 'x', asset: 'NU', quantity: 3, avgCost: 1.111 } }))
      ._unsafeUnwrap();
    expect(opening.result(plan, investmentAccount(), nuAsset(), 2)).toMatchObject({
      asset: 'NYSE:NU',
      account: 'Nu Holdings (NYSE:NU)',
      type: 'opening',
      avgCost: 1.111,
      costBasis: 3.33,
      warnings: [],
    });
  });
});

describe('an opening is dated today or earlier', () => {
  const planOn = (date: string) =>
    opening.plan({
      id: 'event-new',
      today: '2026-11-18',
      input: { account: 'x', asset: 'NU', quantity: 1, avgCost: 1, date },
      account: investmentAccount(),
      asset: nuAsset(),
      price: undefined,
      assetEvents: [],
      decimals: 2,
      ...NO_ACTIVITY,
    });

  it('accepts today', () => {
    expect(planOn('2026-11-18').isOk()).toBe(true);
  });

  it('refuses tomorrow, naming the date', () => {
    expect(planOn('2026-11-19')._unsafeUnwrapErr()).toEqual(investmentErrors.futureOpening('2026-11-19'));
    expect(investmentErrors.futureOpening('2026-11-19')).toMatchObject({
      issues: ['an opening cannot be dated after today on the computer running PATTY: 2026-11-19 is in the future'],
    });
  });
});

describe('opening rules — the first one violated refuses, in order', () => {
  const facts = (overrides: Partial<OpeningFacts>): OpeningFacts => ({
    id: 'event-new',
    today: '2026-11-18',
    input: { account: 'x', asset: 'NU', quantity: 1, avgCost: 1 },
    account: investmentAccount(),
    asset: nuAsset(),
    price: undefined,
    assetEvents: [],
    decimals: 2,
    ...NO_ACTIVITY,
    ...overrides,
  });

  it('an account that is not an investment account is refused before the opening is even looked at', () => {
    const refused = opening
      .plan(
        facts({
          account: investmentAccount({ type: AccountType.enum.savings }),
          assetEvents: [openingEvent({ id: 'old', quantity: 99 })],
        }),
      )
      ._unsafeUnwrapErr();
    expect(refused).toEqual(investmentErrors.notInvestmentAccount('Nu Holdings (NYSE:NU)', 'savings'));
  });

  it('an existing opening is refused once the account is fine', () => {
    expect(
      opening.plan(facts({ assetEvents: [openingEvent({ id: 'old', quantity: 99 })] }))._unsafeUnwrapErr(),
    ).toEqual(investmentErrors.openingExists('Nu Holdings (NYSE:NU)', 'NYSE:NU'));
  });

  it('a rule violation wins over a missing cost', () => {
    const refused = opening
      .plan(
        facts({
          input: { account: 'x', asset: 'NU', quantity: 1 },
          assetEvents: [openingEvent({ id: 'old', quantity: 99 })],
        }),
      )
      ._unsafeUnwrapErr();
    expect(refused).toMatchObject({ code: 'validation', issues: [expect.stringContaining('already has an opening')] });
  });
});

describe('the unit cost — the given one, else the latest price, else refused', () => {
  const facts = (input: OpeningFacts['input'], price?: OpeningFacts['price']): OpeningFacts => ({
    id: 'event-new',
    today: '2026-11-18',
    input,
    account: investmentAccount(),
    asset: nuAsset(),
    price,
    assetEvents: [],
    decimals: 2,
    ...NO_ACTIVITY,
  });
  const quote = priceOf(nuAsset(), 13.2, FRESH);

  it('uses the given cost, without a warning, even when a price exists', () => {
    const plan = opening.plan(facts({ account: 'x', asset: 'NU', quantity: 1, avgCost: 9 }, quote))._unsafeUnwrap();
    expect(plan.event.unitCost).toBe(9);
    expect(plan.warnings).toEqual([]);
  });

  it('uses a given cost of 0 (bonus shares) as given', () => {
    const plan = opening.plan(facts({ account: 'x', asset: 'NU', quantity: 1, avgCost: 0 }, quote))._unsafeUnwrap();
    expect(plan.event.unitCost).toBe(0);
  });

  it('falls back to the latest price and warns that P&L starts there', () => {
    const plan = opening.plan(facts({ account: 'x', asset: 'NU', quantity: 1 }, quote))._unsafeUnwrap();
    expect(plan.event.unitCost).toBe(13.2);
    expect(plan.warnings).toEqual([
      investmentWarnings.costFromPrice('NYSE:NU', { price: 13.2, asOf: FRESH, splitAdjusted: false }),
    ]);
  });

  it('is refused with neither', () => {
    expect(opening.plan(facts({ account: 'x', asset: 'NU', quantity: 1 }))._unsafeUnwrapErr()).toEqual(
      investmentErrors.noPriceNoCost('NYSE:NU'),
    );
  });
});

describe('opening.costQuote — the latest price in the opening’s units', () => {
  const split = (date: string, overrides = {}) =>
    openingEvent({
      id: `split-${date}`,
      accountId: 'acc-other',
      type: 'split',
      date,
      ratioFrom: 1,
      ratioTo: 3,
      ...overrides,
    });
  const facts = (assetEvents: OpeningFacts['assetEvents'], date?: string): OpeningFacts => ({
    id: 'event-new',
    today: '2026-11-18',
    input: { account: 'x', asset: 'NU', quantity: 1, date },
    account: investmentAccount(),
    asset: nuAsset(),
    price: priceOf(nuAsset(), 30, '2026-11-05T12:00:00.000Z'),
    assetEvents,
    decimals: 2,
    ...NO_ACTIVITY,
  });

  it('is the stored quote with no splits', () => {
    expect(opening.costQuote(facts([]))).toEqual({ price: 30, asOf: '2026-11-05T12:00:00.000Z', splitAdjusted: false });
  });

  it('divides by a split between the quote and the opening and says it is adjusted', () => {
    expect(opening.costQuote(facts([split('2026-11-10')], '2026-11-12'))).toMatchObject({
      price: 10,
      splitAdjusted: true,
    });
  });

  it('leaves the quote alone for a split on the opening date', () => {
    expect(opening.costQuote(facts([split('2026-11-12')], '2026-11-12'))).toMatchObject({
      price: 30,
      splitAdjusted: false,
    });
  });

  it('multiplies back for a backdated opening across a split the quote already reflects', () => {
    expect(opening.costQuote(facts([split('2026-11-03')], '2026-11-01'))).toMatchObject({
      price: 90,
      splitAdjusted: true,
    });
  });

  it('counts a split once however many accounts recorded it, and ignores another asset’s', () => {
    const twin = split('2026-11-10', { id: 'twin', accountId: 'acc-third' });
    const other = split('2026-11-09', { id: 'other', assetId: 'asset-other' });
    expect(opening.costQuote(facts([split('2026-11-10'), twin, other], '2026-11-12'))).toMatchObject({ price: 10 });
  });

  it('is undefined with no price', () => {
    expect(opening.costQuote({ ...facts([]), price: undefined })).toBeUndefined();
  });

  it('keeps the stored cost unrounded and rounds only the price the warning shows', () => {
    const quoted = {
      ...facts([split('2026-11-10')], '2026-11-12'),
      price: priceOf(nuAsset(), 10, '2026-11-05T12:00:00.000Z'),
    };
    const plan = opening.plan(quoted)._unsafeUnwrap();
    expect(plan.event.unitCost).toBeCloseTo(10 / 3, 14);
    expect(plan.event.unitCost).not.toBe(3.33333333);
    expect(plan.warnings[0]).toContain('3.33333333 as of');
  });

  it('sets the plan’s cost and warning from the adjusted quote', () => {
    const plan = opening.plan(facts([split('2026-11-10')], '2026-11-12'))._unsafeUnwrap();
    expect(plan.event.unitCost).toBe(10);
    expect(plan.warnings).toEqual([
      investmentWarnings.costFromPrice('NYSE:NU', { price: 10, asOf: '2026-11-05T12:00:00.000Z', splitAdjusted: true }),
    ]);
  });
});

describe('the default cost and the valuation agree: cost basis equals market value at the quote', () => {
  const QUOTE_AS_OF = '2026-11-05T12:00:00.000Z';
  const split = (date: string, accountId: string) =>
    openingEvent({
      id: `split-${date}-${accountId}`,
      accountId,
      type: 'split',
      date,
      quantity: 1,
      unitCost: 0,
      ratioFrom: 1,
      ratioTo: 3,
    });
  const valueOpened = (date: string, recorded: ReturnType<typeof split>[]) => {
    const facts: OpeningFacts = {
      id: 'event-new',
      today: '2026-11-18',
      input: { account: 'x', asset: 'NU', quantity: 10, date },
      account: investmentAccount(),
      asset: nuAsset(),
      price: priceOf(nuAsset(), 30, QUOTE_AS_OF),
      assetEvents: recorded,
      decimals: 2,
      ...NO_ACTIVITY,
    };
    const planned = opening.plan(facts)._unsafeUnwrap().event;
    const held = positions.fold([planned, ...recorded.filter((event) => event.accountId === 'acc-inv')]);
    const [valued] = valuation.valueAll(
      [{ accountId: 'acc-inv', assetId: 'asset-nu', ...held }],
      [investmentAccount()],
      [nuAsset()],
      [priceOf(nuAsset(), 30, QUOTE_AS_OF)],
      valuationContext(),
      splits.byAsset(recorded),
    );
    return { held, marketValue: valued!.marketValue! };
  };

  it.each([
    ['no split', '2026-11-08', []],
    ['a split before the opening date, in another account', '2026-11-08', [split('2026-11-03', 'acc-other')]],
    ['a split on the opening date', '2026-11-08', [split('2026-11-08', 'acc-inv')]],
    ['a split after the opening date', '2026-11-08', [split('2026-11-10', 'acc-inv')]],
    ['a backdated opening across a split', '2026-11-01', [split('2026-11-03', 'acc-inv')]],
  ])('%s', (_name, date, recorded) => {
    const { held, marketValue } = valueOpened(date, recorded);
    expect(Math.abs(held.avgCost * held.quantity - marketValue)).toBeLessThan(1e-9);
  });

  it('undervalues a position held through a split that is missing from its own account', () => {
    const { held, marketValue } = valueOpened('2026-11-01', [split('2026-11-03', 'acc-other')]);
    expect(held.avgCost * held.quantity).toBe(900);
    expect(marketValue).toBe(300);
  });
});

describe('opening.resolveResponse — the response is built from what the write reported', () => {
  const planned = opening.result(
    opening
      .plan({
        id: 'minted',
        today: '2026-11-18',
        input: { account: 'x', asset: 'NU', quantity: 1, avgCost: 1 },
        account: investmentAccount(),
        asset: nuAsset(),
        price: undefined,
        assetEvents: [],
        decimals: 2,
        ...NO_ACTIVITY,
      })
      ._unsafeUnwrap(),
    investmentAccount(),
    nuAsset(),
    2,
  );

  it('carries the stored event’s id and created true for a new opening', () => {
    expect(
      opening.resolveResponse(planned, { entity: 'investment_event', applied: true, read: 'minted' }),
    ).toMatchObject({
      id: 'minted',
      created: true,
    });
  });

  it('carries the surviving event’s id, not the minted one, and created false for a duplicate', () => {
    expect(
      opening.resolveResponse(planned, { entity: 'investment_event', applied: false, read: 'survivor' }),
    ).toMatchObject({ id: 'survivor', created: false });
  });

  it('refuses an outcome that names no event', () => {
    expect(() => opening.resolveResponse(planned, { entity: 'investment_event', applied: true })).toThrow();
  });
});

describe('opening.plan — the same opening recorded again is safe by design (ADR-029)', () => {
  const existing = openingEvent({ id: 'stored', date: '2026-11-01', quantity: 10, unitCost: 8 });
  const again = (input: Partial<OpeningFacts['input']> = {}, overrides: Partial<OpeningFacts> = {}): OpeningFacts => ({
    id: 'minted',
    today: '2026-11-18',
    input: { account: 'x', asset: 'NU', quantity: 10, avgCost: 8, date: '2026-11-01', ...input },
    account: investmentAccount(),
    asset: nuAsset(),
    price: undefined,
    assetEvents: [existing],
    decimals: 2,
    ...NO_ACTIVITY,
    ...overrides,
  });

  it('plans the stored opening itself, not a new one, with its id in the response and created false', () => {
    const plan = opening.plan(again())._unsafeUnwrap();
    expect(plan.recordedBefore).toEqual(existing);
    const response = opening.result(plan, investmentAccount(), nuAsset(), 2);
    expect(response).toMatchObject({ id: 'stored', created: false });
  });

  it('answers wholly from the stored event: a repeat at 8.004 over a stored 8 reports avgCost 8, costBasis 80', () => {
    const plan = opening.plan(again({ avgCost: 8.004 }))._unsafeUnwrap();
    expect(plan.recordedBefore).toEqual(existing);
    expect(opening.result(plan, investmentAccount(), nuAsset(), 2)).toMatchObject({
      id: 'stored',
      avgCost: 8,
      quantity: 10,
      date: '2026-11-01',
      costBasis: 80,
      created: false,
    });
  });

  it('a first opening has nothing recorded before it and is created', () => {
    const plan = opening.plan(again({}, { assetEvents: [] }))._unsafeUnwrap();
    expect(plan.recordedBefore).toBeNull();
    expect(opening.result(plan, investmentAccount(), nuAsset(), 2)).toMatchObject({ id: 'minted', created: true });
  });

  it('recognizes it when the cost comes from the latest price, if that is the stored cost', () => {
    const priced = again({ avgCost: undefined }, { price: priceOf(nuAsset(), 8, FRESH) });
    expect(opening.plan(priced)._unsafeUnwrap().recordedBefore).toEqual(existing);
  });

  it.each([
    ['quantity', { quantity: 11 }],
    ['cost', { avgCost: 9 }],
    ['date', { date: '2026-11-02' }],
  ])('a different %s is another opening, refused while one exists', (_field, change) => {
    expect(opening.plan(again(change))._unsafeUnwrapErr()).toEqual(
      investmentErrors.openingExists('Nu Holdings (NYSE:NU)', 'NYSE:NU'),
    );
  });

  it('with no cost and no price it cannot be the same opening, so it is refused as a second one', () => {
    expect(opening.plan(again({ avgCost: undefined }))._unsafeUnwrapErr()).toEqual(
      investmentErrors.openingExists('Nu Holdings (NYSE:NU)', 'NYSE:NU'),
    );
  });
});
