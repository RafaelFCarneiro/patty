import { describe, expect, it } from 'vitest';
import { toIsoDate } from '../../../../src/logic/period.js';
import { PersistOp, type Persistable, type PersistOutcome } from '@rfc0/effect-runner';
import {
  deleteInvestmentEvent,
  listInvestmentEvents,
  openPosition,
  updateInvestmentEvent,
} from '../../../../src/controllers/investment/events.js';
import { ACCOUNT_ENTITY_TAG, AccountType, type AccountEntity } from '../../../../src/models/account.js';
import type { AssetEntity } from '../../../../src/models/investment/asset.js';
import {
  INVESTMENT_EVENT_ENTITY_TAG,
  InvestmentEventType,
  OpenPositionSchema,
  UpdateInvestmentEventSchema,
  investmentErrors,
  type DeleteInvestmentEventInput,
  type InvestmentEventEntity,
} from '../../../../src/models/investment/core.js';
import type { Deps } from '../../../../src/controllers/deps.js';
import { confirmedDelete } from '../../fixtures/confirmations.js';
import { accountCheck, decided, decidedWith, investmentDeps } from '../../fixtures/investment-deps.js';
import { investmentAccount, kncrAsset, NOW, nuAsset, openingEvent, priceOf } from '../../fixtures/investment.js';
import * as idempotency from '../../../../src/logic/investment/idempotency.js';

const account = (overrides: Partial<AccountEntity> = {}): AccountEntity => ({
  ...investmentAccount(),
  version: 3,
  ...overrides,
});
const asset = (overrides: Partial<AssetEntity> = {}): AssetEntity => ({ ...nuAsset(), version: 1, ...overrides });
const eventEntity = (overrides: Partial<InvestmentEventEntity> = {}): InvestmentEventEntity => ({
  ...openingEvent(),
  version: 5,
  ...overrides,
});

const stored = (id: string, applied = true): PersistOutcome[] => [
  { entity: ACCOUNT_ENTITY_TAG, applied: true },
  { entity: INVESTMENT_EVENT_ENTITY_TAG, applied, read: id },
];

const OPEN = { account: 'Nu Holdings (NYSE:NU)', asset: 'NU', quantity: 10, avgCost: 8 };

