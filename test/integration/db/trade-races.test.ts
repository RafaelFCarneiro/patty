import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as investmentAdapters from '../../../src/adapters/investment-events.js';
import { ConfirmationErrorCode } from '../../../src/models/deletion.js';
import { confirmedDelete, previewConfirmation } from '../../unit/fixtures/confirmations.js';
import { deleteAccount, getAccountBalances, updateAccount } from '../../../src/controllers/account/account.js';
import type { Deps, Scoped } from '../../../src/controllers/deps.js';
import {
  deleteInvestmentEvent,
  openPosition,
  updateInvestmentEvent,
} from '../../../src/controllers/investment/events.js';
import { buyAsset, recordSplit, sellAsset } from '../../../src/controllers/investment/trades.js';
import * as accountAdapters from '../../../src/adapters/accounts.js';
import { accounts, assets } from '../../../src/diplomat/db/schema.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import type { TradeInput } from '../../../src/models/investment/core.js';
import { buildApp, type AppContext } from '../app-builder.js';

let tmpDir: string;
let ctx: AppContext;
let scoped: Scoped;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-trade-races-'));
  ctx = await buildApp({ dbPath: join(tmpDir, 'test.db') });
  scoped = ctx.scopedAs({ userId: OWNER_USER_ID });
  await ctx.db.insert(assets).values({
    id: 'asset-race',
    symbol: 'RCE',
    exchange: 'ZZX',
    name: 'Race',
    assetClass: 'stock',
    currency: 'USD',
    pricing: 'market',
  });
});

afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const createAccount = (id: string, name: string, type: 'investment' | 'checking', initialBalance: number) =>
  ctx.db.insert(accounts).values({ id, name, type, currency: 'USD', initialBalance, userId: OWNER_USER_ID });

const trade = (account: string, date: string, quantity: number, cashAccount?: string): TradeInput => ({
  account,
  asset: 'RCE',
  quantity,
  price: 10,
  date,
  cashAccount,
});

const buy = (deps: Deps, input: TradeInput) =>
  scoped.runEffects(() => buyAsset(deps, input).map(investmentAdapters.outcomeToDb));

const sell = (deps: Deps, input: TradeInput) =>
  scoped.runEffects(() => sellAsset(deps, input).map(investmentAdapters.outcomeToDb));

/** `deps` that count how many times the flow read the position's events: a retried flow reads them again. */
const counting = (): { deps: Deps; reads: () => number } => {
  let reads = 0;
  return {
    reads: () => reads,
    deps: {
      ...scoped.deps,
      investments: {
        ...scoped.deps.investments,
        list: async (filter) => {
          reads += 1;
          return scoped.deps.investments.list(filter);
        },
      },
    },
  };
};

/** Both flows have read the position before either writes — the race of two writers on one account. */
const bothReadBeforeEitherWrites = (): (() => ReturnType<typeof counting>) => {
  let arrived = 0;
  let release: () => void = () => undefined;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    const probe = counting();
    let first = true;
    return {
      reads: probe.reads,
      deps: {
        ...probe.deps,
        investments: {
          ...probe.deps.investments,
          list: async (filter) => {
            const events = await probe.deps.investments.list(filter);
            if (first) {
              first = false;
              arrived += 1;
              if (arrived === 2) release();
              await barrier;
            }
            return events;
          },
        },
      },
    };
  };
};

const sellsOf = async (accountId: string) =>
  (await scoped.deps.investments.list({ accountId })).filter((event) => event.type === 'sell');

