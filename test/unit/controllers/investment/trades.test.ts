import { describe, expect, it } from 'vitest';
import { PersistOp, type PersistOutcome } from '@rfc0/effect-runner';
import { buyAsset, recordSplit, sellAsset } from '../../../../src/controllers/investment/trades.js';
import { ACCOUNT_ENTITY_TAG, AccountType, type AccountEntity } from '../../../../src/models/account.js';
import type { AssetEntity } from '../../../../src/models/investment/asset.js';
import {
  INVESTMENT_EVENT_ENTITY_TAG,
  investmentErrors,
  InvestmentEventType,
  type InvestmentEventEntity,
} from '../../../../src/models/investment/core.js';
import * as trades from '../../../../src/logic/investment/trades.js';
import { accountCheck, decided, decidedWith, investmentDeps } from '../../fixtures/investment-deps.js';
import { investmentAccount, nuAsset, openingEvent } from '../../fixtures/investment.js';

const account = (overrides: Partial<AccountEntity> = {}): AccountEntity => ({
  ...investmentAccount(),
  version: 3,
  ...overrides,
});
const cashAccount = (overrides: Partial<AccountEntity> = {}): AccountEntity =>
  account({ id: 'acc-cash', name: 'Checking USD', type: AccountType.enum.checking, ...overrides });
const asset = (overrides: Partial<AssetEntity> = {}): AssetEntity => ({ ...nuAsset(), version: 1, ...overrides });
const opening = (overrides: Partial<InvestmentEventEntity> = {}): InvestmentEventEntity => ({
  ...openingEvent({ date: '2026-01-01', quantity: 10, unitCost: 8 }),
  version: 5,
  ...overrides,
});

const world = {
  accounts: [account(), cashAccount()],
  assets: [asset()],
  events: [opening()],
  ids: ['event-new'],
};

const TRADE = { account: 'Nu Holdings (NYSE:NU)', asset: 'NU', quantity: 4, price: 12, fees: 1, date: '2026-03-01' };

const stored = (id: string, applied = true): PersistOutcome[] => [
  { entity: ACCOUNT_ENTITY_TAG, applied: true },
  { entity: INVESTMENT_EVENT_ENTITY_TAG, applied, read: id },
];

