import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GateKind } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import {
  accounts,
  assetPrices,
  assets,
  investmentEvents,
  transactions,
  users,
} from '../../../src/diplomat/db/schema.js';
import { OWNER_PRINCIPAL } from '../../../src/models/auth/principal.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';

// Prices and assets are shared by the instance, so this file has its own database.

const NOW = new Date('2026-11-21T12:00:00.000Z');
const TODAY = '2026-11-21';
const TOMORROW = '2026-11-22';
const OTHER_USER_ID = 'user-other';

type Args = Record<string, unknown>;
type Answer = { isError: boolean; payload: any };
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

let ctx: AppContext;
let dir: string;
let client: Client;
let closeClient: () => Promise<void>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'patty-asset-editing-'));
  ctx = await buildApp({ dbPath: join(dir, 'test.db') });
  ctx.setClock(() => NOW);
  const gate = async () => ({ kind: GateKind.enum.granted, principal: OWNER_PRINCIPAL });
  ({ client, close: closeClient } = await connectInProcess(buildMcpServer(ctx.runtime, ctx.version, { gate })));
  await ctx.db
    .insert(users)
    .values({ id: OTHER_USER_ID, username: 'other', passwordHash: 'x', role: 'member', createdAt: '2026-01-01' });
  await ctx.db.insert(accounts).values({
    id: 'acc-other',
    userId: OTHER_USER_ID,
    name: 'Other private broker',
    type: 'investment',
    currency: 'USD',
    initialBalance: 0,
  });
});

