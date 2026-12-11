import { describe, expect, it } from 'vitest';
import { getAccountBalances } from '../../../../src/controllers/account/account.js';
import { getPortfolio } from '../../../../src/controllers/investment/portfolio.js';
import { AccountType, type AccountEntity } from '../../../../src/models/account.js';
import type { AssetEntity, AssetPriceEntity } from '../../../../src/models/investment/asset.js';
import { CurrencyCode } from '../../../../src/models/money.js';
import { InvestmentEventType, type InvestmentEventEntity } from '../../../../src/models/investment/core.js';
import { investmentDeps } from '../../fixtures/investment-deps.js';
import {
  cdbAsset,
  investmentAccount,
  kncrAsset,
  nuAsset,
  openingEvent,
  priceOf,
  rateOf,
} from '../../fixtures/investment.js';

const { USD, BRL } = CurrencyCode.enum;
const FRESH = '2026-11-18T12:00:00.000Z';

const account = (overrides: Partial<AccountEntity> = {}): AccountEntity => ({
  ...investmentAccount(),
  version: 0,
  ...overrides,
});
const asset = (a = nuAsset()): AssetEntity => ({ ...a, version: 0 });
const price = (...args: Parameters<typeof priceOf>): AssetPriceEntity => ({ ...priceOf(...args), version: 0 });
const event = (overrides: Partial<InvestmentEventEntity> = {}): InvestmentEventEntity => ({
  ...openingEvent(),
  version: 0,
  ...overrides,
});

const checking = account({
  id: 'acc-chk',
  name: 'Itaú',
  type: AccountType.enum.checking,
  currency: BRL,
  initialBalance: 1000,
});
const RATES = [{ ...rateOf(USD, BRL, 5, FRESH), version: 0 }];

describe('getPortfolio', () => {
  const world = {
    accounts: [account({ initialBalance: 100 })],
    assets: [asset(), asset(kncrAsset()), asset(cdbAsset())],
    events: [
      event(),
      event({ id: 'e2', assetId: 'asset-kncr', quantity: 100, unitCost: 9 }),
      event({ id: 'e3', assetId: 'asset-cdb', quantity: 1, unitCost: 1000 }),
    ],
    prices: [price(nuAsset(), 13, FRESH), price(kncrAsset(), 10, FRESH)],
    rates: RATES,
    baseCurrency: BRL,
  };

  it('values each position and totals the valued ones in the base currency, naming the one with no price', async () => {
    const portfolio = (await getPortfolio(investmentDeps(world), {}))._unsafeUnwrap();
    expect(portfolio.baseCurrency).toBe(BRL);
    expect(portfolio.positions.map((p) => [p.asset, p.marketValue, p.noPrice])).toEqual([
      ['NYSE:NU', 130, false],
      ['B3:KNCR11', 1000, false],
      ['ITAU:CDB-ITAU', null, true],
    ]);
    expect(portfolio.totals).toMatchObject({ marketValue: 1650, costBasis: 1300, unrealized: 350 });
    expect(portfolio.totals.excluded).toEqual([
      { account: 'Nu Holdings (NYSE:NU)', asset: 'ITAU:CDB-ITAU', reason: 'no_price' },
    ]);
    expect(portfolio.allocation.byCurrency.map((s) => s.key)).toEqual([BRL, USD]);
  });

  it('excludes a position whose asset has no exchange rate to the base, and says so', async () => {
    const portfolio = (await getPortfolio(investmentDeps({ ...world, rates: [] }), {}))._unsafeUnwrap();
    expect(portfolio.totals.excluded).toEqual([
      { account: 'Nu Holdings (NYSE:NU)', asset: 'NYSE:NU', reason: 'no_rate' },
      { account: 'Nu Holdings (NYSE:NU)', asset: 'ITAU:CDB-ITAU', reason: 'no_price' },
    ]);
    expect(portfolio.totals.marketValue).toBe(1000);
  });

  it('has no positions to show for an account without events, and never reads assets or prices', async () => {
    const reads = { assets: 0, prices: 0 };
    const deps = investmentDeps({ accounts: [account()], assets: [asset()] });
    const assetsList = deps.assets.list;
    const pricesLatest = deps.assetPrices.latest;
    deps.assets.list = async () => {
      reads.assets += 1;
      return assetsList();
    };
    deps.assetPrices.latest = async () => {
      reads.prices += 1;
      return pricesLatest();
    };
    const portfolio = (await getPortfolio(deps, {}))._unsafeUnwrap();
    expect(portfolio.positions).toEqual([]);
    expect(portfolio.totals).toMatchObject({ marketValue: 0, costBasis: 0, excluded: [] });
    expect(reads).toEqual({ assets: 0, prices: 0 });
  });

  it('reads assets and prices once when there are events', async () => {
    const reads = { assets: 0, prices: 0 };
    const deps = investmentDeps(world);
    const assetsList = deps.assets.list;
    const pricesLatest = deps.assetPrices.latest;
    deps.assets.list = async () => {
      reads.assets += 1;
      return assetsList();
    };
    deps.assetPrices.latest = async () => {
      reads.prices += 1;
      return pricesLatest();
    };
    await getPortfolio(deps, {});
    expect(reads).toEqual({ assets: 1, prices: 1 });
  });

  it('narrows to one account by name; an unknown account is refused', async () => {
    const two = investmentDeps({
      ...world,
      accounts: [account(), account({ id: 'acc-2', name: 'Other' })],
      events: [event(), event({ id: 'e9', accountId: 'acc-2', quantity: 3 })],
    });
    expect((await getPortfolio(two, { account: 'Other' }))._unsafeUnwrap().positions.map((p) => p.quantity)).toEqual([
      3,
    ]);
    expect((await getPortfolio(two, { account: 'Nope' }))._unsafeUnwrapErr()).toMatchObject({
      code: 'unknown_account',
    });
  });
});