describe('two concurrent writers on one position (Feature Design 023 §7)', () => {
  it('two sells that together exceed the holding: one lands, the other retries and is refused', async () => {
    await createAccount('acc-race-sells', 'Race Sells', 'investment', 1000);
    (await buy(scoped.deps, trade('Race Sells', '2026-09-01', 10)))._unsafeUnwrap();
    const next = bothReadBeforeEitherWrites();
    const [a, b] = [next(), next()];

    const [first, second] = await Promise.all([
      sell(a.deps, trade('Race Sells', '2026-09-02', 7)),
      sell(b.deps, trade('Race Sells', '2026-09-03', 7)),
    ]);

    expect([first.isOk(), second.isOk()].sort()).toEqual([false, true]);
    const refused = [first, second].find((outcome) => outcome.isErr())!._unsafeUnwrapErr();
    expect(refused).toMatchObject({ code: 'validation', issues: [expect.stringContaining('short by')] });
    expect([a.reads(), b.reads()].sort()).toEqual([1, 2]);
    expect(await sellsOf('acc-race-sells')).toHaveLength(1);
  });

  it('a deletion of the covering buy racing a sell: one lands, the other retries and is refused', async () => {
    await createAccount('acc-race-del', 'Race Del', 'investment', 1000);
    const bought = (await buy(scoped.deps, trade('Race Del', '2026-09-01', 10)))._unsafeUnwrap();
    const next = bothReadBeforeEitherWrites();
    const [selling, deleting] = [next(), next()];

    const removal = { id: bought.event.id };
    const confirmation = await previewConfirmation((input) => deleteInvestmentEvent(scoped.deps, input), removal);
    const [sold, deleted] = await Promise.all([
      sell(selling.deps, trade('Race Del', '2026-09-02', 7)),
      scoped.runEffects(() =>
        deleteInvestmentEvent(deleting.deps, { ...removal, confirmation }).map(investmentAdapters.outcomeToDb),
      ),
    ]);

    expect([sold.isOk(), deleted.isOk()].sort()).toEqual([false, true]);
    expect([selling.reads(), deleting.reads()].sort()).toEqual([1, 2]);
    const refused = (deleted.isErr() ? deleted : sold)._unsafeUnwrapErr();
    expect(refused).toMatchObject({ code: 'validation', issues: [expect.stringContaining('short by 7')] });
    const remaining = await scoped.deps.investments.list({ accountId: 'acc-race-del' });
    expect(remaining).toHaveLength(deleted.isOk() ? 0 : 2);
  });

  it('lowering a buy racing a sell: one lands, the other retries and is refused', async () => {
    await createAccount('acc-race-upd', 'Race Upd', 'investment', 1000);
    const bought = (await buy(scoped.deps, trade('Race Upd', '2026-09-01', 10)))._unsafeUnwrap();
    const next = bothReadBeforeEitherWrites();
    const [selling, editing] = [next(), next()];

    const [sold, edited] = await Promise.all([
      sell(selling.deps, trade('Race Upd', '2026-09-02', 7)),
      scoped.runEffects(() =>
        updateInvestmentEvent(editing.deps, { id: bought.event.id, quantity: 5 }).map(investmentAdapters.outcomeToDb),
      ),
    ]);

    expect([sold.isOk(), edited.isOk()].sort()).toEqual([false, true]);
    expect([selling.reads(), editing.reads()].sort()).toEqual([1, 2]);
    const refused = (edited.isErr() ? edited : sold)._unsafeUnwrapErr();
    expect(refused).toMatchObject({ code: 'validation', issues: [expect.stringContaining('short by 2')] });
    const events = await scoped.deps.investments.list({ accountId: 'acc-race-upd' });
    const stored = events.find((event) => event.id === bought.event.id);
    expect(stored?.quantity).toBe(edited.isOk() ? 5 : 10);
    expect(events.filter((event) => event.type === 'sell')).toHaveLength(edited.isOk() ? 0 : 1);
  });

  it('a split racing a sell that needs the pre-split units: one lands, the other retries and is refused', async () => {
    await createAccount('acc-race-split', 'Race Split', 'investment', 1000);
    (await buy(scoped.deps, trade('Race Split', '2026-09-01', 10)))._unsafeUnwrap();
    const next = bothReadBeforeEitherWrites();
    const [selling, splitting] = [next(), next()];

    const [sold, split] = await Promise.all([
      sell(selling.deps, trade('Race Split', '2026-09-03', 7)),
      scoped.runEffects(() =>
        recordSplit(splitting.deps, {
          account: 'Race Split',
          asset: 'RCE',
          ratioFrom: 2,
          ratioTo: 1,
          date: '2026-09-02',
        }).map(investmentAdapters.outcomeToDb),
      ),
    ]);

    expect([sold.isOk(), split.isOk()].sort()).toEqual([false, true]);
    expect([selling.reads(), splitting.reads()].sort()).toEqual([1, 2]);
    const refused = (split.isErr() ? split : sold)._unsafeUnwrapErr();
    expect(refused).toMatchObject({ code: 'validation', issues: [expect.stringContaining('short by')] });
    const types = (await scoped.deps.investments.list({ accountId: 'acc-race-split' })).map((event) => event.type);
    expect(types.sort()).toEqual(split.isOk() ? ['buy', 'split'] : ['buy', 'sell']);
  });
});