describe('openPosition', () => {
  const world = { accounts: [account({ initialBalance: 500 })], assets: [asset()], ids: ['event-new'] };

  it('gathers the account’s activity and sets its cash so the balance equals remainingCash', async () => {
    const activity = {
      transactions: 3,
      movements: { income: 0, expenses: 0, transfersIn: 1000, transfersOut: 0, buyLegs: 0, sellLegs: 0 },
    };
    const { persist, response } = await decidedWith(
      openPosition(investmentDeps({ ...world, accounts: [account({ initialBalance: 0 })], activity }), {
        ...OPEN,
        remainingCash: 0,
      }),
      stored('event-new'),
    );
    expect(persist[0]).toMatchObject({ model: { initialBalance: -1000, cashBeforeHoldings: 0 } });
    expect(response).toMatchObject({ existingActivity: { transactions: 3, net: 1000 } });
    expect((response as { warnings: string[] }).warnings).toHaveLength(1);
  });

  it('counts the cash legs of trades already settling on the account in the cash it keeps', async () => {
    const buyOfOther = eventEntity({
      id: 'earlier-buy',
      assetId: 'asset-kncr',
      type: InvestmentEventType.enum.buy,
      date: '2026-10-01',
      quantity: 5,
      unitCost: 50,
      fees: 0,
      cashAccountId: 'acc-inv',
    });
    const { persist } = await decidedWith(
      openPosition(investmentDeps({ ...world, accounts: [account({ initialBalance: 0 })], events: [buyOfOther] }), {
        ...OPEN,
        remainingCash: 85,
      }),
      stored('event-new'),
    );
    expect(persist[0]).toMatchObject({ model: { initialBalance: 85 + 250 } });
  });

  it('reports no activity and no warning when the account has no effective transactions', async () => {
    const { response } = await decidedWith(
      openPosition(investmentDeps(world), { ...OPEN, remainingCash: 0 }),
      stored('event-new'),
    );
    expect(response).toMatchObject({ warnings: [], existingActivity: { transactions: 0, net: 0 } });
  });

  it('writes the account (cash, cash from before) and the opening in ONE batch, the account first', async () => {
    const { persist, response } = await decidedWith(
      openPosition(investmentDeps(world), { ...OPEN, remainingCash: 85 }),
      stored('event-new'),
    );
    expect(persist).toEqual([
      {
        op: PersistOp.enum.update,
        entity: ACCOUNT_ENTITY_TAG,
        model: { ...investmentAccount(), initialBalance: 85, cashBeforeHoldings: 500, version: 3 },
      },
      {
        op: PersistOp.enum.insert,
        entity: INVESTMENT_EVENT_ENTITY_TAG,
        model: {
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
        },
        idempotencyKey: idempotency.deriveKey(
          { accountId: 'acc-inv', assetId: 'asset-nu', type: 'opening', date: '2026-11-18', quantity: 10, unitCost: 8 },
          2,
        ),
      },
    ]);
    expect(response).toEqual({
      id: 'event-new',
      account: 'Nu Holdings (NYSE:NU)',
      asset: 'NYSE:NU',
      type: 'opening',
      date: '2026-11-18',
      quantity: 10,
      avgCost: 8,
      fees: null,
      cashAccount: null,
      ratioFrom: null,
      ratioTo: null,
      note: null,
      costBasis: 80,
      warnings: [],
      created: true,
      existingActivity: { transactions: 0, net: 0 },
    });
  });

  it('sets the account cash to 0 by default, so the old static value is never counted with the holding', async () => {
    const { persist } = await decided(openPosition(investmentDeps(world), OPEN));
    expect(persist[0]).toMatchObject({ entity: ACCOUNT_ENTITY_TAG, model: { initialBalance: 0 } });
  });

  it('always writes the account, bumping its version, even when the cash stays', async () => {
    const deps = investmentDeps({ ...world, accounts: [account({ initialBalance: 0, version: 9 })] });
    const { persist } = await decided(openPosition(deps, OPEN));
    expect(persist.map((p) => p.op)).toEqual([PersistOp.enum.update, PersistOp.enum.insert]);
    expect(persist[0]).toMatchObject({
      entity: ACCOUNT_ENTITY_TAG,
      model: { id: 'acc-inv', version: 9, initialBalance: 0, cashBeforeHoldings: null },
    });
  });

  it('remembers the cash from before the holdings only the first time the cash changes', async () => {
    const first = await decided(openPosition(investmentDeps(world), { ...OPEN, remainingCash: 85 }));
    expect(first.persist[0]).toMatchObject({ model: { initialBalance: 85, cashBeforeHoldings: 500 } });

    const later = investmentDeps({
      ...world,
      accounts: [account({ initialBalance: 85, cashBeforeHoldings: 500 })],
      events: [eventEntity({ assetId: 'asset-kncr' })],
      assets: [asset(), asset(kncrAsset())],
    });
    const second = await decided(openPosition(later, { ...OPEN, remainingCash: 0 }));
    expect(second.persist[0]).toMatchObject({ model: { initialBalance: 0, cashBeforeHoldings: 500 } });
  });

  it('reads the stored account once: type check, replaced cash and update version share one snapshot', async () => {
    const deps = investmentDeps(world);
    let reads = 0;
    const findRawById = deps.accounts.findRawById;
    deps.accounts.findRawById = async (id) => {
      reads += 1;
      return findRawById(id);
    };
    await decided(openPosition(deps, OPEN));
    expect(reads).toBe(1);
  });

  it('defaults the average cost to the latest price and says so in a warning', async () => {
    const deps = investmentDeps({
      ...world,
      prices: [{ ...priceOf(nuAsset(), 13.2, '2026-11-18T12:00:00.000Z'), version: 0 }],
    });
    const { persist, response } = await decidedWith(
      openPosition(deps, { account: OPEN.account, asset: 'NU', quantity: 10 }),
      stored('event-new'),
    );
    expect(persist[1]).toMatchObject({ model: { unitCost: 13.2 } });
    expect(response.warnings).toHaveLength(1);
    expect(response.warnings[0]).toContain('P&L for NYSE:NU starts at the latest price (13.2');
  });

  describe('with a split recorded in another account', () => {
    const split = eventEntity({
      id: 'other-split',
      accountId: 'acc-other',
      type: InvestmentEventType.enum.split,
      date: '2026-11-10',
      ratioFrom: 1,
      ratioTo: 2,
      quantity: 1,
      unitCost: 0,
    });
    const quoted = () =>
      investmentDeps({
        ...world,
        events: [split],
        prices: [{ ...priceOf(nuAsset(), 20, '2026-11-05T12:00:00.000Z'), version: 0 }],
      });
    const open = async (input: Record<string, unknown>) =>
      decidedWith(
        openPosition(quoted(), { account: OPEN.account, asset: 'NU', quantity: 10, ...input }),
        stored('event-new'),
      );

    it('defaults the cost to the quote adjusted by that split, and the warning shows the price used', async () => {
      const { persist, response } = await open({});
      expect(persist[1]).toMatchObject({ model: { unitCost: 10 } });
      expect(response.warnings[0]).toContain('starts at the latest price, split-adjusted (10 as of');
    });

    it('does not apply a split dated on the opening date', async () => {
      const { persist } = await open({ date: '2026-11-10' });
      expect(persist[1]).toMatchObject({ model: { unitCost: 20 } });
    });

    it('leaves an explicit average cost untouched', async () => {
      const { persist } = await open({ avgCost: 8 });
      expect(persist[1]).toMatchObject({ model: { unitCost: 8 } });
    });

    it('does not apply a split dated after the opening date', async () => {
      const { persist } = await open({ date: '2026-11-08' });
      expect(persist[1]).toMatchObject({ model: { unitCost: 20 } });
    });
  });

  it('multiplies the quote back for an opening dated before a split the quote already reflects', async () => {
    const earlierSplit = eventEntity({
      id: 'other-split',
      accountId: 'acc-other',
      type: InvestmentEventType.enum.split,
      date: '2026-11-03',
      ratioFrom: 1,
      ratioTo: 2,
      quantity: 1,
      unitCost: 0,
    });
    const deps = investmentDeps({
      ...world,
      events: [earlierSplit],
      prices: [{ ...priceOf(nuAsset(), 20, '2026-11-05T12:00:00.000Z'), version: 0 }],
    });
    const { persist, response } = await decidedWith(
      openPosition(deps, { account: OPEN.account, asset: 'NU', quantity: 10, date: '2026-11-01' }),
      stored('event-new'),
    );
    expect(persist[1]).toMatchObject({ model: { unitCost: 40 } });
    expect(response.warnings[0]).toContain('starts at the latest price, split-adjusted (40 as of');
  });

  it('answers from the outcome: the stored event’s id, created true for a new opening', async () => {
    const { response } = await decidedWith(openPosition(investmentDeps(world), OPEN), stored('event-new'));
    expect(response).toMatchObject({ id: 'event-new', created: true });
  });

  it('answers a duplicate with the surviving event’s id and created false, not the id it minted', async () => {
    const { response } = await decidedWith(openPosition(investmentDeps(world), OPEN), stored('event-first', false));
    expect(response).toMatchObject({ id: 'event-first', created: false });
  });

  it('is refused with no average cost and no price, writing nothing', async () => {
    const result = await openPosition(investmentDeps(world), { account: OPEN.account, asset: 'NU', quantity: 10 });
    expect(result._unsafeUnwrapErr()).toEqual(investmentErrors.noPriceNoCost('NYSE:NU'));
  });

  it('is refused on an account that is not an investment account', async () => {
    const deps = investmentDeps({ ...world, accounts: [account({ type: AccountType.enum.checking })] });
    expect((await openPosition(deps, OPEN))._unsafeUnwrapErr()).toEqual(
      investmentErrors.notInvestmentAccount('Nu Holdings (NYSE:NU)', 'checking'),
    );
  });

  it('treats another user’s account as one that does not exist (the repo only lists the caller’s)', async () => {
    const deps = investmentDeps({ ...world, accounts: [] });
    expect((await openPosition(deps, OPEN))._unsafeUnwrapErr()).toMatchObject({ code: 'unknown_account' });
  });

  it('is refused for an unknown asset, listing the registered ones', async () => {
    expect((await openPosition(investmentDeps(world), { ...OPEN, asset: 'ZZZ' }))._unsafeUnwrapErr()).toEqual({
      code: 'unknown_asset',
      query: 'ZZZ',
      candidates: ['NYSE:NU'],
    });
  });

  it('records the same opening again as a no-op: nothing written, the stored event’s id, created false', async () => {
    const deps = investmentDeps({ ...world, events: [eventEntity({ id: 'stored' })] });
    const { persist, response } = await decided(
      openPosition(deps, { ...OPEN, date: '2026-11-01', quantity: 10, avgCost: 8 }),
    );
    expect(persist).toEqual([accountCheck(account())]);
    expect(response).toMatchObject({ id: 'stored', created: false });
  });

  it('is refused for a second opening of the same account and asset: edit the first instead', async () => {
    const deps = investmentDeps({ ...world, events: [eventEntity()] });
    expect((await openPosition(deps, OPEN))._unsafeUnwrapErr()).toEqual(
      investmentErrors.openingExists('Nu Holdings (NYSE:NU)', 'NYSE:NU'),
    );
  });

  it('still allows an opening of another asset in the same account', async () => {
    const deps = investmentDeps({
      ...world,
      assets: [asset(), asset(kncrAsset())],
      events: [eventEntity()],
    });
    expect((await openPosition(deps, { ...OPEN, asset: 'KNCR11' })).isOk()).toBe(true);
  });

  it('refuses a quantity of zero or less at the boundary, before the flow runs', () => {
    expect(OpenPositionSchema.safeParse({ ...OPEN, quantity: 0 }).success).toBe(false);
    expect(OpenPositionSchema.safeParse({ ...OPEN, quantity: -1 }).success).toBe(false);
    expect(OpenPositionSchema.safeParse({ ...OPEN, avgCost: -1 }).success).toBe(false);
    expect(OpenPositionSchema.safeParse({ ...OPEN, remainingCash: -1 }).success).toBe(false);
    expect(OpenPositionSchema.safeParse(OPEN).success).toBe(true);
  });

  it('uses the given date, not today', async () => {
    const { persist } = await decided(openPosition(investmentDeps(world), { ...OPEN, date: '2026-10-05' }));
    expect(persist[1]).toMatchObject({ model: { date: '2026-10-05' } });
    expect(toIsoDate(NOW)).toBe('2026-11-18');
  });
});

