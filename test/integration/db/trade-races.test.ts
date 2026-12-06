import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as accountAdapters from '../../../src/adapters/accounts.js';
import * as investmentAdapters from '../../../src/adapters/investment-events.js';
import type { Scoped } from '../../../src/controllers/deps.js';
import { buyAsset, sellAsset } from '../../../src/controllers/investment/trades.js';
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
  await ctx.db.insert(accounts).values({
    id: 'acc-trade-race',
    name: 'Trade Race',
    type: 'investment',
    currency: 'USD',
    initialBalance: 1000,
    userId: OWNER_USER_ID,
  });
});

afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const trade = (date: string, quantity: number): TradeInput => ({
  account: 'Trade Race',
  asset: 'RCE',
  quantity,
  price: 10,
  date,
});

const sell = (input: TradeInput) =>
  scoped.runEffects(() =>
    sellAsset(scoped.deps, input).map(accountAdapters.outcomeToDb).map(investmentAdapters.outcomeToDb),
  );

describe('two concurrent sells on one account (Feature Design 023 §7)', () => {
  it('lets one land and refuses the other: the position never goes negative', async () => {
    (
      await scoped.runEffects(() =>
        buyAsset(scoped.deps, trade('2026-09-01', 10))
          .map(accountAdapters.outcomeToDb)
          .map(investmentAdapters.outcomeToDb),
      )
    )._unsafeUnwrap();

    const [first, second] = await Promise.all([sell(trade('2026-09-02', 7)), sell(trade('2026-09-03', 7))]);

    expect([first.isOk(), second.isOk()].sort()).toEqual([false, true]);
    const refused = [first, second].find((outcome) => outcome.isErr())!._unsafeUnwrapErr();
    expect(refused).toMatchObject({ code: 'validation', issues: [expect.stringContaining('short by')] });
    const stored = await scoped.deps.investments.list({ accountId: 'acc-trade-race' });
    expect(stored.filter((event) => event.type === 'sell')).toHaveLength(1);
  });
});