describe('two identical writes at once are one trade (Feature Design 023 §7)', () => {
  it('two identical buys settling on another account: one is created, the other retries and replays', async () => {
    await createAccount('acc-race-twin', 'Race Twin', 'investment', 0);
    await createAccount('acc-race-twin-cash', 'Race Twin Cash', 'checking', 500);
    const next = bothReadBeforeEitherWrites();
    const [a, b] = [next(), next()];
    const input = trade('Race Twin', '2026-09-01', 2, 'Race Twin Cash');

    const [first, second] = await Promise.all([buy(a.deps, input), buy(b.deps, input)]);

    expect([first._unsafeUnwrap().created, second._unsafeUnwrap().created].sort()).toEqual([false, true]);
    expect([a.reads(), b.reads()].sort()).toEqual([1, 2]);
    expect(await scoped.deps.investments.list({ accountId: 'acc-race-twin' })).toHaveLength(1);
    expect(await balanceOf('Race Twin Cash')).toBe(480);
  });
});

/** The flow reads `accountId`'s stored row, then `between` runs to completion, then the flow goes on with it. */
const staleReadOf = (accountId: string, between: () => Promise<unknown>): { deps: Deps; reads: () => number } => {
  let reads = 0;
  let done = false;
  return {
    reads: () => reads,
    deps: {
      ...scoped.deps,
      accounts: {
        ...scoped.deps.accounts,
        findRawById: async (id) => {
          const snapshot = await scoped.deps.accounts.findRawById(id);
          if (id !== accountId) return snapshot;
          reads += 1;
          if (!done) {
            done = true;
            await between();
          }
          return snapshot;
        },
      },
    },
  };
};

const balanceOf = async (name: string) =>
  (await getAccountBalances(scoped.deps, { account: name }))._unsafeUnwrap().balances[0]!.balance;