describe('an event of any type', () => {
  it('open_position records an opening whatever it is asked, and has no field to ask for another type', async () => {
    expect(Object.keys(OpenPositionSchema.shape)).not.toContain('type');
    const { persist } = await decided(
      openPosition(investmentDeps({ accounts: [account()], assets: [asset()], ids: ['event-new'] }), OPEN),
    );
    const event = persist.find((p) => p.entity === INVESTMENT_EVENT_ENTITY_TAG);
    expect(event).toMatchObject({ model: { type: InvestmentEventType.enum.opening } });
  });

  it('an update has no field to change the type', () => {
    expect(Object.keys(UpdateInvestmentEventSchema.shape)).not.toContain('type');
  });
});

describe('listInvestmentEvents', () => {
  const deps = investmentDeps({
    accounts: [account()],
    assets: [asset(), asset(kncrAsset())],
    events: [eventEntity(), eventEntity({ id: 'event-2', assetId: 'asset-kncr', quantity: 4 })],
  });

  it('shows every event with its account name and asset label', async () => {
    const events = (await listInvestmentEvents(deps, {}))._unsafeUnwrap();
    expect(events.map((e) => [e.id, e.account, e.asset, e.quantity])).toEqual([
      ['event-1', 'Nu Holdings (NYSE:NU)', 'NYSE:NU', 10],
      ['event-2', 'Nu Holdings (NYSE:NU)', 'B3:KNCR11', 4],
    ]);
  });

  it('narrows to one account and/or asset', async () => {
    expect((await listInvestmentEvents(deps, { asset: 'KNCR11' }))._unsafeUnwrap().map((e) => e.id)).toEqual([
      'event-2',
    ]);
    expect(
      (await listInvestmentEvents(deps, { account: 'Nu Holdings (NYSE:NU)', asset: 'NU' }))._unsafeUnwrap(),
    ).toHaveLength(1);
  });

  it('refuses an unknown account or asset by name', async () => {
    expect((await listInvestmentEvents(deps, { account: 'Nope' }))._unsafeUnwrapErr()).toMatchObject({
      code: 'unknown_account',
    });
    expect((await listInvestmentEvents(deps, { asset: 'ZZZ' }))._unsafeUnwrapErr()).toMatchObject({
      code: 'unknown_asset',
    });
  });
});