afterAll(async () => {
  await closeClient();
  await ctx.app.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = async (name: string, args: Args = {}): Promise<Answer> => {
  const result = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: Array<{ text: string }>;
  };
  return { isError: result.isError === true, payload: JSON.parse(result.content[0]!.text) };
};
const ok = async (name: string, args: Args = {}): Promise<any> => {
  const answer = await call(name, args);
  if (answer.isError) throw new Error(`${name} failed: ${JSON.stringify(answer.payload)}`);
  return answer.payload;
};
const rest = async (method: Method, url: string, payload?: Args) => {
  const res = await ctx.app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  return { status: res.statusCode, body: res.json() };
};

let sequence = 0;
const nextSymbol = (): string => `SYM${(sequence += 1)}`;

const registration = (symbol: string): Args => ({
  symbol,
  exchange: 'ZZX',
  name: `${symbol} Corp`,
  assetClass: 'stock',
  currency: 'USD',
  pricing: 'market',
});
const asset = async (prices: Array<[number, string]> = []) => {
  const symbol = nextSymbol();
  const { asset: registered } = await ok('register_asset', registration(symbol));
  if (prices.length > 0) {
    await ok('set_asset_prices', { prices: prices.map(([price, asOf]) => ({ asset: symbol, price, asOf })) });
  }
  return { id: registered.id as string, symbol, ref: `ZZX:${symbol}` };
};
const broker = async (initialBalance = 1000): Promise<string> => {
  const name = `Broker ${nextSymbol()}`;
  await ok('create_account', { name, type: 'investment', currency: 'USD', initialBalance });
  return name;
};
const pricesOf = async (assetId: string) =>
  ctx.db.select().from(assetPrices).where(eq(assetPrices.assetId, assetId)).orderBy(assetPrices.asOf);
const assetRow = async (assetId: string) => (await ctx.db.select().from(assets).where(eq(assets.id, assetId)))[0];
const positionOf = async (account: string) => (await ok('get_portfolio', { account })).positions[0];

const D1 = '2026-11-10T21:00:00.000Z';
const D2 = '2026-11-19T21:00:00.000Z';

describe('update_asset and PATCH /api/assets/:asset', () => {
  it.each(['tool', 'route'] as const)('a new symbol keeps the position, prices and value (%s)', async (surface) => {
    const held = await asset([
      [10, D1],
      [12, D2],
    ]);
    const account = await broker();
    await ok('open_position', { account, asset: held.symbol, quantity: 5, avgCost: 8 });
    const before = await positionOf(account);
    const symbol = nextSymbol();

    if (surface === 'tool') {
      expect(await ok('update_asset', { asset: held.ref, symbol: symbol.toLowerCase(), name: ' New ' })).toMatchObject({
        id: held.id,
        symbol,
        name: 'New',
      });
    } else {
      const res = await rest('PATCH', `/api/assets/${encodeURIComponent(held.ref)}`, { symbol, name: ' New ' });
      expect(res).toMatchObject({ status: 200, body: { id: held.id, symbol, name: 'New' } });
    }

    expect(await positionOf(account)).toEqual({ ...before, asset: `ZZX:${symbol}`, name: 'New' });
    expect((await pricesOf(held.id)).map((row) => row.price)).toEqual([10, 12]);
  });

  it.each(['tool', 'route'] as const)('changes the asset class (%s)', async (surface) => {
    const held = await asset();
    const patch = { assetClass: 'etf' };
    if (surface === 'tool') {
      expect(await ok('update_asset', { asset: held.ref, ...patch })).toMatchObject(patch);
    } else {
      expect(await rest('PATCH', `/api/assets/${held.ref}`, patch)).toMatchObject({ status: 200, body: patch });
    }
    expect(await assetRow(held.id)).toMatchObject({ assetClass: 'etf', version: 1 });
  });

  it('refuses a symbol and exchange that belong to another asset, on both surfaces', async () => {
    const [first, second] = [await asset(), await asset()];
    const patch = { symbol: second.symbol };
    const tool = await call('update_asset', { asset: first.ref, ...patch });
    expect(tool.payload.error).toMatchObject({ code: 'duplicate_name', entity: 'asset', name: second.ref });
    const route = await rest('PATCH', `/api/assets/${first.ref}`, patch);
    expect(route).toMatchObject({ status: 409, body: { error: tool.payload.error } });
    expect((await assetRow(first.id))!.symbol).toBe(first.symbol);
  });

  it.each(['USD', 'BRL', 'nonsense', null, 7])('refuses currency %j with its reason', async (currency) => {
    const held = await asset();
    const tool = await call('update_asset', { asset: held.ref, currency, name: 'Changed' });
    expect(tool.payload.error.code).toBe('validation');
    expect(tool.payload.error.issues[0]).toContain('currency cannot be changed');
    const route = await rest('PATCH', `/api/assets/${held.ref}`, { currency, name: 'Changed' });
    expect(route).toMatchObject({ status: 422, body: { error: tool.payload.error } });
    expect(await assetRow(held.id)).toMatchObject({ currency: 'USD', name: `${held.symbol} Corp`, version: 0 });
  });

  it('writes nothing for an edit that changes nothing', async () => {
    const held = await asset();
    const same = { symbol: held.symbol.toLowerCase(), exchange: 'zzx', pricing: 'market' };
    expect(await ok('update_asset', { asset: held.ref, ...same })).toMatchObject({ id: held.id });
    expect((await rest('PATCH', `/api/assets/${held.ref}`, {})).status).toBe(200);
    expect((await assetRow(held.id))!.version).toBe(0);
  });

  it('answers unknown_asset, and refuses an unknown field and an asset in the body', async () => {
    expect((await call('update_asset', { asset: 'NOPE' })).payload.error.code).toBe('unknown_asset');
    expect((await rest('PATCH', '/api/assets/NOPE', {})).status).toBe(404);
    const held = await asset();
    expect((await rest('PATCH', `/api/assets/${held.ref}`, { colour: 'red' })).status).toBe(422);
    expect((await rest('PATCH', `/api/assets/${held.ref}`, { asset: 'other' })).status).toBe(422);
  });
});

describe('a body that is not an object', () => {
  const sending = async (url: string, payload: string) => {
    const res = await ctx.app.inject({
      method: 'PATCH',
      url,
      payload,
      headers: { 'content-type': 'application/json' },
    });
    return { status: res.statusCode, body: res.json() };
  };

  it.each(['[]', '5', '"name"'])('is refused with 422 when %s patches an asset or an account', async (payload) => {
    const held = await asset();
    const account = await broker();
    for (const url of [`/api/assets/${held.ref}`, `/api/accounts/${encodeURIComponent(account)}`]) {
      const res = await sending(url, payload);
      expect(res).toMatchObject({ status: 422, body: { error: { code: 'validation' } } });
      expect(res.body.error.issues[0]).toContain('expected object');
    }
    expect(await assetRow(held.id)).toMatchObject({ version: 0 });
  });

  it('keeps reading no body, or null, as an empty one', async () => {
    const held = await asset();
    expect((await rest('PATCH', `/api/assets/${held.ref}`)).status).toBe(200);
    expect((await sending(`/api/assets/${held.ref}`, 'null')).status).toBe(200);
  });
});

const deleting = (surface: 'tool' | 'route', tool: string, args: Args, url: string) => {
  const run = async (confirmation?: string) => {
    const extra = confirmation === undefined ? {} : { confirmation };
    if (surface === 'tool') {
      const answer = await call(tool, { ...args, ...extra });
      return { failed: answer.isError, body: answer.payload };
    }
    const res = await rest('DELETE', url, extra);
    return { failed: res.status !== 200 && res.status !== 428, body: res.body };
  };
  return run;
};
const assetDelete = (surface: 'tool' | 'route', ref: string) =>
  deleting(surface, 'delete_asset', { asset: ref }, `/api/assets/${encodeURIComponent(ref)}`);
const priceDelete = (surface: 'tool' | 'route', ref: string, asOf: string) =>
  deleting(
    surface,
    'delete_asset_price',
    { asset: ref, asOf },
    `/api/assets/${encodeURIComponent(ref)}/prices/${encodeURIComponent(asOf)}`,
  );

describe.each(['tool', 'route'] as const)('deleting an asset (%s)', (surface) => {
  it('previews the prices that go with it, then removes the asset and its prices', async () => {
    const doomed = await asset([
      [10, D1],
      [12, D2],
    ]);
    const run = assetDelete(surface, doomed.ref);
    const preview = await run();
    expect(preview.body.wouldDelete).toMatchObject({
      asset: { id: doomed.id, symbol: doomed.symbol },
      prices: 2,
      firstPriceAsOf: D1,
      lastPriceAsOf: D2,
    });
    expect(await pricesOf(doomed.id)).toHaveLength(2);

    expect((await run(preview.body.confirmation)).body).toEqual({ deleted: true });
    expect(await assetRow(doomed.id)).toBeUndefined();
    expect(await pricesOf(doomed.id)).toEqual([]);
    expect((await run()).body.error.code).toBe('unknown_asset');
  });

  it('previews an asset with no price', async () => {
    const bare = await asset();
    expect((await assetDelete(surface, bare.ref)()).body.wouldDelete).toMatchObject({
      prices: 0,
      firstPriceAsOf: null,
      lastPriceAsOf: null,
    });
  });

  it.each([
    ['an opening', 'open_position', { quantity: 1, avgCost: 1 }, { investmentEvents: 1, dividends: 0 }],
    ['a buy', 'buy_asset', { quantity: 1, price: 1, date: TODAY }, { investmentEvents: 1, dividends: 0 }],
    ['a dividend', 'record_dividend', { amount: 3, date: TODAY }, { investmentEvents: 0, dividends: 1 }],
  ])('is refused with the counts while %s is on it', async (_name, tool, args, references) => {
    const held = await asset([[10, D1]]);
    const account = await broker();
    const where = tool === 'record_dividend' ? { cashAccount: account } : { account };
    await ok(tool, { ...where, asset: held.symbol, ...args });

    const refused = await assetDelete(surface, held.ref)();
    expect(refused.failed).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'in_use', entity: 'asset', name: held.ref, references });
    expect(await pricesOf(held.id)).toHaveLength(1);
  });

  it('refuses the confirmation once a price was added after the preview', async () => {
    const held = await asset([[10, D1]]);
    const run = assetDelete(surface, held.ref);
    const { body } = await run();
    await ok('set_asset_prices', { prices: [{ asset: held.symbol, price: 11, asOf: D2 }] });
    expect((await run(body.confirmation)).body.error.code).toBe('record_changed');
    expect(await pricesOf(held.id)).toHaveLength(2);
  });

  it('refuses the confirmation once one price was swapped for another between the same first and last', async () => {
    const D3 = '2026-11-20T21:00:00.000Z';
    const between = '2026-11-19T22:00:00.000Z';
    const held = await asset([
      [10, D1],
      [11, D2],
      [13, D3],
    ]);
    const run = assetDelete(surface, held.ref);
    const { body } = await run();
    const price = priceDelete(surface, held.ref, D2);
    await price((await price()).body.confirmation);
    await ok('set_asset_prices', { prices: [{ asset: held.symbol, price: 12, asOf: between }] });

    expect((await run(body.confirmation)).body.error?.code).toBe('record_changed');
    expect(await assetRow(held.id)).toBeDefined();
    expect((await pricesOf(held.id)).map((row) => row.asOf)).toEqual([D1, between, D3]);
  });

  it('keeps the confirmation when a price is only revised at the same asOf', async () => {
    const held = await asset([[10, D1]]);
    const run = assetDelete(surface, held.ref);
    const { body } = await run();
    await ok('set_asset_prices', { prices: [{ asset: held.symbol, price: 11, asOf: D1 }] });

    expect((await run(body.confirmation)).body).toEqual({ deleted: true });
    expect(await pricesOf(held.id)).toEqual([]);
  });

  it.each(['investment events', 'a dividend'] as const)(
    'keeps an asset only another user holds (%s), with every price, showing nothing of theirs',
    async (holding) => {
      const shared = await asset([
        [10, D1],
        [12, D2],
      ]);
      if (holding === 'a dividend') {
        await ctx.db.insert(transactions).values({
          id: `tx-other-${shared.id}`,
          userId: OTHER_USER_ID,
          idempotencyKey: `key-${shared.id}`,
          description: 'their private dividend',
          amount: 5,
          type: 'income',
          status: 'effective',
          date: TODAY,
          currency: 'USD',
          toAccountId: 'acc-other',
          assetId: shared.id,
          source: 'mcp',
          classificationMethod: 'none',
          confidence: 0,
        });
      } else {
        await ctx.db.insert(investmentEvents).values({
          id: `ev-other-${shared.id}`,
          userId: OTHER_USER_ID,
          accountId: 'acc-other',
          assetId: shared.id,
          type: 'opening',
          date: TODAY,
          quantity: 77,
          unitCost: 3,
          idempotencyKey: `key-${shared.id}`,
        });
      }
      const run = assetDelete(surface, shared.ref);
      const preview = await run();
      expect(preview.body.wouldDelete).toMatchObject({ prices: 2 });

      const refused = await run(preview.body.confirmation);
      expect(refused.body).toEqual({ error: { code: 'conflict' } });
      expect(await assetRow(shared.id)).toBeDefined();
      expect((await pricesOf(shared.id)).map((row) => row.price)).toEqual([10, 12]);
    },
  );
});

