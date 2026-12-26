import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as assetPriceAdapters from '../../../src/adapters/asset-prices.js';
import * as assetAdapters from '../../../src/adapters/assets.js';
import * as investmentAdapters from '../../../src/adapters/investment-events.js';
import * as transactionAdapters from '../../../src/adapters/transactions.js';
import type { Deps, Scoped } from '../../../src/controllers/deps.js';
import {
  deletePrice,
  deleteWithPrices,
  setAssetPrice,
  updateRegistered,
} from '../../../src/controllers/investment/assets.js';
import { recordDividend } from '../../../src/controllers/investment/dividends.js';
import { buyAsset } from '../../../src/controllers/investment/trades.js';
import { accounts, assetPrices, assets, investmentEvents } from '../../../src/diplomat/db/schema.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import { TransactionSource } from '../../../src/models/transaction.js';
import { previewConfirmation } from '../../unit/fixtures/confirmations.js';
import { buildApp, type AppContext } from '../app-builder.js';

// Another writer commits between a flow's read and its write: the engine conflicts and re-runs on the new world.

const AS_OF = '2026-11-10T21:00:00.000Z';
let dir: string;
let ctx: AppContext;
let scoped: Scoped;
let sequence = 0;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'patty-asset-races-'));
  ctx = await buildApp({ dbPath: join(dir, 'test.db') });
  scoped = ctx.scopedAs({ userId: OWNER_USER_ID });
  await ctx.db.insert(accounts).values({
    id: 'acc-race',
    userId: OWNER_USER_ID,
    name: 'Race broker',
    type: 'investment',
    currency: 'USD',
    initialBalance: 100,
  });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const row = (id: string, symbol: string) => ({
  id,
  symbol,
  exchange: 'ZZX',
  name: symbol,
  assetClass: 'stock' as const,
  currency: 'USD' as const,
  pricing: 'market' as const,
});

const seeded = async () => {
  const symbol = `R${(sequence += 1)}`;
  const id = `asset-${symbol}`;
  await ctx.db.insert(assets).values(row(id, symbol));
  await ctx.db.insert(assetPrices).values({ id: `price-${symbol}`, assetId: id, price: 10, asOf: AS_OF });
  return { id, symbol };
};

const racingOnce = <A extends unknown[], T>(read: (...args: A) => Promise<T>, write: () => Promise<unknown>) => {
  let raced = false;
  return async (...args: A): Promise<T> => {
    const answer = await read(...args);
    if (!raced) {
      raced = true;
      await write();
    }
    return answer;
  };
};

const deleteNow = async (symbol: string): Promise<void> => {
  const flow = (confirmation?: string) => deleteWithPrices(scoped.deps, { asset: symbol, confirmation });
  const confirmation = await previewConfirmation(flow, undefined);
  const result = await scoped.runEffects(() =>
    flow(confirmation).map(assetPriceAdapters.outcomeToDb).map(assetAdapters.outcomeToDb),
  );
  expect(result.isOk()).toBe(true);
};

const confirmedDelete = async (symbol: string, racedDeps: Deps) => {
  const confirmation = await previewConfirmation((asset: string) => deleteWithPrices(scoped.deps, { asset }), symbol);
  return scoped.runEffects(() =>
    deleteWithPrices(racedDeps, { asset: symbol, confirmation })
      .map(assetPriceAdapters.outcomeToDb)
      .map(assetAdapters.outcomeToDb),
  );
};

const pricesOf = (assetId: string) => ctx.db.select().from(assetPrices).where(eq(assetPrices.assetId, assetId));

describe('a confirmed asset delete that loses to another write', () => {
  it('an event added after the read keeps the asset and its prices: in_use', async () => {
    const { id, symbol } = await seeded();
    const addEvent = () =>
      ctx.db.insert(investmentEvents).values({
        id: `ev-${symbol}`,
        userId: OWNER_USER_ID,
        accountId: 'acc-race',
        assetId: id,
        type: 'opening',
        date: '2026-11-01',
        quantity: 1,
        unitCost: 1,
        idempotencyKey: `key-${symbol}`,
      });
    const deps = {
      ...scoped.deps,
      investments: {
        ...scoped.deps.investments,
        countByAsset: racingOnce(scoped.deps.investments.countByAsset, addEvent),
      },
    };
    const result = await confirmedDelete(symbol, deps);
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'in_use' });
    expect(await pricesOf(id)).toHaveLength(1);
  });

  it('a price added after the read keeps the asset and both prices: record_changed', async () => {
    const { id, symbol } = await seeded();
    const addPrice = () =>
      ctx.db
        .insert(assetPrices)
        .values({ id: `late-${symbol}`, assetId: id, price: 11, asOf: '2026-11-11T00:00:00.000Z' });
    const deps = {
      ...scoped.deps,
      assetPrices: { ...scoped.deps.assetPrices, ofAsset: racingOnce(scoped.deps.assetPrices.ofAsset, addPrice) },
    };
    const result = await confirmedDelete(symbol, deps);
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'record_changed' });
    expect(await pricesOf(id)).toHaveLength(2);
  });
});