describe('getAccountBalances — holdings in balances and net worth (Feature Design 023 §6)', () => {
  const invested = account({ initialBalance: 100 });
  const holdingsWorld = {
    accounts: [checking, invested],
    assets: [asset()],
    events: [event()],
    prices: [price(nuAsset(), 13, FRESH)],
    rates: RATES,
    baseCurrency: BRL,
  };

  it('answers exactly as before for accounts without positions: no holdings key anywhere', async () => {
    const deps = investmentDeps({ accounts: [checking, invested], rates: RATES, baseCurrency: BRL });
    const result = (await getAccountBalances(deps))._unsafeUnwrap();
    expect(result.balances.map((b) => b.balance)).toEqual([1000, 100]);
    expect(result.balances.every((b) => !('holdings' in b))).toBe(true);
    expect('holdings' in result.consolidatedNetWorth).toBe(false);
    expect(result.consolidatedNetWorth).toEqual({ baseCurrency: BRL, total: 1500, excluded: [] });
  });

  it('takes one date for cash and holdings: a read across midnight counts a next-day trade on neither', async () => {
    const nextDayBuy = event({
      id: 'next-day-buy',
      type: InvestmentEventType.enum.buy,
      date: '2026-11-19',
      quantity: 5,
      unitCost: 10,
      fees: 0,
      cashAccountId: invested.id,
    });
    const before = (await getAccountBalances(investmentDeps(holdingsWorld)))._unsafeUnwrap();
    const lastInstantOf18th = new Date(2026, 10, 18, 23, 59, 59, 999); // local time: toIsoDate formats the local date
    const firstInstantOf19th = new Date(2026, 10, 19, 0, 0, 0, 0);
    const calls = [lastInstantOf18th];
    const deps = {
      ...investmentDeps({ ...holdingsWorld, events: [event(), nextDayBuy] }),
      clock: () => calls.shift() ?? firstInstantOf19th,
    };
    const result = (await getAccountBalances(deps))._unsafeUnwrap();
    const nu = result.balances.find((b) => b.id === invested.id);
    expect(nu?.balance).toBe(100);
    expect(nu?.holdings?.cashBalance).toBe(100);
    expect(result.consolidatedNetWorth.total).toBe(before.consolidatedNetWorth.total);
  });

  it('splits an investment account into cash and holdings, and adds the holdings to the net worth', async () => {
    const result = (await getAccountBalances(investmentDeps(holdingsWorld)))._unsafeUnwrap();
    const [itau, nu] = result.balances;
    expect(itau && 'holdings' in itau).toBe(false);
    expect(nu).toMatchObject({
      balance: 100,
      converted: { value: 500 },
      holdings: {
        cashBalance: 100,
        holdingsValue: 650,
        baseCurrency: BRL,
        total: 1150,
        stale: false,
        excluded: [],
      },
    });
    expect(result.consolidatedNetWorth).toEqual({
      baseCurrency: BRL,
      total: 2150,
      excluded: [],
      holdings: { value: 650, stale: false, priceStale: false, rateStale: false, asOf: FRESH, excluded: [] },
    });
  });

  it('names a position with no price or rate in the exclusions instead of counting it as zero', async () => {
    const result = (
      await getAccountBalances(
        investmentDeps({
          ...holdingsWorld,
          assets: [asset(), asset(cdbAsset())],
          events: [event(), event({ id: 'e2', assetId: 'asset-cdb', quantity: 1, unitCost: 1000 })],
        }),
      )
    )._unsafeUnwrap();
    expect(result.consolidatedNetWorth.total).toBe(2150);
    expect(result.consolidatedNetWorth.holdings?.excluded).toEqual([
      { account: 'Nu Holdings (NYSE:NU)', asset: 'ITAU:CDB-ITAU', reason: 'no_price' },
    ]);
    expect(result.balances[1]?.holdings?.excluded).toHaveLength(1);

    const noRate = (await getAccountBalances(investmentDeps({ ...holdingsWorld, rates: [] })))._unsafeUnwrap();
    expect(noRate.consolidatedNetWorth.holdings).toMatchObject({ value: 0, excluded: [{ reason: 'no_rate' }] });
    expect(noRate.balances[1]?.holdings).toMatchObject({ holdingsValue: 0, total: null });
  });

  it('flags the holdings stale when a price is older than its window', async () => {
    const result = (
      await getAccountBalances(
        investmentDeps({ ...holdingsWorld, prices: [price(nuAsset(), 13, '2026-11-10T12:00:00.000Z')] }),
      )
    )._unsafeUnwrap();
    expect(result.consolidatedNetWorth.holdings?.stale).toBe(true);
    expect(result.balances[1]?.holdings?.stale).toBe(true);
  });

  it('flags the account total stale when only the cash rate is stale: fresh price, old USD→BRL rate', async () => {
    const oldRate = '2026-11-10T12:00:00.000Z';
    const result = (
      await getAccountBalances(
        investmentDeps({ ...holdingsWorld, rates: [{ ...rateOf(USD, BRL, 5, oldRate), version: 0 }] }),
        { account: 'Nu Holdings (NYSE:NU)' },
      )
    )._unsafeUnwrap();
    expect(result.balances[0]?.holdings).toMatchObject({
      stale: true,
      priceStale: false,
      rateStale: true,
      asOf: oldRate,
    });
  });

  it('after the last attempt, holdings of an account that still moves are reported stale', async () => {
    const deps = investmentDeps(holdingsWorld);
    let version = 0;
    deps.accounts.findRawById = async (id) => {
      const stored = holdingsWorld.accounts.find((candidate) => candidate.id === id);
      version += 1;
      return stored ? { ...stored, version } : null;
    };

    const result = (await getAccountBalances(deps, { account: 'Nu Holdings (NYSE:NU)' }))._unsafeUnwrap();

    expect(result.balances[0]?.holdings).toMatchObject({ holdingsValue: 650, stale: true });
    expect(result.consolidatedNetWorth.holdings?.stale).toBe(true);
  });

  it('reads the accounts again up to three times while their version moves, then answers', async () => {
    const deps = investmentDeps(holdingsWorld);
    let reads = 0;
    deps.accounts.findRawById = async (id) => {
      reads += 1;
      const stored = holdingsWorld.accounts.find((candidate) => candidate.id === id);
      return stored ? { ...stored, version: reads } : null;
    };
    await getAccountBalances(deps, { account: 'Nu Holdings (NYSE:NU)' });
    expect(reads).toBe(6);
  });

  it('a version that holds still settles at once: fresh holdings stay fresh', async () => {
    const result = (await getAccountBalances(investmentDeps(holdingsWorld)))._unsafeUnwrap();
    expect(result.balances[1]?.holdings?.stale).toBe(false);
  });

  it('counts only the positions of the accounts the filter selects', async () => {
    const result = (await getAccountBalances(investmentDeps(holdingsWorld), { account: 'Itaú' }))._unsafeUnwrap();
    expect('holdings' in result.consolidatedNetWorth).toBe(false);
    expect(result.consolidatedNetWorth.total).toBe(1000);
  });
});