describe('updateInvestmentEvent', () => {
  const deps = investmentDeps({ accounts: [account()], assets: [asset()], events: [eventEntity()] });

  it('emits a version-guarded update of only the fields given, and answers with the new view', async () => {
    const { persist, response } = await decided(
      updateInvestmentEvent(deps, { id: 'event-1', quantity: 12, avgCost: 9 }),
    );
    expect(persist).toEqual([
      { op: PersistOp.enum.update, entity: ACCOUNT_ENTITY_TAG, model: account() },
      {
        op: PersistOp.enum.update,
        entity: INVESTMENT_EVENT_ENTITY_TAG,
        model: { ...eventEntity(), quantity: 12, unitCost: 9 },
      },
    ]);
    expect(response).toMatchObject({ id: 'event-1', quantity: 12, avgCost: 9, asset: 'NYSE:NU' });
  });

  it('writes nothing for a patch that changes nothing', async () => {
    expect((await decided(updateInvestmentEvent(deps, { id: 'event-1', quantity: 10 }))).persist).toEqual([]);
  });

  it('refuses an id that is not the caller’s or does not exist', async () => {
    expect((await updateInvestmentEvent(deps, { id: 'nope', quantity: 1 }))._unsafeUnwrapErr()).toEqual(
      investmentErrors.unknownEvent('nope'),
    );
  });
});