describe('a trade settling on another account guards that account too (Feature Design 023 §7)', () => {
  it('a buy whose cash account is rewritten meanwhile retries, and the balance counts the leg once', async () => {
    await createAccount('acc-race-y', 'Race Y', 'investment', 0);
    await createAccount('acc-race-x', 'Race X', 'investment', 500);
    const rival = staleReadOf('acc-race-x', async () => {
      (
        await scoped.runEffects(() =>
          openPosition(scoped.deps, {
            account: 'Race X',
            asset: 'RCE',
            quantity: 1,
            avgCost: 1,
            remainingCash: 85,
          }).map(investmentAdapters.outcomeToDb),
        )
      )._unsafeUnwrap();
    });

    (await buy(rival.deps, trade('Race Y', '2026-09-01', 2, 'Race X')))._unsafeUnwrap();

    expect(rival.reads()).toBe(2);
    expect(await balanceOf('Race X')).toBe(65);
  });

  it('an edit moving the cash leg to an account that is rewritten meanwhile retries and lands', async () => {
    await createAccount('acc-race-e', 'Race E', 'investment', 0);
    await createAccount('acc-race-ex', 'Race EX', 'checking', 500);
    const bought = (await buy(scoped.deps, trade('Race E', '2026-09-01', 2)))._unsafeUnwrap();
    const rival = staleReadOf('acc-race-ex', async () => {
      (
        await scoped.runEffects(() =>
          updateAccount(scoped.deps, { name: 'Race EX', initialBalance: 400 }).map(accountAdapters.outcomeToDb),
        )
      )._unsafeUnwrap();
    });

    (
      await scoped.runEffects(() =>
        updateInvestmentEvent(rival.deps, { id: bought.event.id, cashAccount: 'Race EX' }).map(
          investmentAdapters.outcomeToDb,
        ),
      )
    )._unsafeUnwrap();

    expect(rival.reads()).toBe(2);
    expect(await balanceOf('Race EX')).toBe(380);
  });

  it('a buy racing the deletion of its cash account retries and is refused as unknown, never a 500', async () => {
    await createAccount('acc-race-gone', 'Race Gone', 'checking', 100);
    await createAccount('acc-race-z', 'Race Z', 'investment', 0);
    const rival = staleReadOf('acc-race-gone', async () => {
      (
        await confirmedDelete(
          (input) => scoped.runEffects(() => deleteAccount(scoped.deps, input).map(accountAdapters.outcomeToDb)),
          { name: 'Race Gone' },
        )
      )._unsafeUnwrap();
    });

    const result = await buy(rival.deps, trade('Race Z', '2026-09-01', 1, 'Race Gone'));

    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'unknown_account' });
    expect(rival.reads()).toBe(1);
    expect(await scoped.deps.investments.list({ accountId: 'acc-race-z' })).toEqual([]);
  });

  it('a deletion of the cash account that lands after the buy is refused as in use', async () => {
    await createAccount('acc-race-keep', 'Race Keep', 'checking', 100);
    await createAccount('acc-race-w', 'Race W', 'investment', 0);
    (await buy(scoped.deps, trade('Race W', '2026-09-01', 1, 'Race Keep')))._unsafeUnwrap();

    const result = await scoped.runEffects(() =>
      deleteAccount(scoped.deps, { name: 'Race Keep' }).map(accountAdapters.outcomeToDb),
    );

    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'in_use' });
  });

  it('a confirmed deletion that counted no references before a buy is refused: the account changed', async () => {
    await createAccount('acc-race-keep2', 'Race Keep2', 'checking', 100);
    await createAccount('acc-race-v', 'Race V', 'investment', 0);
    let reads = 0;
    let done = false;
    const deleting: Deps = {
      ...scoped.deps,
      accounts: {
        ...scoped.deps.accounts,
        countReferences: async (id) => {
          const counted = await scoped.deps.accounts.countReferences(id);
          reads += 1;
          if (!done) {
            done = true;
            (await buy(scoped.deps, trade('Race V', '2026-09-01', 1, 'Race Keep2')))._unsafeUnwrap();
          }
          return counted;
        },
      },
    };

    const confirmation = await previewConfirmation((input) => deleteAccount(scoped.deps, input), {
      name: 'Race Keep2',
    });
    const result = await scoped.runEffects(() =>
      deleteAccount(deleting, { name: 'Race Keep2', confirmation }).map(accountAdapters.outcomeToDb),
    );

    expect(result._unsafeUnwrapErr()).toMatchObject({ code: ConfirmationErrorCode.enum.record_changed });
    expect(reads).toBe(1);
    expect(await scoped.deps.accounts.findById('acc-race-keep2')).not.toBeNull();
    const again = await deleteAccount(scoped.deps, { name: 'Race Keep2' });
    expect(again._unsafeUnwrapErr()).toMatchObject({ code: 'in_use' });
  });

  it('deleting a trade settled on another account retries when that account is rewritten meanwhile', async () => {
    await createAccount('acc-race-dd', 'Race DD', 'investment', 0);
    await createAccount('acc-race-ddx', 'Race DDX', 'checking', 500);
    const bought = (await buy(scoped.deps, trade('Race DD', '2026-09-01', 2, 'Race DDX')))._unsafeUnwrap();
    const rival = staleReadOf('acc-race-ddx', async () => {
      (
        await scoped.runEffects(() =>
          updateAccount(scoped.deps, { name: 'Race DDX', initialBalance: 600 }).map(accountAdapters.outcomeToDb),
        )
      )._unsafeUnwrap();
    });

    const removal = { id: bought.event.id };
    const confirmation = await previewConfirmation((input) => deleteInvestmentEvent(scoped.deps, input), removal);
    (
      await scoped.runEffects(() =>
        deleteInvestmentEvent(rival.deps, { ...removal, confirmation }).map(investmentAdapters.outcomeToDb),
      )
    )._unsafeUnwrap();

    expect(rival.reads()).toBe(2);
    expect(await balanceOf('Race DDX')).toBe(600);
  });

  it('moving a trade’s cash leg away retries when the old cash account is rewritten meanwhile', async () => {
    await createAccount('acc-race-mv', 'Race MV', 'investment', 0);
    await createAccount('acc-race-mvx', 'Race MVX', 'checking', 500);
    await createAccount('acc-race-mvy', 'Race MVY', 'checking', 500);
    const bought = (await buy(scoped.deps, trade('Race MV', '2026-09-01', 2, 'Race MVX')))._unsafeUnwrap();
    const rival = staleReadOf('acc-race-mvx', async () => {
      (
        await scoped.runEffects(() =>
          updateAccount(scoped.deps, { name: 'Race MVX', initialBalance: 600 }).map(accountAdapters.outcomeToDb),
        )
      )._unsafeUnwrap();
    });

    (
      await scoped.runEffects(() =>
        updateInvestmentEvent(rival.deps, { id: bought.event.id, cashAccount: 'Race MVY' }).map(
          investmentAdapters.outcomeToDb,
        ),
      )
    )._unsafeUnwrap();

    expect(rival.reads()).toBe(2);
    expect(await balanceOf('Race MVX')).toBe(600);
    expect(await balanceOf('Race MVY')).toBe(480);
  });
});