describe('buyAsset', () => {
  it('writes the account and the buy in one batch, account first, with cash account and fees stored', async () => {
    const { persist, response } = await decidedWith(buyAsset(investmentDeps(world), TRADE), stored('event-new'));
    expect(persist).toEqual([
      { op: PersistOp.enum.update, entity: ACCOUNT_ENTITY_TAG, model: account() },
      {
        op: PersistOp.enum.insert,
        entity: INVESTMENT_EVENT_ENTITY_TAG,
        model: {
          id: 'event-new',
          accountId: 'acc-inv',
          assetId: 'asset-nu',
          type: 'buy',
          date: '2026-03-01',
          quantity: 4,
          unitCost: 12,
          fees: 1,
          cashAccountId: 'acc-inv',
          ratioFrom: null,
          ratioTo: null,
          note: null,
        },
        idempotencyKey: trades.buildKey({
          ...opening(),
          id: 'x',
          type: 'buy',
          date: '2026-03-01',
          quantity: 4,
          unitCost: 12,
        }),
      },
    ]);
    expect(response).toMatchObject({
      created: true,
      event: { id: 'event-new', type: 'buy', cashAccount: 'Nu Holdings (NYSE:NU)' },
      position: { quantity: 14, avgCost: (80 + 48 + 1) / 14 },
    });
  });

  it('settles on another cash account when one is given', async () => {
    const { persist } = await decided(buyAsset(investmentDeps(world), { ...TRADE, cashAccount: 'Checking USD' }));
    expect(persist.map((p) => p.entity)).toEqual([ACCOUNT_ENTITY_TAG, ACCOUNT_ENTITY_TAG, INVESTMENT_EVENT_ENTITY_TAG]);
    expect(persist[1]).toMatchObject({ model: { id: 'acc-cash' } });
    expect(persist[2]).toMatchObject({ model: { cashAccountId: 'acc-cash' } });
  });

  it('writes the investment account once when it is its own cash account', async () => {
    const { persist } = await decided(buyAsset(investmentDeps(world), TRADE));
    expect(persist.map((p) => p.entity)).toEqual([ACCOUNT_ENTITY_TAG, INVESTMENT_EVENT_ENTITY_TAG]);
  });

  it('defaults the fees to 0', async () => {
    const { persist } = await decided(buyAsset(investmentDeps(world), { ...TRADE, fees: undefined }));
    expect(persist[1]).toMatchObject({ model: { fees: 0 } });
  });

  it('refuses a cash account in another currency, a credit account, and an unknown one', async () => {
    const brl = cashAccount({ id: 'acc-brl', name: 'Reais', currency: 'BRL' });
    const card = cashAccount({ id: 'acc-card', name: 'Card: Visa', type: AccountType.enum.credit });
    const deps = investmentDeps({ ...world, accounts: [...world.accounts, brl, card] });
    expect((await buyAsset(deps, { ...TRADE, cashAccount: 'Reais' }))._unsafeUnwrapErr()).toEqual(
      investmentErrors.cashCurrencyMismatch({ name: 'Reais', currency: 'BRL' }, { label: 'NYSE:NU', currency: 'USD' }),
    );
    expect((await buyAsset(deps, { ...TRADE, cashAccount: 'Card: Visa' }))._unsafeUnwrapErr()).toEqual(
      investmentErrors.cashAccountNotOwned('Card: Visa', AccountType.enum.credit),
    );
    expect((await buyAsset(deps, { ...TRADE, cashAccount: 'Nope' }))._unsafeUnwrapErr()).toMatchObject({
      code: 'unknown_account',
    });
  });

  it('refuses a non-investment account and an unknown asset', async () => {
    expect(
      (await buyAsset(investmentDeps(world), { ...TRADE, account: 'Checking USD' }))._unsafeUnwrapErr(),
    ).toMatchObject({
      code: 'validation',
    });
    expect((await buyAsset(investmentDeps(world), { ...TRADE, asset: 'ZZZ' }))._unsafeUnwrapErr()).toMatchObject({
      code: 'unknown_asset',
    });
  });

  it('answers a replay with the stored event, writing nothing', async () => {
    const recorded = opening({
      id: 'event-old',
      type: InvestmentEventType.enum.buy,
      date: '2026-03-01',
      quantity: 4,
      unitCost: 12,
      fees: 0,
      cashAccountId: 'acc-inv',
    });
    const { persist, response } = await decided(
      buyAsset(investmentDeps({ ...world, events: [opening(), recorded] }), TRADE),
    );
    expect(persist).toEqual([accountCheck(account())]);
    expect(response).toMatchObject({ created: false, event: { id: 'event-old' }, position: { quantity: 14 } });
  });

  it('a discriminator makes an otherwise identical buy a new one', async () => {
    const recorded = opening({
      id: 'event-old',
      type: InvestmentEventType.enum.buy,
      date: '2026-03-01',
      quantity: 4,
      unitCost: 12,
    });
    const deps = investmentDeps({ ...world, events: [opening(), recorded] });
    const { persist } = await decided(buyAsset(deps, { ...TRADE, discriminator: 'second' }));
    expect(persist).toHaveLength(2);
  });

  it('answers a concurrent identical write as the stored event, not created', async () => {
    const { response } = await decidedWith(buyAsset(investmentDeps(world), TRADE), stored('event-won', false));
    expect(response).toMatchObject({ created: false, event: { id: 'event-won' } });
  });
});