/** Preview, confirm, and check that the confirmed batch first checks the event's version; answers the rest. */
const deletedBy = async (deps: Deps, input: DeleteInvestmentEventInput) => {
  const { persist, response } = (await confirmedDelete((i) => deleteInvestmentEvent(deps, i), input))._unsafeUnwrap();
  const [check, ...removal] = persist;
  expect(check).toMatchObject({ op: PersistOp.enum.check, entity: INVESTMENT_EVENT_ENTITY_TAG, id: input.id });
  return { persist: removal, response };
};

describe('deleteInvestmentEvent — the account’s conversion state comes back with its last event', () => {
  const converted = (overrides: Partial<AccountEntity> = {}) =>
    account({ initialBalance: 85, cashBeforeHoldings: 700, version: 7, ...overrides });
  const openingA = eventEntity({ id: 'A' });
  const openingB = eventEntity({ id: 'B', assetId: 'asset-kncr' });
  const world2 = (events: InvestmentEventEntity[], acc = converted()) =>
    investmentDeps({ accounts: [acc], assets: [asset(), asset(kncrAsset())], events });

  it('the only opening: restores the cash from before, clears it, and says so — one batch, account first', async () => {
    const { persist, response } = await deletedBy(world2([openingA]), { id: 'A' });
    expect(persist).toEqual([
      {
        op: PersistOp.enum.update,
        entity: ACCOUNT_ENTITY_TAG,
        model: { ...investmentAccount(), initialBalance: 700, cashBeforeHoldings: null, version: 7 },
      },
      { op: PersistOp.enum.delete, entity: INVESTMENT_EVENT_ENTITY_TAG, id: 'A', version: 5 },
    ]);
    expect(response).toEqual({
      deleted: true,
      restoredCash: { account: 'Nu Holdings (NYSE:NU)', initialBalance: 700 },
    });
  });

  it('with another opening on the account: allowed, nothing restored, the account still written', async () => {
    const { persist, response } = await deletedBy(world2([openingA, openingB]), { id: 'A' });
    expect(persist[0]).toMatchObject({
      entity: ACCOUNT_ENTITY_TAG,
      model: { initialBalance: 85, cashBeforeHoldings: 700, version: 7 },
    });
    expect(persist[1]).toMatchObject({ op: PersistOp.enum.delete, id: 'A' });
    expect(response).toEqual({ deleted: true });
  });

  it('any order works: B first restores nothing, then A, now last, gives the 700 back', async () => {
    const first = await deletedBy(world2([openingA, openingB]), { id: 'B' });
    expect(first.response).toEqual({ deleted: true });
    const last = await deletedBy(world2([openingA]), { id: 'A' });
    expect(last.response).toMatchObject({ restoredCash: { initialBalance: 700 } });
  });

  it('a conversion that remembered nothing restores nothing, but still writes the account', async () => {
    const plain = world2([openingA], converted({ cashBeforeHoldings: null }));
    const { persist, response } = await deletedBy(plain, { id: 'A' });
    expect(persist[0]).toMatchObject({ model: { initialBalance: 85, cashBeforeHoldings: null } });
    expect(response).toEqual({ deleted: true });
  });

  it('reads the account before its other events, so a sibling opened in between conflicts on the version', async () => {
    const deps = world2([openingA, openingB]);
    const order: string[] = [];
    const findRawById = deps.accounts.findRawById;
    const list = deps.investments.list;
    deps.accounts.findRawById = async (id) => {
      order.push('account');
      return findRawById(id);
    };
    deps.investments.list = async (filter) => {
      order.push('events');
      return list(filter);
    };
    await deletedBy(deps, { id: 'A' });
    expect(order).toEqual(['account', 'events', 'account', 'events']);
  });

  it('an event of any other type writes the account too, and as the last one restores the cash', async () => {
    const other = world2([eventEntity({ id: 'T', type: InvestmentEventType.enum.buy })]);
    const { persist, response } = await deletedBy(other, { id: 'T' });
    expect(persist.map((p) => p.entity)).toEqual([ACCOUNT_ENTITY_TAG, INVESTMENT_EVENT_ENTITY_TAG]);
    expect(response).toEqual({
      deleted: true,
      restoredCash: { account: 'Nu Holdings (NYSE:NU)', initialBalance: 700 },
    });
  });

  it('is idempotent: an id that is not the caller’s deletes nothing and writes nothing', async () => {
    const { persist, response } = await decided(deleteInvestmentEvent(world2([openingA]), { id: 'someone-elses' }));
    expect(persist).toEqual([]);
    expect(response).toEqual({ deleted: false });
  });
});

const modelOf = (persistable: Persistable | undefined) =>
  (persistable as { model: { id: string; idempotencyKey: string } }).model;