describe('a replay answers from reads the account version still vouches for (Feature Design 023 §7)', () => {
  it('a sell committed between the snapshot and the events reads is answered after a re-run, as stored', async () => {
    await createAccount('acc-race-replay', 'Race Replay', 'investment', 1000);
    (await buy(scoped.deps, trade('Race Replay', '2026-09-01', 10)))._unsafeUnwrap();
    const selling = { ...trade('Race Replay', '2026-09-02', 4), price: 12 };
    const rival = staleReadOf('acc-race-replay', async () => {
      (await sell(scoped.deps, selling))._unsafeUnwrap();
    });

    const replay = (await sell(rival.deps, selling))._unsafeUnwrap();

    expect(rival.reads()).toBe(2);
    expect(replay).toMatchObject({ created: false, realizedPnl: 8, position: { quantity: 6 } });
    expect(await sellsOf('acc-race-replay')).toHaveLength(1);
  });

  it('an opening that commits between the snapshot read and the events read is answered after a re-run', async () => {
    await createAccount('acc-race-open', 'Race Open', 'investment', 500);
    const opening = { account: 'Race Open', asset: 'RCE', quantity: 2, avgCost: 10, remainingCash: 100 };
    const open = (deps: Deps) =>
      scoped.runEffects(() => openPosition(deps, opening).map(investmentAdapters.outcomeToDb));
    const rival = staleReadOf('acc-race-open', async () => {
      (await open(scoped.deps))._unsafeUnwrap();
    });

    const replay = (await open(rival.deps))._unsafeUnwrap();

    expect(rival.reads()).toBe(2);
    const [stored] = await scoped.deps.investments.list({ accountId: 'acc-race-open' });
    expect(replay).toMatchObject({ created: false, id: stored!.id, quantity: 2, avgCost: 10 });
    expect(await scoped.deps.investments.list({ accountId: 'acc-race-open' })).toHaveLength(1);
  });
});