describe('holdings count the events dated through today (Feature Design 023 §8)', () => {
  const TOMORROW = '2026-11-19';
  const tomorrow = (overrides: Partial<InvestmentEventEntity>): InvestmentEventEntity =>
    event({ id: 'future', date: TOMORROW, cashAccountId: 'acc-chk', fees: 0, ...overrides });
  const worldWith = (...events: InvestmentEventEntity[]) => ({
    accounts: [checking, account({ initialBalance: 0 })],
    assets: [asset()],
    events,
    prices: [price(nuAsset(), 13, FRESH)],
    rates: RATES,
    baseCurrency: BRL,
  });

  it('keeps net worth at the cash while a buy dated tomorrow has not settled', async () => {
    const buy = tomorrow({ type: InvestmentEventType.enum.buy, quantity: 1, unitCost: 100 });
    const result = (await getAccountBalances(investmentDeps(worldWith(buy))))._unsafeUnwrap();
    expect(result.consolidatedNetWorth.total).toBe(1000);
  });

  it('values the units held until a sell dated tomorrow settles', async () => {
    const sell = tomorrow({ type: InvestmentEventType.enum.sell, quantity: 5, unitCost: 20 });
    const portfolio = (await getPortfolio(investmentDeps(worldWith(event(), sell)), {}))._unsafeUnwrap();
    expect(portfolio.positions.map((p) => p.quantity)).toEqual([10]);
  });

  it('shows the pre-trade quantity in the portfolio for a buy and a split dated tomorrow', async () => {
    const buy = tomorrow({ type: InvestmentEventType.enum.buy, quantity: 1, unitCost: 100 });
    const split = tomorrow({ id: 'split', type: InvestmentEventType.enum.split, ratioFrom: 1, ratioTo: 2 });
    const portfolio = (await getPortfolio(investmentDeps(worldWith(event(), buy, split)), {}))._unsafeUnwrap();
    expect(portfolio.positions.map((p) => p.quantity)).toEqual([10]);
  });
});