describe.each(['tool', 'route'] as const)('deleting a price (%s)', (surface) => {
  it('deleting a wrong future price makes the previous one current, and the value follows', async () => {
    const wrongAt = '2027-01-01T00:00:00.000Z';
    const held = await asset([
      [10, D1],
      [999, wrongAt],
    ]);
    const account = await broker();
    await ok('open_position', { account, asset: held.symbol, quantity: 2, avgCost: 8 });
    expect((await positionOf(account)).marketValue).toBe(1998);

    const run = priceDelete(surface, held.ref, wrongAt);
    const preview = await run();
    expect(preview.body.wouldDelete).toMatchObject({
      price: { asset: held.ref, price: 999, asOf: wrongAt },
      isCurrent: true,
      becomesCurrent: { price: 10, asOf: D1 },
    });
    expect((await run(preview.body.confirmation)).body).toEqual({ deleted: true });
    expect(await positionOf(account)).toMatchObject({ price: 10, marketValue: 20 });
  });

  it('an older price is not current, so nothing takes its place', async () => {
    const held = await asset([
      [10, D1],
      [12, D2],
    ]);
    const { wouldDelete } = (await priceDelete(surface, held.ref, D1)()).body;
    expect(wouldDelete.isCurrent).toBe(false);
    expect(wouldDelete).not.toHaveProperty('becomesCurrent');
  });

  it('deleting the only price leaves noPrice and a null value', async () => {
    const held = await asset([[10, D1]]);
    const account = await broker();
    await ok('open_position', { account, asset: held.symbol, quantity: 2, avgCost: 8 });
    const run = priceDelete(surface, held.ref, D1);
    const preview = await run();
    expect(preview.body.wouldDelete).toMatchObject({ isCurrent: true, becomesCurrent: null });
    await run(preview.body.confirmation);

    expect(await positionOf(account)).toMatchObject({ noPrice: true, marketValue: null });
    const listed = (await ok('list_assets')).find((row: { id: string }) => row.id === held.id);
    expect(listed).toMatchObject({ noPrice: true, price: null });
  });

  it('finds the price by an asOf written with another offset', async () => {
    const held = await asset([[10, D1]]);
    const run = priceDelete(surface, held.ref, '2026-11-10T18:00:00-03:00');
    const preview = await run();
    expect(preview.body.wouldDelete.price.asOf).toBe(D1);
    expect((await run(preview.body.confirmation)).body).toEqual({ deleted: true });
    expect(await pricesOf(held.id)).toEqual([]);
  });

  it('refuses the confirmation once the price was revised', async () => {
    const held = await asset([[10, D1]]);
    const run = priceDelete(surface, held.ref, D1);
    const { body } = await run();
    await ok('set_asset_prices', { prices: [{ asset: held.symbol, price: 11, asOf: D1 }] });
    expect((await run(body.confirmation)).body.error.code).toBe('record_changed');
    expect(await pricesOf(held.id)).toHaveLength(1);
  });

  it('refuses the confirmation once a newer price took the place of the current one', async () => {
    const held = await asset([[10, D1]]);
    const run = priceDelete(surface, held.ref, D1);
    const { body } = await run();
    await ok('set_asset_prices', { prices: [{ asset: held.symbol, price: 11, asOf: D2 }] });
    expect((await run(body.confirmation)).body.error.code).toBe('record_changed');
    expect((await pricesOf(held.id)).map((row) => row.price)).toEqual([10, 11]);
  });

  it('answers deleted: false for a price that is not there, and refuses a bad asOf or asset', async () => {
    const held = await asset([[10, D1]]);
    expect((await priceDelete(surface, held.ref, D2)()).body).toEqual({ deleted: false });
    expect(await pricesOf(held.id)).toHaveLength(1);
    expect((await priceDelete(surface, 'NOPE', D1)()).body.error.code).toBe('unknown_asset');
    if (surface === 'route') {
      expect((await rest('DELETE', `/api/assets/${held.ref}/prices/yesterday`, {})).status).toBe(422);
    } else {
      const bad = client.callTool({ name: 'delete_asset_price', arguments: { asset: held.ref, asOf: 'yesterday' } });
      expect(((await bad) as { isError?: boolean }).isError).toBe(true);
    }
  });
});