describe('a confirmed price delete that loses to a revision', () => {
  it('keeps the revised price: record_changed', async () => {
    const { id, symbol } = await seeded();
    const input = { asset: symbol, asOf: AS_OF };
    const confirmation = await previewConfirmation((target: typeof input) => deletePrice(scoped.deps, target), input);
    const revise = () => ctx.db.update(assetPrices).set({ price: 12, version: 1 }).where(eq(assetPrices.assetId, id));
    const deps = {
      ...scoped.deps,
      assetPrices: { ...scoped.deps.assetPrices, findAt: racingOnce(scoped.deps.assetPrices.findAt, revise) },
    };
    const result = await scoped.runEffects(() =>
      deletePrice(deps, { ...input, confirmation }).map(assetPriceAdapters.outcomeToDb),
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'record_changed' });
    expect(await pricesOf(id)).toMatchObject([{ price: 12 }]);
  });
});

describe('a confirmed price delete that loses to another price’s delete', () => {
  const EARLIER = '2026-11-09T21:00:00.000Z';

  it.each([
    ['the current price, its fallback removed', AS_OF, EARLIER],
    ['an older price, the current one removed', EARLIER, AS_OF],
  ])('keeps %s: record_changed', async (_name, targetAsOf, otherAsOf) => {
    const { id, symbol } = await seeded();
    await ctx.db.insert(assetPrices).values({ id: `earlier-${symbol}`, assetId: id, price: 9, asOf: EARLIER });
    const input = { asset: symbol, asOf: targetAsOf };
    const confirmation = await previewConfirmation((target: typeof input) => deletePrice(scoped.deps, target), input);
    const removeOther = () =>
      ctx.db.delete(assetPrices).where(and(eq(assetPrices.assetId, id), eq(assetPrices.asOf, otherAsOf)));
    const deps = {
      ...scoped.deps,
      assetPrices: { ...scoped.deps.assetPrices, ofAsset: racingOnce(scoped.deps.assetPrices.ofAsset, removeOther) },
    };
    const result = await scoped.runEffects(() =>
      deletePrice(deps, { ...input, confirmation }).map(assetPriceAdapters.outcomeToDb),
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'record_changed' });
    expect(await pricesOf(id)).toMatchObject([{ asOf: targetAsOf }]);
  });
});

describe('an edit whose symbol is taken after the read', () => {
  it('answers duplicate_name, not a conflict or a 500', async () => {
    const { id, symbol } = await seeded();
    const take = () => ctx.db.insert(assets).values(row(`taker-${symbol}`, 'TAKEN'));
    const deps = {
      ...scoped.deps,
      assets: { ...scoped.deps.assets, findByKey: racingOnce(scoped.deps.assets.findByKey, take) },
    };
    const result = await scoped.runEffects(() =>
      updateRegistered(deps, { asset: symbol, symbol: 'TAKEN' }).map(assetAdapters.outcomeToDb),
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'duplicate_name', entity: 'asset' });
    expect((await ctx.db.select().from(assets).where(eq(assets.id, id)))[0]!.symbol).toBe(symbol);
  });
});

describe('a write that names an asset deleted after it was read answers unknown_asset', () => {
  it('a new price', async () => {
    const { symbol } = await seeded();
    const deps = {
      ...scoped.deps,
      assetPrices: {
        ...scoped.deps.assetPrices,
        findAt: racingOnce(scoped.deps.assetPrices.findAt, () => deleteNow(symbol)),
      },
    };
    const result = await scoped.runEffects(() =>
      setAssetPrice(deps, { asset: symbol, price: 1, asOf: '2026-11-12T00:00:00.000Z' }).map(
        assetPriceAdapters.outcomeToDb,
      ),
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'unknown_asset' });
  });

  it('a buy', async () => {
    const { symbol } = await seeded();
    const deps = {
      ...scoped.deps,
      investments: {
        ...scoped.deps.investments,
        findByIdempotencyKey: racingOnce(scoped.deps.investments.findByIdempotencyKey, () => deleteNow(symbol)),
      },
    };
    const input = { account: 'Race broker', asset: symbol, quantity: 1, price: 1, date: '2026-11-01' };
    const result = await scoped.runEffects(() => buyAsset(deps, input).map(investmentAdapters.outcomeToDb));
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'unknown_asset' });
  });

  it('a dividend', async () => {
    const { symbol } = await seeded();
    const deps = {
      ...scoped.deps,
      currencies: { ...scoped.deps.currencies, list: racingOnce(scoped.deps.currencies.list, () => deleteNow(symbol)) },
    };
    const input = { cashAccount: 'Race broker', asset: symbol, amount: 1, date: '2026-11-01' };
    const result = await scoped.runEffects(() =>
      recordDividend(deps, input, TransactionSource.enum.mcp).map(transactionAdapters.outcomeToDb),
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'unknown_asset' });
  });
});
