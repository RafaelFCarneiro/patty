import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerGate } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { isDeletePreview } from '../../../src/models/deletion.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';

type Args = Record<string, unknown>;
type Answer = { ok: boolean; status?: number; body: any };

/** The budget operations as one client of each surface makes them. */
type Surface = {
  create: (args: Args) => Promise<Answer>;
  update: (id: string, args: Args) => Promise<Answer>;
  remove: (id: string, confirmation?: string) => Promise<Answer>;
  list: () => Promise<Answer>;
  status: (month: string, extra?: Args) => Promise<Answer>;
};

const periodOf = (month: string) => ({ month: Number(month.slice(5)), year: Number(month.slice(0, 4)) });

const mcpSurface = (client: Client): Surface => {
  const call = async (name: string, args: Args): Promise<Answer> => {
    const result = await client.request(
      { method: 'tools/call', params: { name, arguments: args } },
      CallToolResultSchema,
    );
    const text = (result.content[0] as { text: string }).text;
    const ok = !result.isError;
    return { ok, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
  };
  return {
    create: (args) => call('create_budget', args),
    update: (id, args) => call('update_budget', { id, ...args }),
    remove: (id, confirmation) => call('delete_budget', { id, ...(confirmation && { confirmation }) }),
    list: () => call('list_budgets', {}),
    status: (month, extra) => call('get_budget_status', { ...periodOf(month), ...extra }),
  };
};

const restSurface = (ctx: AppContext): Surface => {
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: Args): Promise<Answer> => {
    const res = await ctx.app.inject({ method, url, ...(payload && { payload }) });
    return { ok: res.statusCode < 300, status: res.statusCode, body: res.json() };
  };
  return {
    create: (args) => call('POST', '/api/budgets', args),
    update: (id, args) => call('PATCH', `/api/budgets/${id}`, args),
    remove: (id, confirmation) => call('DELETE', `/api/budgets/${id}`, confirmation ? { confirmation } : undefined),
    list: () => call('GET', '/api/budgets'),
    status: (month, extra) =>
      call(
        'GET',
        `/api/budgets/status?${new URLSearchParams({ ...periodOf(month), ...extra } as unknown as Record<string, string>)}`,
      ),
  };
};

type Harness = { ctx: AppContext; surface: Surface; close: () => Promise<void> };