describe('openings are dated today or earlier', () => {
  const eventsOn = async (account: string) => ok('list_investment_events', { account });
  const balanceOf = async (account: string) => (await ok('get_account_balances', { account })).balances[0];

  it.each(['tool', 'route'] as const)('refuses tomorrow and writes nothing (%s)', async (surface) => {
    const held = await asset();
    const account = await broker(700);
    const args = { account, asset: held.symbol, quantity: 1, avgCost: 5, date: TOMORROW };
    const error =
      surface === 'tool'
        ? (await call('open_position', args)).payload.error
        : (await rest('POST', '/api/investment-events/open', args)).body.error;
    expect(error.code).toBe('validation');
    expect(error.issues[0]).toContain(TOMORROW);
    expect(await eventsOn(account)).toEqual([]);
    expect(await balanceOf(account)).toMatchObject({ balance: 700 });
  });

  it('accepts today, and refuses an edit that moves the opening to tomorrow', async () => {
    const held = await asset();
    const account = await broker();
    const opened = await ok('open_position', {
      account,
      asset: held.symbol,
      quantity: 1,
      avgCost: 5,
      date: TODAY,
    });
    const tool = await call('update_investment_event', { id: opened.id, date: TOMORROW });
    expect(tool.payload.error).toMatchObject({ code: 'validation' });
    expect(tool.payload.error.issues[0]).toContain(TOMORROW);
    const route = await rest('PATCH', `/api/investment-events/${opened.id}`, { date: TOMORROW });
    expect(route).toMatchObject({ status: 422, body: { error: tool.payload.error } });
    expect((await eventsOn(account))[0]).toMatchObject({ date: TODAY });
  });

  it('keeps an opening already saved with a future date: only moving it to today is accepted', async () => {
    const held = await asset([[10, D1]]);
    const account = await broker();
    const [stored] = await ctx.db.select().from(accounts).where(eq(accounts.name, account));
    const id = `ev-ahead-${held.id}`;
    await ctx.db.insert(investmentEvents).values({
      id,
      userId: OWNER_PRINCIPAL.userId,
      accountId: stored!.id,
      assetId: held.id,
      type: 'opening',
      date: TOMORROW,
      quantity: 2,
      unitCost: 8,
      idempotencyKey: `key-${id}`,
    });

    const args = { account, asset: held.symbol, quantity: 2, avgCost: 8, date: TOMORROW };
    const repeat = await call('open_position', args);
    expect(repeat.payload.error.code).toBe('validation');
    expect(repeat.payload.error.issues[0]).toContain(TOMORROW);
    const noteOnly = await call('update_investment_event', { id, note: 'later' });
    expect(noteOnly.payload.error.code).toBe('validation');
    expect(noteOnly.payload.error.issues[0]).toContain(TOMORROW);
    const unchanged = await call('update_investment_event', { id, date: TOMORROW });
    expect(unchanged.payload.error?.code).toBe('validation');
    expect(unchanged.payload.error.issues[0]).toContain(TOMORROW);

    expect((await ok('get_portfolio', { account })).positions).toEqual([]);
    const restore = ctx.setClock(() => new Date('2026-11-22T12:00:00.000Z'));
    try {
      expect(await positionOf(account)).toMatchObject({ quantity: 2 });
    } finally {
      restore();
    }

    await ok('update_investment_event', { id, date: TODAY });
    expect((await eventsOn(account))[0]).toMatchObject({ date: TODAY });
    expect(await positionOf(account)).toMatchObject({ quantity: 2 });
  });

  it('accepts a buy dated tomorrow, which counts only from then', async () => {
    const held = await asset();
    const account = await broker();
    await ok('buy_asset', { account, asset: held.symbol, quantity: 1, price: 5, date: TOMORROW });
    expect((await ok('get_portfolio', { account })).positions).toEqual([]);
    const restore = ctx.setClock(() => new Date('2026-11-22T12:00:00.000Z'));
    try {
      expect(await positionOf(account)).toMatchObject({ quantity: 1 });
    } finally {
      restore();
    }
  });
});