describe('a quote before a split prices the units after it (Feature Design 023 §2)', () => {
  const splitWorld = {
    accounts: [checking, account({ initialBalance: 0 })],
    assets: [asset()],
    events: [
      event({ quantity: 10, unitCost: 8, date: '2026-11-01' }),
      event({
        id: 'split',
        type: InvestmentEventType.enum.split,
        date: '2026-11-10',
        ratioFrom: 1,
        ratioTo: 2,
        quantity: 1,
        unitCost: 0,
      }),
    ],
    prices: [price(nuAsset(), 20, '2026-11-05T12:00:00.000Z')],
    rates: RATES,
    baseCurrency: BRL,
  };

  it('values 10 units at $20 followed by a 1:2 split at 200, not 400', async () => {
    const portfolio = (await getPortfolio(investmentDeps(splitWorld), {}))._unsafeUnwrap();
    expect(portfolio.positions[0]).toMatchObject({ quantity: 20, price: 10, marketValue: 200 });
    expect(portfolio.totals.marketValue).toBe(1000);
  });

  it('leaves the quote alone while the split is dated after today', async () => {
    const future = event({
      id: 'future-split',
      type: InvestmentEventType.enum.split,
      date: '2026-11-19',
      ratioFrom: 1,
      ratioTo: 2,
      quantity: 1,
      unitCost: 0,
    });
    const world = { ...splitWorld, events: [splitWorld.events[0]!, future] };
    const portfolio = (await getPortfolio(investmentDeps(world), {}))._unsafeUnwrap();
    expect(portfolio.positions[0]).toMatchObject({ quantity: 10, price: 20, marketValue: 200 });
  });

  it('values a position opened after the split at the adjusted quote, the split being another account’s', async () => {
    const other = account({ id: 'acc-b', name: 'Broker B', initialBalance: 0 });
    const world = {
      ...splitWorld,
      accounts: [checking, account({ initialBalance: 0 }), other],
      events: [
        ...splitWorld.events,
        event({ id: 'b-open', accountId: 'acc-b', quantity: 10, unitCost: 10, date: '2026-11-12' }),
      ],
    };
    const portfolio = (await getPortfolio(investmentDeps(world), { account: 'Broker B' }))._unsafeUnwrap();
    expect(portfolio.positions[0]).toMatchObject({ quantity: 10, price: 10, marketValue: 100 });
  });

  it('applies a split recorded in two accounts once', async () => {
    const other = account({ id: 'acc-b', name: 'Broker B', initialBalance: 0 });
    const world = {
      ...splitWorld,
      accounts: [checking, account({ initialBalance: 0 }), other],
      events: [
        ...splitWorld.events,
        event({ id: 'b-open', accountId: 'acc-b', quantity: 10, unitCost: 8, date: '2026-11-01' }),
        { ...splitWorld.events[1]!, id: 'b-split', accountId: 'acc-b' },
      ],
    };
    const portfolio = (await getPortfolio(investmentDeps(world), {}))._unsafeUnwrap();
    expect(portfolio.positions.map((p) => [p.price, p.marketValue])).toEqual([
      [10, 200],
      [10, 200],
    ]);
  });

  it('applies equivalent split ratios from two accounts once', async () => {
    const other = account({ id: 'acc-b', name: 'Broker B', initialBalance: 0 });
    const world = {
      ...splitWorld,
      accounts: [checking, account({ initialBalance: 0 }), other],
      events: [
        ...splitWorld.events,
        event({ id: 'b-open', accountId: 'acc-b', quantity: 10, unitCost: 8, date: '2026-11-01' }),
        { ...splitWorld.events[1]!, id: 'b-split', accountId: 'acc-b', ratioFrom: 2, ratioTo: 4 },
      ],
    };
    const portfolio = (await getPortfolio(investmentDeps(world), {}))._unsafeUnwrap();
    expect(portfolio.positions.map((p) => p.price)).toEqual([10, 10]);
  });

  it('keeps the value when one account folds the same split twice (a discriminator): units x4, quote /4', async () => {
    const world = {
      ...splitWorld,
      events: [...splitWorld.events, { ...splitWorld.events[1]!, id: 'split-again' }],
    };
    const portfolio = (await getPortfolio(investmentDeps(world), {}))._unsafeUnwrap();
    expect(portfolio.positions[0]).toMatchObject({ quantity: 40, price: 5, marketValue: 200 });
  });

  it('adds the same holdings to the net worth', async () => {
    const result = (await getAccountBalances(investmentDeps(splitWorld)))._unsafeUnwrap();
    expect(result.consolidatedNetWorth.holdings?.value).toBe(1000);
  });
});