const start = async (kind: 'MCP' | 'REST'): Promise<Harness> => {
  const dir = mkdtempSync(join(tmpdir(), 'patty-budget-months-'));
  const ctx = await buildApp({ dbPath: join(dir, 'test.db') });
  await ctx.app.ready();
  const mcp =
    kind === 'MCP' ? await connectInProcess(buildMcpServer(ctx.runtime, ctx.version, { gate: ownerGate })) : null;
  return {
    ctx,
    surface: mcp ? mcpSurface(mcp.client) : restSurface(ctx),
    close: async () => {
      await mcp?.close();
      await ctx.app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

const at = (ctx: AppContext, year: number, month: number) => ctx.setClock(() => new Date(year, month - 1, 10, 12));

/** The limit `category` is measured against in `month`; undefined when it has no budget then. */
const limitIn = async (surface: Surface, month: string, category = 'Food'): Promise<number | undefined> => {
  const { body } = await surface.status(month);
  return body.categories.find((group: any) => group.category === category)?.lines[0]?.limit;
};

const limitsIn = async (surface: Surface, months: string[], category = 'Food') =>
  Promise.all(months.map((month) => limitIn(surface, month, category)));

const food = (extra: Args = {}) => ({ category: 'Food', currency: 'BRL', limit: 1500, ...extra });

describe.each(['MCP', 'REST'] as const)('budgets over months, through %s', (kind) => {
  let harness: Harness;
  let surface: Surface;
  let raisedId: string;

  beforeAll(async () => {
    harness = await start(kind);
    surface = harness.surface;
    at(harness.ctx, 2026, 1);
  });

  afterAll(() => harness.close());

  it('"Food budget of 1,500 from January" applies every month from January, with no end', async () => {
    const created = await surface.create(food({ startMonth: '2026-01' }));

    expect(created.ok, JSON.stringify(created.body)).toBe(true);
    if (kind === 'REST') expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ kind: 'ongoing', startMonth: '2026-01', limit: 1500 });
    expect(created.body).not.toHaveProperty('endMonth');
    expect(created.body).not.toHaveProperty('status');
    expect(await limitsIn(surface, ['2025-12', '2026-01', '2030-07'])).toEqual([undefined, 1500, 1500]);
    raisedId = created.body.id;
  });

  it('"Raise it to 1,800" applies from this month on; past months keep 1,500', async () => {
    at(harness.ctx, 2026, 4);

    const raised = await surface.update(raisedId, { limit: 1800 });

    expect(raised.body).toMatchObject({ limit: 1800, startMonth: '2026-04', kind: 'ongoing' });
    expect(raised.body.id).not.toBe(raisedId);
    expect(await limitsIn(surface, ['2026-03', '2026-04', '2027-01'])).toEqual([1500, 1800, 1800]);
    raisedId = raised.body.id;
  });

  it('"In December, 3,000 only" uses 3,000 in December and goes back by itself', async () => {
    const december = await surface.create(food({ limit: 3000, startMonth: '2026-12', endMonth: '2026-12' }));

    expect(december.body).toMatchObject({ kind: 'temporary', startMonth: '2026-12', endMonth: '2026-12' });
    expect(await limitsIn(surface, ['2026-11', '2026-12', '2027-01'])).toEqual([1800, 3000, 1800]);
  });

  it('keeps a past temporary month’s limit after the ongoing budget is raised, and after it is stopped', async () => {
    at(harness.ctx, 2027, 2);

    const raised = await surface.update(raisedId, { limit: 2000 });
    expect(await limitsIn(surface, ['2026-12', '2027-01', '2027-02'])).toEqual([3000, 1800, 2000]);

    const stopped = await surface.update(raised.body.id, { endMonth: '2027-06' });
    expect(stopped.body).toMatchObject({ id: raised.body.id, endMonth: '2027-06', kind: 'ongoing' });
    expect(await limitsIn(surface, ['2026-03', '2026-12', '2027-06', '2027-07'])).toEqual([
      1500,
      3000,
      2000,
      undefined,
    ]);
    raisedId = raised.body.id;
  });

  it('lists each budget with its months and whether it is ended, active or upcoming', async () => {
    await surface.create({ category: 'Transport', currency: 'BRL', limit: 90, startMonth: '2027-05' });

    const { body } = await surface.list();

    expect(body.map((b: any) => [b.category, b.limit, b.startMonth, b.endMonth, b.status])).toEqual(
      [
        ['Food', 1500, '2026-01', '2026-03', 'ended'],
        ['Food', 1800, '2026-04', '2027-01', 'ended'],
        ['Food', 2000, '2027-02', '2027-06', 'active'],
        ['Food', 3000, '2026-12', '2026-12', 'ended'],
        ['Transport', 90, '2027-05', undefined, 'upcoming'],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[2]).localeCompare(String(b[2]))),
    );
  });

  it('puts kind and months on a status line, leaving out the month it has not', async () => {
    const { body } = await surface.status('2027-05');

    const line = body.categories.find((group: any) => group.category === 'Transport').lines[0];
    expect(line).toMatchObject({ kind: 'ongoing', startMonth: '2027-05' });
    expect(line).not.toHaveProperty('endMonth');
    expect(line).not.toHaveProperty('status');
  });

  it('refuses what cannot be done, and records nothing', async () => {
    const before = (await surface.list()).body;
    const december = before.find((b: any) => b.limit === 3000).id;
    const refusals: Array<[Promise<Answer>, string, number]> = [
      [surface.update(raisedId, { fromMonth: '2027-03' }), 'validation', 422],
      [surface.update(raisedId, { limit: 1, fromMonth: '2027-07' }), 'validation', 422],
      [surface.update(december, { endMonth: null }), 'validation', 422],
      [surface.update(raisedId, { startMonth: '2027-07' }), 'validation', 422],
      [surface.update(raisedId, { startMonth: '2026-04' }), 'duplicate_budget', 409],
      [surface.create(food({ startMonth: '2027-01' })), 'duplicate_budget', 409],
      [surface.create(food({ startMonth: '2026-12', endMonth: '2026-12' })), 'duplicate_budget', 409],
      [surface.create(food({ startMonth: '2027-09', endMonth: '2027-08' })), 'validation', 422],
      [surface.update('no-such-budget', { limit: 1 }), 'unknown_budget', 404],
    ];

    for (const [answer, code, status] of refusals) {
      const refused = await answer;
      expect(refused.ok).toBe(false);
      expect(refused.body.error.code, JSON.stringify(refused.body)).toBe(code);
      if (kind === 'REST') expect(refused.status).toBe(status);
    }
    expect((await surface.list()).body).toEqual(before);
  });

  it('deletes one row behind its preview, without bringing back the one it replaced', async () => {
    harness.ctx.setClock(() => new Date(2027, 1, 28, 23, 59));
    const preview = await surface.remove(raisedId);
    expect(isDeletePreview(preview.body)).toBe(true);
    if (kind === 'REST') expect(preview.status).toBe(428);
    expect((preview.body as any).wouldDelete).toMatchObject({ id: raisedId, startMonth: '2027-02' });
    expect((preview.body as any).wouldDelete).not.toHaveProperty('status');

    // The preview does not depend on today's month.
    harness.ctx.setClock(() => new Date(2027, 2, 1, 0, 1));
    const removed = await surface.remove(raisedId, (preview.body as any).confirmation);
    at(harness.ctx, 2027, 2);

    expect(removed.body).toEqual({ deleted: true });
    expect(await limitsIn(surface, ['2027-01', '2027-02'])).toEqual([1800, undefined]);
    expect((await surface.remove(raisedId)).body).toEqual({ deleted: false });
  });

  it('refuses a confirmation once the budget changed', async () => {
    const { body } = await surface.list();
    const { id } = body.find((b: any) => b.category === 'Transport');
    const preview = await surface.remove(id);
    await surface.update(id, { limit: 95 });

    const refused = await surface.remove(id, (preview.body as any).confirmation);

    expect(refused.body.error.code).toBe('record_changed');
  });
});