describe('a dividend repeated after its asset is renamed', () => {
  it('replays with the original description, and is recorded again without it', async () => {
    await ok('register_asset', registration('DIVOLD'));
    const account = await broker();
    const dividend = { cashAccount: account, amount: 3, date: TODAY };
    expect(await ok('record_dividend', { ...dividend, asset: 'DIVOLD' })).toMatchObject({ created: true });
    await ok('update_asset', { asset: 'DIVOLD', symbol: 'DIVNEW' });

    const original = { ...dividend, asset: 'DIVNEW', description: 'Dividend ZZX:DIVOLD' };
    expect(await ok('record_dividend', original)).toMatchObject({ created: false });
    expect(await ok('record_dividend', { ...dividend, asset: 'DIVNEW' })).toMatchObject({ created: true });
  });
});

describe('the REST routes of register_asset, set_asset_prices and open_position', () => {
  it('POST /api/assets answers like register_asset: 201, then 200 with the same warnings', async () => {
    const symbol = nextSymbol();
    const created = await rest('POST', '/api/assets', registration(symbol.toLowerCase()));
    expect(created).toMatchObject({ status: 201, body: { created: true, asset: { symbol } } });
    const differing = { ...registration(symbol), pricing: 'manual' };
    const again = await rest('POST', '/api/assets', differing);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(await ok('register_asset', differing));
    expect(again.body.warnings).toHaveLength(1);
    expect((await rest('POST', '/api/assets', { symbol })).status).toBe(422);
    expect((await rest('POST', '/api/assets', { ...registration(symbol), id: 'x' })).status).toBe(422);
  });

  it('POST /api/asset-prices/bulk answers per item like set_asset_prices', async () => {
    const held = await asset();
    const body = {
      prices: [
        { asset: held.symbol, price: 3, asOf: D1 },
        { asset: 'NOPE', price: 3, asOf: D1 },
      ],
    };
    const route = await rest('POST', '/api/asset-prices/bulk', body);
    expect(route.status).toBe(200);
    expect(route.body).toEqual(await ok('set_asset_prices', body));
    expect(route.body.items.map((item: { status: string }) => item.status)).toEqual(['ok', 'error']);
    expect((await pricesOf(held.id)).map((row) => row.price)).toEqual([3]);
    expect((await rest('POST', '/api/asset-prices/bulk', { prices: [] })).status).toBe(422);
  });

  it('POST /api/investment-events/open answers like open_position: 201, then 200 for the replay', async () => {
    const held = await asset();
    const account = await broker(500);
    const args = { account, asset: held.symbol, quantity: 2, avgCost: 5, remainingCash: 40 };
    const opened = await rest('POST', '/api/investment-events/open', args);
    expect(opened).toMatchObject({ status: 201, body: { created: true, quantity: 2 } });
    const replay = await rest('POST', '/api/investment-events/open', args);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(await ok('open_position', args));
    expect((await ok('get_account_balances', { account })).balances[0]).toMatchObject({ balance: 40 });
    expect((await rest('POST', '/api/investment-events/open', { ...args, quantity: 3 })).status).toBe(422);
  });
});
