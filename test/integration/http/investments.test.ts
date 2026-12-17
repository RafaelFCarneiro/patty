import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts, assetPrices, assets, investmentEvents } from '../../../src/diplomat/db/schema.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import { buildApp, type AppContext } from '../app-builder.js';

// The holdings reads answer like the tools they mirror: same input, same output, same errors.
const NOW = new Date('2026-11-21T12:00:00.000Z');

describe('GET /api/portfolio, /api/assets, /api/investment-events', () => {
  let ctx: AppContext;
  let dir: string;
  let client: Client;

  /** The two calls of a delete: the 428 preview, then the same request with the confirmation it issued. */
  const deleteEvent = async (id: string) => {
    const url = `/api/investment-events/${id}`;
    const preview = await ctx.app.inject({ method: 'DELETE', url });
    if (preview.statusCode !== 428) return preview;
    return ctx.app.inject({ method: 'DELETE', url, payload: { confirmation: preview.json().confirmation } });
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'patty-holdings-http-'));
    ctx = await buildApp({ dbPath: join(dir, 'test.db') });
    ctx.setClock(() => NOW);
    await ctx.db.insert(accounts).values({
      id: 'acc-broker',
      userId: OWNER_USER_ID,
      name: 'Broker',
      type: 'investment',
      currency: 'USD',
      initialBalance: 100,
    });
    await ctx.db.insert(accounts).values({
      id: 'acc-broker-2',
      userId: OWNER_USER_ID,
      name: 'Broker 2',
      type: 'investment',
      currency: 'USD',
      initialBalance: 0,
    });
    await ctx.db.insert(assets).values([
      {
        id: 'a-nu',
        symbol: 'NU',
        exchange: 'NYSE',
        name: 'Nu',
        assetClass: 'stock',
        currency: 'USD',
        pricing: 'market',
      },
      {
        id: 'a-etf',
        symbol: 'VOO',
        exchange: 'NYSE',
        name: 'Voo',
        assetClass: 'etf',
        currency: 'USD',
        pricing: 'market',
      },
    ]);
    await ctx.db.insert(assetPrices).values({
      id: 'p-nu',
      assetId: 'a-nu',
      price: 12,
      asOf: NOW.toISOString(),
      source: 'test',
    });
    await ctx.db.insert(investmentEvents).values({
      id: 'ev-nu',
      userId: OWNER_USER_ID,
      accountId: 'acc-broker',
      assetId: 'a-nu',
      type: 'opening',
      date: '2026-09-01',
      quantity: 10,
      unitCost: 5,
      idempotencyKey: 'key-ev-nu',
    });
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = ctx.app.server.address() as AddressInfo;
    client = new Client({ name: 'holdings-http', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  });

  afterAll(async () => {
    await client.close();
    await ctx.app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const viaTool = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    return { isError: result.isError === true, payload: JSON.parse(result.content[0]!.text) };
  };
  const viaRoute = async (url: string) => {
    const res = await ctx.app.inject({ method: 'GET', url });
    return { status: res.statusCode, payload: res.json() };
  };

  it('GET /api/portfolio answers what get_portfolio answers', async () => {
    const route = await viaRoute('/api/portfolio');
    expect(route.status).toBe(200);
    expect(route.payload).toEqual((await viaTool('get_portfolio')).payload);
    expect(route.payload.positions[0].asset).toBe('NYSE:NU');
  });

  it('GET /api/portfolio?account= scopes to one account; unknown is a 404 like the tool', async () => {
    expect((await viaRoute('/api/portfolio?account=Broker')).payload).toEqual(
      (await viaTool('get_portfolio', { account: 'Broker' })).payload,
    );
    const route = await viaRoute('/api/portfolio?account=Nope');
    const tool = await viaTool('get_portfolio', { account: 'Nope' });
    expect(route.status).toBe(404);
    expect(tool.isError).toBe(true);
    expect(route.payload.error.code).toBe(tool.payload.error.code);
    expect(route.payload.error.code).toBe('unknown_account');
  });

  it('GET /api/assets answers what list_assets answers, with its filters', async () => {
    expect((await viaRoute('/api/assets')).payload).toEqual((await viaTool('list_assets')).payload);
    const stale = await viaRoute('/api/assets?staleOnly=true');
    expect(stale.payload).toEqual((await viaTool('list_assets', { staleOnly: true })).payload);
    expect(stale.payload.map((asset: { symbol: string }) => asset.symbol)).toEqual(['VOO']);
    const etf = await viaRoute('/api/assets?assetClass=etf');
    expect(etf.payload).toEqual((await viaTool('list_assets', { assetClass: 'etf' })).payload);
  });

  it('GET /api/assets rejects a filter the schema refuses with a 422', async () => {
    expect((await viaRoute('/api/assets?assetClass=crypto')).status).toBe(422);
    expect((await viaRoute('/api/assets?staleOnly=maybe')).status).toBe(422);
  });

  it('GET /api/investment-events answers what list_investment_events answers', async () => {
    expect((await viaRoute('/api/investment-events')).payload).toEqual(
      (await viaTool('list_investment_events')).payload,
    );
    const filtered = await viaRoute('/api/investment-events?account=Broker&asset=NU');
    expect(filtered.payload).toEqual(
      (await viaTool('list_investment_events', { account: 'Broker', asset: 'NU' })).payload,
    );
    expect(filtered.payload[0].id).toBe('ev-nu');
    expect((await viaRoute('/api/investment-events?asset=ZZZ')).status).toBe(404);
  });

  it('answers an ambiguous account or asset with the 409 the OpenAPI document declares', async () => {
    const route = await viaRoute('/api/portfolio?account=Brok');
    const tool = await viaTool('get_portfolio', { account: 'Brok' });
    expect(route.status).toBe(409);
    expect(route.payload.error.code).toBe('ambiguous_account');
    expect(tool.payload.error.code).toBe('ambiguous_account');
    expect((await viaRoute('/api/investment-events?account=Brok')).status).toBe(409);

    const { payload } = await viaRoute('/api/openapi.json');
    expect(payload.paths['/api/portfolio'].get.responses['409']).toBeDefined();
    expect(payload.paths['/api/investment-events'].get.responses['409']).toBeDefined();
  });

  const viaPost = async (url: string, body: unknown) => {
    const res = await ctx.app.inject({ method: 'POST', url, payload: body as object });
    return { status: res.statusCode, payload: res.json() };
  };

  it('POST /api/investment-events/buy and /sell answer what the tools answer, replay included', async () => {
    const buy = { account: 'Broker', asset: 'NU', quantity: 2, price: 10, fees: 1, date: '2026-10-01' };
    const created = await viaPost('/api/investment-events/buy', buy);
    expect(created.status).toBe(201);
    expect(created.payload.created).toBe(true);
    const replayRoute = await viaPost('/api/investment-events/buy', buy);
    const replayTool = await viaTool('buy_asset', buy);
    expect(replayRoute.status).toBe(200);
    expect(replayRoute.payload).toEqual(replayTool.payload);
    expect(replayRoute.payload.created).toBe(false);

    const sell = { account: 'Broker', asset: 'NU', quantity: 1, price: 20, date: '2026-10-02' };
    const sold = await viaPost('/api/investment-events/sell', sell);
    expect(sold.status).toBe(201);
    expect(sold.payload.realizedPnl).toBeDefined();
    expect((await viaTool('sell_asset', sell)).payload).toEqual({ ...sold.payload, created: false });
  });

  it('refuses an oversell with the same 422 the tool refuses with', async () => {
    const oversell = { account: 'Broker', asset: 'NU', quantity: 1000, price: 1, date: '2026-10-03' };
    const route = await viaPost('/api/investment-events/sell', oversell);
    const tool = await viaTool('sell_asset', oversell);
    expect(route.status).toBe(422);
    expect(tool.isError).toBe(true);
    expect(route.payload.error.code).toBe(tool.payload.error.code);
  });

  it('POST /api/investment-events/split answers what record_split answers', async () => {
    const split = { account: 'Broker', asset: 'NU', ratioFrom: 1, ratioTo: 2, date: '2026-10-04' };
    const created = await viaPost('/api/investment-events/split', split);
    expect(created.status).toBe(201);
    const replay = await viaPost('/api/investment-events/split', split);
    expect(replay.status).toBe(200);
    expect(replay.payload).toEqual((await viaTool('record_split', split)).payload);
  });

  it('POST /api/dividends answers what record_dividend answers, and refuses a missing asset like it', async () => {
    const dividend = { cashAccount: 'Broker', asset: 'NU', amount: 3, date: '2026-10-05' };
    const created = await viaPost('/api/dividends', dividend);
    expect(created.status).toBe(201);
    const replay = await viaPost('/api/dividends', dividend);
    expect(replay.status).toBe(200);
    expect(replay.payload).toEqual((await viaTool('record_dividend', dividend)).payload);

    const missing = { ...dividend, asset: 'ZZZ' };
    const route = await viaPost('/api/dividends', missing);
    const tool = await viaTool('record_dividend', missing);
    expect(route.status).toBe(404);
    expect(route.payload.error.code).toBe(tool.payload.error.code);
  });

  it('refuses an unknown cash account with a 404 and another currency with a 422, like the tools', async () => {
    await ctx.db.insert(accounts).values({
      id: 'acc-reais',
      userId: OWNER_USER_ID,
      name: 'Reais',
      type: 'checking',
      currency: 'BRL',
      initialBalance: 0,
    });
    const buy = { account: 'Broker', asset: 'NU', quantity: 1, price: 1, date: '2026-10-06' };
    const dividend = { cashAccount: 'Broker', asset: 'NU', amount: 1, date: '2026-10-06' };
    const cases = [
      ['/api/investment-events/buy', 'buy_asset', { ...buy, cashAccount: 'Nope' }, 404, 'unknown_account'],
      ['/api/investment-events/buy', 'buy_asset', { ...buy, cashAccount: 'Reais' }, 422, 'validation'],
      ['/api/dividends', 'record_dividend', { ...dividend, cashAccount: 'Nope' }, 404, 'unknown_account'],
      ['/api/dividends', 'record_dividend', { ...dividend, cashAccount: 'Reais' }, 422, 'validation'],
    ] as const;
    for (const [url, name, body, status, errorCode] of cases) {
      const route = await viaPost(url, body);
      const tool = await viaTool(name, body);
      expect(route.status).toBe(status);
      expect(route.payload.error.code).toBe(errorCode);
      expect(tool.payload.error.code).toBe(errorCode);
    }
  });

  it('answers an ambiguous account on a trade route with the 409 the OpenAPI document declares', async () => {
    const body = { account: 'Brok', asset: 'NU', quantity: 1, price: 1, date: '2026-10-07' };
    const route = await viaPost('/api/investment-events/buy', body);
    expect(route.status).toBe(409);
    expect(route.payload.error.code).toBe((await viaTool('buy_asset', body)).payload.error.code);
    const { payload } = await viaRoute('/api/openapi.json');
    expect(payload.paths['/api/investment-events/buy'].post.responses['409']).toBeDefined();
  });

  it('PATCH and DELETE /api/investment-events/:id answer what the tools answer', async () => {
    const bought = await viaPost('/api/investment-events/buy', {
      account: 'Broker',
      asset: 'NU',
      quantity: 2,
      price: 4,
      date: '2026-10-08',
    });
    const id = bought.payload.event.id as string;

    const patched = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/investment-events/${id}`,
      payload: { price: 5 },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ id, avgCost: 5, quantity: 2 });
    expect(patched.json()).toEqual((await viaTool('update_investment_event', { id, price: 5 })).payload);

    const unknown = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/investment-events/nope',
      payload: { price: 5 },
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe(
      (await viaTool('update_investment_event', { id: 'nope', price: 5 })).payload.error.code,
    );
    const unstored = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/investment-events/${id}`,
      payload: { ratioTo: 2 },
    });
    expect(unstored.statusCode).toBe(422);
    expect(unstored.json().error.code).toBe('validation');

    const removed = await deleteEvent(id);
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ deleted: true });
    const again = await deleteEvent(id);
    expect(again.json()).toEqual((await viaTool('delete_investment_event', { id })).payload);
    expect(again.json()).toEqual({ deleted: false });
  });

  it('PATCH and DELETE refuse an edit or a deletion that leaves a later sell short, with a 422', async () => {
    const bought = await viaPost('/api/investment-events/buy', {
      account: 'Broker',
      asset: 'VOO',
      quantity: 5,
      price: 4,
      date: '2026-10-09',
    });
    await viaPost('/api/investment-events/sell', {
      account: 'Broker',
      asset: 'VOO',
      quantity: 5,
      price: 6,
      date: '2026-10-10',
    });
    const id = bought.payload.event.id as string;

    const lowered = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/investment-events/${id}`,
      payload: { quantity: 3 },
    });
    expect(lowered.statusCode).toBe(422);
    expect(lowered.json().error.issues[0]).toContain('short by 2');

    const removed = await deleteEvent(id);
    expect(removed.statusCode).toBe(422);
    expect(removed.json().error.issues[0]).toContain('short by 5');
  });

  it('documents the holdings routes in the OpenAPI document', async () => {
    const { payload } = await viaRoute('/api/openapi.json');
    expect(Object.keys(payload.paths)).toEqual(
      expect.arrayContaining([
        '/api/portfolio',
        '/api/assets',
        '/api/investment-events',
        '/api/investment-events/buy',
        '/api/investment-events/sell',
        '/api/investment-events/split',
        '/api/dividends',
        '/api/investment-events/{id}',
      ]),
    );
  });
});