describe('sellAsset', () => {
  it('reports the realized P&L and the position after, and writes the account with the sell', async () => {
    const { persist, response } = await decidedWith(sellAsset(investmentDeps(world), TRADE), stored('event-new'));
    expect(persist.map((p) => p.entity)).toEqual([ACCOUNT_ENTITY_TAG, INVESTMENT_EVENT_ENTITY_TAG]);
    expect(persist[1]).toMatchObject({ model: { type: 'sell', fees: 1 } });
    expect(response).toMatchObject({
      realizedPnl: 15,
      position: { quantity: 6, avgCost: 8, costBasis: 48 },
      created: true,
    });
  });

  it('refuses more than is held, with the date and the shortfall, and writes nothing', async () => {
    const result = await sellAsset(investmentDeps(world), { ...TRADE, quantity: 13 });
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 3 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('names a shortfall of 0.1 as typed, without binary noise', async () => {
    const result = await sellAsset(investmentDeps(world), { ...TRADE, quantity: 10.1 });
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 0.1 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('refuses a sell of 5e-10 with no holdings, naming the unrounded shortfall', async () => {
    const result = await sellAsset(investmentDeps({ ...world, events: [] }), { ...TRADE, quantity: 5e-10 });
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 0.0000000005 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('refuses a sell with no position at all', async () => {
    const result = await sellAsset(investmentDeps({ ...world, events: [] }), TRADE);
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'validation' });
  });

  it('lets a same-day sell see that day’s buys', async () => {
    const sameDayBuy = opening({
      id: 'b',
      type: InvestmentEventType.enum.buy,
      date: '2026-03-01',
      quantity: 5,
      unitCost: 9,
    });
    const deps = investmentDeps({ ...world, events: [opening(), sameDayBuy] });
    const { response } = await decidedWith(sellAsset(deps, { ...TRADE, quantity: 15 }), stored('event-new'));
    expect(response).toMatchObject({ position: { quantity: 0 } });
  });
});

describe('recordSplit', () => {
  const SPLIT = { account: 'Nu Holdings (NYSE:NU)', asset: 'NU', ratioFrom: 1, ratioTo: 2, date: '2026-04-01' };

  it('doubles the units and halves the average cost, with no cash account and the ratio stored', async () => {
    const { persist, response } = await decidedWith(recordSplit(investmentDeps(world), SPLIT), stored('event-new'));
    expect(persist[1]).toMatchObject({
      model: { type: 'split', ratioFrom: 1, ratioTo: 2, cashAccountId: null, fees: null },
    });
    expect(response).toMatchObject({
      event: { type: 'split', quantity: null, ratioFrom: 1, ratioTo: 2, cashAccount: null },
      position: { quantity: 20, avgCost: 4 },
    });
  });

  it('refuses a ratio that changes nothing and a non-investment account', async () => {
    expect((await recordSplit(investmentDeps(world), { ...SPLIT, ratioTo: 1 }))._unsafeUnwrapErr()).toMatchObject({
      code: 'validation',
    });
    expect(
      (await recordSplit(investmentDeps(world), { ...SPLIT, account: 'Checking USD' }))._unsafeUnwrapErr(),
    ).toMatchObject({
      code: 'validation',
    });
  });

  it('answers a replay of the same ratio on the same day as recorded', async () => {
    const recorded = opening({
      id: 'event-old',
      type: InvestmentEventType.enum.split,
      date: '2026-04-01',
      quantity: 1,
      unitCost: 0,
      ratioFrom: 1,
      ratioTo: 2,
    });
    const { persist, response } = await decided(
      recordSplit(investmentDeps({ ...world, events: [opening(), recorded] }), SPLIT),
    );
    expect(persist).toEqual([accountCheck(account())]);
    expect(response).toMatchObject({ created: false, position: { quantity: 20 } });
  });

  it('answers 2:4 after 1:2 on the same day as a replay: one split identity', async () => {
    const recorded = opening({
      id: 'event-old',
      type: InvestmentEventType.enum.split,
      date: '2026-04-01',
      quantity: 1,
      unitCost: 0,
      ratioFrom: 1,
      ratioTo: 2,
    });
    const { persist, response } = await decided(
      recordSplit(investmentDeps({ ...world, events: [opening(), recorded] }), { ...SPLIT, ratioFrom: 2, ratioTo: 4 }),
    );
    expect(persist).toEqual([accountCheck(account())]);
    expect(response).toMatchObject({ created: false, event: { id: 'event-old' }, position: { quantity: 20 } });
  });
});

describe('a trade decides from the snapshot it guards, not from the earlier list read', () => {
  const staleDeps = (changed: AccountEntity) => {
    const base = investmentDeps(world);
    return {
      ...base,
      accounts: {
        ...base.accounts,
        findRawById: async (id: string) =>
          (id === changed.id ? changed : null) ?? (await base.accounts.findRawById(id)),
      },
    };
  };

  it('refuses when the investment account stopped being one between the two reads', async () => {
    const result = await buyAsset(staleDeps(account({ type: AccountType.enum.checking })), TRADE);
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.notInvestmentAccount('Nu Holdings (NYSE:NU)', AccountType.enum.checking),
    );
  });

  it('refuses when the cash account changed currency between the two reads', async () => {
    const result = await buyAsset(staleDeps(cashAccount({ currency: 'BRL' })), {
      ...TRADE,
      cashAccount: 'Checking USD',
    });
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.cashCurrencyMismatch(
        { name: 'Checking USD', currency: 'BRL' },
        { label: 'NYSE:NU', currency: 'USD' },
      ),
    );
  });
});

describe('a replay is answered as the stored event, whatever the request or the state now says', () => {
  const storedBuy = async (cashAccountName?: string): Promise<InvestmentEventEntity> => {
    const { persist } = await decided(buyAsset(investmentDeps(world), { ...TRADE, cashAccount: cashAccountName }));
    return { ...(persist[persist.length - 1] as unknown as { model: InvestmentEventEntity }).model, version: 1 };
  };

  it('shows the cash account the stored event has, not the one the repeat named', async () => {
    const original = await storedBuy('Checking USD');
    const replay = await decided(buyAsset(investmentDeps({ ...world, events: [opening(), original] }), TRADE));
    expect(replay.persist).toEqual([accountCheck(account())]);
    expect(replay.persist).not.toContainEqual(expect.objectContaining({ id: cashAccount().id }));
    expect(replay.response).toMatchObject({ created: false, event: { cashAccount: 'Checking USD' } });
  });

  it('stays created: false after the cash account became one a new trade would refuse', async () => {
    const original = await storedBuy('Checking USD');
    const changed = cashAccount({ currency: 'BRL' });
    const replay = await decided(
      buyAsset(investmentDeps({ ...world, accounts: [account(), changed], events: [opening(), original] }), {
        ...TRADE,
        cashAccount: 'Checking USD',
      }),
    );
    expect(replay.response).toMatchObject({ created: false, event: { cashAccount: 'Checking USD' } });
  });
});