describe('budgets over months: raising again', () => {
  let harness: Harness;
  let surface: Surface;

  beforeAll(async () => {
    harness = await start('MCP');
    surface = harness.surface;
    at(harness.ctx, 2026, 4);
  });

  afterAll(() => harness.close());

  it('twice in the same month leaves one new budget, and the old id is refused', async () => {
    const created = await surface.create(food({ startMonth: '2026-01' }));
    const first = await surface.update(created.body.id, { limit: 1800 });
    const second = await surface.update(first.body.id, { limit: 1900 });
    const replayed = await surface.update(created.body.id, { limit: 1800 });

    expect(second.body.id).toBe(first.body.id);
    expect(replayed.body.error.issues[0]).toContain('ends in 2026-03');
    expect((await surface.list()).body.map((b: any) => [b.limit, b.startMonth, b.endMonth])).toEqual([
      [1500, '2026-01', '2026-03'],
      [1900, '2026-04', undefined],
    ]);
  });

  it('a temporary budget halfway keeps its past months and its end', async () => {
    const season = await surface.create(food({ category: 'Transport', startMonth: '2026-02', endMonth: '2026-08' }));

    const raised = await surface.update(season.body.id, { limit: 2500 });

    expect(raised.body).toMatchObject({ kind: 'temporary', startMonth: '2026-04', endMonth: '2026-08' });
    expect(await limitsIn(surface, ['2026-01', '2026-03', '2026-04', '2026-08', '2026-09'], 'Transport')).toEqual([
      undefined,
      1500,
      2500,
      2500,
      undefined,
    ]);
  });
});

describe('budget_fit reads the month asked for', () => {
  let harness: Harness;
  let client: Client;
  let close: () => Promise<void>;

  beforeAll(async () => {
    harness = await start('REST');
    ({ client, close } = await connectInProcess(
      buildMcpServer(harness.ctx.runtime, harness.ctx.version, { gate: ownerGate }),
    ));
    at(harness.ctx, 2026, 1);
    const post = (url: string, payload: Args) => harness.ctx.app.inject({ method: 'POST', url, payload });
    await post('/api/accounts', { name: 'Wallet', type: 'checking', currency: 'BRL', initialBalance: 0 });
    await post('/api/sub-categories', { name: 'Restaurants', parentId: 'cat-food' });
    await post('/api/accounts/expenses', {
      description: 'dinner',
      amount: 100,
      date: '2026-12-05',
      account: 'Wallet',
      subCategory: 'Restaurants',
    });
    await harness.surface.create(food({ startMonth: '2026-01' }));
    await harness.surface.create(food({ limit: 3000, startMonth: '2026-12', endMonth: '2026-12' }));
    await harness.surface.create({
      subCategory: 'Restaurants',
      currency: 'BRL',
      limit: 400,
      startMonth: '2026-12',
    });
  });

  afterAll(async () => {
    await close();
    await harness.close();
  });

  const fit = async (month: number) => {
    const result = await client.request(
      {
        method: 'tools/call',
        params: {
          name: 'find_correlations',
          arguments: { analysis: 'budget_fit', month, year: 2026, displayCurrency: 'BRL' },
        },
      },
      CallToolResultSchema,
    );
    return JSON.parse((result.content[0] as { text: string }).text);
  };

  it('uses that month’s one budget per target, and counts a spend row once in the converted total', async () => {
    const december = await fit(12);
    const november = await fit(11);

    expect(december.budgeted.map((line: any) => line.limit).sort()).toEqual([3000, 400].sort());
    expect(december.converted.total).toBe(100);
    expect(november.budgeted.map((line: any) => line.limit)).toEqual([1500]);
    const status = await harness.surface.status('2026-12', { displayCurrency: 'BRL' });
    expect(status.body.converted.total).toBe(100);
  });
});