describe('updateInvestmentEvent — every event type', () => {
  const buyEvent = eventEntity({
    id: 'buy-1',
    type: InvestmentEventType.enum.buy,
    date: '2026-02-01',
    quantity: 5,
    unitCost: 9,
    fees: 1,
    cashAccountId: 'acc-inv',
  });
  const sellEvent = eventEntity({
    id: 'sell-1',
    type: InvestmentEventType.enum.sell,
    date: '2026-03-01',
    quantity: 12,
    unitCost: 11,
    fees: 0,
    cashAccountId: 'acc-inv',
  });
  const splitEvent = eventEntity({
    id: 'split-1',
    type: InvestmentEventType.enum.split,
    date: '2026-02-15',
    quantity: 1,
    unitCost: 0,
    ratioFrom: 1,
    ratioTo: 2,
  });
  const cash = account({ id: 'acc-cash', name: 'Checking USD', type: AccountType.enum.checking });
  const opening = eventEntity({ date: '2026-01-01' });
  const deps = (events: InvestmentEventEntity[]) =>
    investmentDeps({ accounts: [account(), cash], assets: [asset()], events });

  it('edits a buy’s price, fees and cash account, writing the account with it', async () => {
    const { persist, response } = await decided(
      updateInvestmentEvent(deps([opening, buyEvent]), {
        id: 'buy-1',
        price: 10,
        fees: 2,
        cashAccount: 'Checking USD',
      }),
    );
    expect(persist.map((p) => p.entity)).toEqual([ACCOUNT_ENTITY_TAG, ACCOUNT_ENTITY_TAG, INVESTMENT_EVENT_ENTITY_TAG]);
    expect(persist[1]).toMatchObject({ model: { id: 'acc-cash' } });
    expect(persist[2]).toMatchObject({ model: { unitCost: 10, fees: 2, cashAccountId: 'acc-cash' } });
    expect(response).toMatchObject({ avgCost: 10, fees: 2, cashAccount: 'Checking USD' });
  });

  it('moving a trade between two cash accounts writes both, besides the investment account', async () => {
    const other = account({ id: 'acc-other', name: 'Savings USD', type: AccountType.enum.savings });
    const moved = eventEntity({ ...buyEvent, cashAccountId: 'acc-cash' });
    const { persist } = await decided(
      updateInvestmentEvent(
        investmentDeps({ accounts: [account(), cash, other], assets: [asset()], events: [opening, moved] }),
        { id: 'buy-1', cashAccount: 'Savings USD' },
      ),
    );
    expect(persist.map((p) => modelOf(p).id)).toEqual(['acc-inv', 'acc-cash', 'acc-other', 'buy-1']);
  });

  it('writes no key on an edit: the event keeps the one it was inserted with', async () => {
    const { persist } = await decided(updateInvestmentEvent(deps([opening, buyEvent]), { id: 'buy-1', quantity: 6 }));
    expect(modelOf(persist[1])).not.toHaveProperty('idempotencyKey');
  });

  it('edits a discriminated twin’s note without refusing it as a duplicate of its sibling', async () => {
    const twin = eventEntity({ ...buyEvent, id: 'buy-2' });
    const { persist } = await decided(
      updateInvestmentEvent(deps([opening, buyEvent, twin]), { id: 'buy-2', note: 'second lot' }),
    );
    expect(modelOf(persist[1])).toMatchObject({ id: 'buy-2', note: 'second lot' });
  });

  it('refuses a sell moved before the buy that covers it', async () => {
    const covered = eventEntity({ ...sellEvent, quantity: 12 });
    const result = await updateInvestmentEvent(
      deps([eventEntity({ date: '2026-01-01', quantity: 1 }), buyEvent, covered]),
      {
        id: 'sell-1',
        date: '2026-01-15',
      },
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({
      issues: ['NYSE:NU would be short by 11 unit(s) on 2026-01-15 — more is sold than held'],
    });
  });

  it('edits a split’s ratio', async () => {
    const { persist, response } = await decided(
      updateInvestmentEvent(deps([opening, splitEvent]), { id: 'split-1', ratioFrom: 1, ratioTo: 4 }),
    );
    expect(persist[1]).toMatchObject({ model: { ratioTo: 4 } });
    expect(response).toMatchObject({ ratioFrom: 1, ratioTo: 4, quantity: null });
  });

  it('refuses a field the event type does not store', async () => {
    const error = (
      await updateInvestmentEvent(deps([opening, buyEvent]), { id: 'buy-1', avgCost: 3 })
    )._unsafeUnwrapErr();
    expect(error).toEqual(investmentErrors.fieldNotStored(InvestmentEventType.enum.buy, ['avgCost']));
    expect(
      (await updateInvestmentEvent(deps([opening, splitEvent]), { id: 'split-1', quantity: 2 }))._unsafeUnwrapErr(),
    ).toEqual(investmentErrors.fieldNotStored(InvestmentEventType.enum.split, ['quantity']));
  });

  it('refuses an edit that makes a split change nothing', async () => {
    const result = await updateInvestmentEvent(deps([opening, splitEvent]), {
      id: 'split-1',
      ratioFrom: 2,
      ratioTo: 2,
    });
    expect(result._unsafeUnwrapErr()).toEqual(investmentErrors.noopSplit('NYSE:NU'));
  });

  it('refuses an edit of an earlier buy that leaves a later sell short, with the date and shortfall', async () => {
    const result = await updateInvestmentEvent(deps([buyEvent, sellEvent, opening]), {
      id: 'buy-1',
      quantity: 5,
      date: '2026-04-01',
    });
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 2 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('refuses an edit of a split that leaves a later sell short', async () => {
    const result = await updateInvestmentEvent(deps([opening, splitEvent, sellEvent]), {
      id: 'split-1',
      ratioTo: 1,
      ratioFrom: 2,
    });
    expect(result._unsafeUnwrapErr()).toMatchObject({ issues: [expect.stringContaining('would be short by')] });
  });

  it('refuses a sell raised past the units held', async () => {
    const result = await updateInvestmentEvent(deps([opening, sellEvent]), { id: 'sell-1', quantity: 30 });
    expect(result._unsafeUnwrapErr()).toMatchObject({ issues: [expect.stringContaining('short by 20')] });
  });

  it('refuses a cash account in another currency than the asset', async () => {
    const brl = account({ id: 'acc-brl', name: 'Reais', currency: 'BRL', type: AccountType.enum.checking });
    const withBrl = investmentDeps({ accounts: [account(), brl], assets: [asset()], events: [opening, buyEvent] });
    const result = await updateInvestmentEvent(withBrl, { id: 'buy-1', cashAccount: 'Reais' });
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.cashCurrencyMismatch({ name: 'Reais', currency: 'BRL' }, { label: 'NYSE:NU', currency: 'USD' }),
    );
  });
});

describe('deleteInvestmentEvent — every event type', () => {
  const opening = eventEntity({ id: 'A', date: '2026-01-01' });
  const buyEvent = eventEntity({
    id: 'buy-1',
    type: InvestmentEventType.enum.buy,
    date: '2026-02-01',
    quantity: 5,
    unitCost: 9,
    fees: 0,
    cashAccountId: 'acc-inv',
  });
  const sellEvent = eventEntity({
    id: 'sell-1',
    type: InvestmentEventType.enum.sell,
    date: '2026-03-01',
    quantity: 12,
    unitCost: 11,
    fees: 0,
    cashAccountId: 'acc-inv',
  });
  const converted = account({ initialBalance: 85, cashBeforeHoldings: 700, version: 7 });
  const deps = (events: InvestmentEventEntity[]) =>
    investmentDeps({ accounts: [converted], assets: [asset()], events });

  it('refuses to delete a buy a later sell depends on, naming the date and the shortfall', async () => {
    const result = await deleteInvestmentEvent(deps([opening, buyEvent, sellEvent]), { id: 'buy-1' });
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 2 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('deletes a sell nothing depends on: the account is written, nothing restored while others remain', async () => {
    const { persist, response } = await deletedBy(deps([opening, buyEvent, sellEvent]), { id: 'sell-1' });
    expect(persist.map((p) => p.entity)).toEqual([ACCOUNT_ENTITY_TAG, INVESTMENT_EVENT_ENTITY_TAG]);
    expect(response).toEqual({ deleted: true });
  });

  it.each([InvestmentEventType.enum.buy, InvestmentEventType.enum.sell, InvestmentEventType.enum.split])(
    'a %s that is the account’s last event gives the remembered cash back',
    async (type) => {
      const only = eventEntity({
        id: 'only',
        type,
        date: '2026-02-01',
        quantity: 1,
        unitCost: 1,
        ratioFrom: 1,
        ratioTo: 2,
      });
      const { persist, response } = await deletedBy(deps([only]), { id: 'only' });
      expect(persist[0]).toMatchObject({ model: { initialBalance: 700, cashBeforeHoldings: null } });
      expect(response).toEqual({
        deleted: true,
        restoredCash: { account: 'Nu Holdings (NYSE:NU)', initialBalance: 700 },
      });
    },
  );

  it('refuses to delete an opening a later sell needs', async () => {
    const result = await deleteInvestmentEvent(deps([opening, sellEvent]), { id: 'A' });
    expect(result._unsafeUnwrapErr()).toMatchObject({ issues: [expect.stringContaining('short by 12')] });
  });

  it('refuses to delete a split a later sell depends on, naming the shortfall', async () => {
    const early = eventEntity({ id: 'A', date: '2026-01-01', quantity: 10 });
    const split = eventEntity({
      id: 'split-1',
      type: InvestmentEventType.enum.split,
      date: '2026-02-01',
      quantity: 1,
      unitCost: 0,
      ratioFrom: 1,
      ratioTo: 2,
    });
    const late = eventEntity({ ...sellEvent, date: '2026-03-01', quantity: 15 });
    const result = await deleteInvestmentEvent(deps([early, split, late]), { id: 'split-1' });
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['NYSE:NU would be short by 5 unit(s) on 2026-03-01 — more is sold than held'],
    });
  });

  it('deleting a trade settled on another account writes that account too: its balance changes', async () => {
    const cash = account({ id: 'acc-cash', name: 'Checking USD', type: AccountType.enum.checking });
    const settled = eventEntity({ ...buyEvent, cashAccountId: 'acc-cash' });
    const { persist } = await deletedBy(
      investmentDeps({ accounts: [converted, cash], assets: [asset()], events: [opening, settled] }),
      { id: 'buy-1' },
    );
    expect(persist.map((p) => p.entity)).toEqual([ACCOUNT_ENTITY_TAG, ACCOUNT_ENTITY_TAG, INVESTMENT_EVENT_ENTITY_TAG]);
    expect(persist[1]).toMatchObject({ model: { id: 'acc-cash' } });
  });

  it('a deletion that is not the last restores nothing, of any type', async () => {
    const { persist, response } = await deletedBy(deps([opening, buyEvent]), { id: 'buy-1' });
    expect(persist[0]).toMatchObject({ model: { initialBalance: 85, cashBeforeHoldings: 700 } });
    expect(response).toEqual({ deleted: true });
  });
});

describe('an edit decides from the snapshots it guards, not from the earlier list read', () => {
  const cash = account({ id: 'acc-cash', name: 'Checking USD', type: AccountType.enum.checking });
  const opening = eventEntity({ id: 'A', date: '2026-01-01' });
  const buyEvent = eventEntity({
    id: 'buy-1',
    type: InvestmentEventType.enum.buy,
    date: '2026-02-01',
    quantity: 5,
    unitCost: 9,
    fees: 0,
    cashAccountId: 'acc-inv',
  });

  it('refuses a cash account whose snapshot changed currency after it was listed', async () => {
    const base = investmentDeps({ accounts: [account(), cash], assets: [asset()], events: [opening, buyEvent] });
    const stale = {
      ...base,
      accounts: {
        ...base.accounts,
        findRawById: async (id: string) =>
          id === cash.id ? { ...cash, currency: 'BRL' as const } : await base.accounts.findRawById(id),
      },
    };
    const result = await updateInvestmentEvent(stale, { id: 'buy-1', cashAccount: 'Checking USD' });
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.cashCurrencyMismatch(
        { name: 'Checking USD', currency: 'BRL' },
        { label: 'NYSE:NU', currency: 'USD' },
      ),
    );
  });
});

describe('an opening is the first event of its position', () => {
  const buyEvent = eventEntity({
    id: 'buy-1',
    type: InvestmentEventType.enum.buy,
    date: '2026-02-01',
    quantity: 5,
    unitCost: 9,
    fees: 0,
    cashAccountId: 'acc-inv',
  });
  const opening = eventEntity({ id: 'A', date: '2026-01-01' });
  const world = (events: InvestmentEventEntity[]) =>
    investmentDeps({ accounts: [account()], assets: [asset()], events });

  it('refuses open_position dated after a trade already on the position', async () => {
    const result = await openPosition(world([buyEvent]), { ...OPEN, date: '2026-03-01' });
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.precedesOpening('NYSE:NU', { type: 'buy', date: '2026-02-01', openingDate: '2026-03-01' }),
    );
  });

  it('refuses an edit that moves a buy before the opening', async () => {
    const result = await updateInvestmentEvent(world([opening, buyEvent]), { id: 'buy-1', date: '2025-12-01' });
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.precedesOpening('NYSE:NU', { type: 'buy', date: '2025-12-01', openingDate: '2026-01-01' }),
    );
  });

  it('refuses an edit that moves the opening after a buy', async () => {
    const result = await updateInvestmentEvent(world([opening, buyEvent]), { id: 'A', date: '2026-03-01' });
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.precedesOpening('NYSE:NU', { type: 'buy', date: '2026-02-01', openingDate: '2026-03-01' }),
    );
  });
});
