import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { budgets } from '../../../src/diplomat/db/schema.js';
import { ownerGate } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { isDeletePreview } from '../../../src/models/deletion.js';
import { ConflictErrorOut } from '../../../src/wire/out/errors.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';

type Args = Record<string, unknown>;
type Answer = { ok: boolean; status?: number; body: any };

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

const limitIn = async (surface: Surface, month: string, category = 'Food'): Promise<number | undefined> => {
  const { body } = await surface.status(month);
  return body.categories.find((group: any) => group.category === category)?.lines[0]?.limit;
};

const limitsIn = async (surface: Surface, months: string[], category = 'Food') =>
  Promise.all(months.map((month) => limitIn(surface, month, category)));

const food = (extra: Args = {}) => ({ category: 'Food', currency: 'BRL', limit: 1500, ...extra });

const createFood = async (surface: Surface, extra: Args = {}): Promise<string> => {
  const { ok, body } = await surface.create(food({ startMonth: '2026-01', ...extra }));
  expect(ok, JSON.stringify(body)).toBe(true);
  return body.id;
};

const createDecember = (surface: Surface) =>
  createFood(surface, { limit: 3000, startMonth: '2026-12', endMonth: '2026-12' });

describe.each(['MCP', 'REST'] as const)('budgets over months, through %s', (kind) => {
  let harness: Harness;
  let surface: Surface;

  beforeAll(async () => {
    harness = await start(kind);
    surface = harness.surface;
  });

  beforeEach(async () => {
    await harness.ctx.db.delete(budgets);
    at(harness.ctx, 2026, 1);
  });

  afterAll(() => harness.close());

  /** 1,500 from January 2026, raised to 2,000 from February 2027. */
  const raisedInTwentySeven = async () => {
    const first = await createFood(surface);
    at(harness.ctx, 2027, 2);
    const { body } = await surface.update(first, { limit: 2000 });
    return { first, raised: body.id as string };
  };

  it('"Food budget of 1,500 from January" applies every month from January, with no end', async () => {
    const created = await surface.create(food({ startMonth: '2026-01' }));

    expect(created.ok, JSON.stringify(created.body)).toBe(true);
    if (kind === 'REST') expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ kind: 'ongoing', startMonth: '2026-01', limit: 1500 });
    expect(created.body).not.toHaveProperty('endMonth');
    expect(created.body).not.toHaveProperty('status');
    expect(await limitsIn(surface, ['2025-12', '2026-01', '2030-07'])).toEqual([undefined, 1500, 1500]);
  });

  it('"Raise it to 1,800" applies from this month on; past months keep 1,500', async () => {
    const created = await createFood(surface);
    at(harness.ctx, 2026, 4);

    const raised = await surface.update(created, { limit: 1800 });

    expect(raised.body).toMatchObject({ limit: 1800, startMonth: '2026-04', kind: 'ongoing' });
    expect(raised.body.id).not.toBe(created);
    expect(await limitsIn(surface, ['2026-03', '2026-04', '2027-01'])).toEqual([1500, 1800, 1800]);
  });

  it('"In December, 3,000 only" uses 3,000 in December and goes back by itself', async () => {
    await createFood(surface, { limit: 1800 });

    const december = await surface.create(food({ limit: 3000, startMonth: '2026-12', endMonth: '2026-12' }));

    expect(december.body).toMatchObject({ kind: 'temporary', startMonth: '2026-12', endMonth: '2026-12' });
    expect(await limitsIn(surface, ['2026-11', '2026-12', '2027-01'])).toEqual([1800, 3000, 1800]);
  });

  it('keeps a past temporary month’s limit after the ongoing budget is raised, and after it is stopped', async () => {
    await createDecember(surface);
    const { raised } = await raisedInTwentySeven();
    expect(await limitsIn(surface, ['2026-12', '2027-01', '2027-02'])).toEqual([3000, 1500, 2000]);

    const stopped = await surface.update(raised, { endMonth: '2027-06' });

    expect(stopped.body).toMatchObject({ id: raised, endMonth: '2027-06', kind: 'ongoing' });
    expect(await limitsIn(surface, ['2026-03', '2026-12', '2027-06', '2027-07'])).toEqual([
      1500,
      3000,
      2000,
      undefined,
    ]);
  });

  it('lists each budget with its months and whether it is ended, active or upcoming', async () => {
    const created = await createFood(surface);
    await createDecember(surface);
    at(harness.ctx, 2026, 4);
    await surface.update(created, { limit: 1800 });
    await surface.create({ category: 'Transport', currency: 'BRL', limit: 90, startMonth: '2027-05' });

    const { body } = await surface.list();

    expect(body.map((b: any) => [b.category, b.limit, b.startMonth, b.endMonth, b.status])).toEqual([
      ['Food', 1500, '2026-01', '2026-03', 'ended'],
      ['Food', 1800, '2026-04', undefined, 'active'],
      ['Food', 3000, '2026-12', '2026-12', 'upcoming'],
      ['Transport', 90, '2027-05', undefined, 'upcoming'],
    ]);
  });

  it('puts kind and months on a status line, leaving out the month it has not', async () => {
    await surface.create({ category: 'Transport', currency: 'BRL', limit: 90, startMonth: '2027-05' });

    const { body } = await surface.status('2027-05');

    const line = body.categories.find((group: any) => group.category === 'Transport').lines[0];
    expect(line).toMatchObject({ kind: 'ongoing', startMonth: '2027-05' });
    expect(line).not.toHaveProperty('endMonth');
    expect(line).not.toHaveProperty('status');
  });

  it('keeps the budgets of each currency apart', async () => {
    const brl = await createFood(surface);
    await createFood(surface, { currency: 'USD', limit: 300, startMonth: '2026-03' });
    const listed = async () => (await surface.list()).body;
    const inCurrency = (rows: any[], currency: string) => rows.filter((row) => row.currency === currency);

    const before = await listed();
    expect(before.map((row: any) => row.currency).sort()).toEqual(['BRL', 'USD']);
    expect(inCurrency(before, 'BRL')[0]).toMatchObject({ id: brl, limit: 1500 });
    expect(inCurrency(before, 'BRL')[0]).not.toHaveProperty('endMonth');

    at(harness.ctx, 2026, 4);
    await surface.update(inCurrency(before, 'USD')[0].id, { limit: 400 });

    expect(inCurrency(await listed(), 'BRL')).toEqual(inCurrency(before, 'BRL'));
  });

  it('refuses what cannot be done, and records nothing', async () => {
    const december = await createDecember(surface);
    const { raised } = await raisedInTwentySeven();
    await surface.update(raised, { endMonth: '2027-06' });
    const before = (await surface.list()).body;
    const refusals: Array<[() => Promise<Answer>, string, number]> = [
      [() => surface.update(raised, { fromMonth: '2027-03' }), 'validation', 422],
      [() => surface.update(raised, { limit: 1, fromMonth: '2027-07' }), 'validation', 422],
      [() => surface.update(december, { endMonth: null }), 'validation', 422],
      [() => surface.update(raised, { startMonth: '2027-07' }), 'validation', 422],
      [() => surface.update(raised, { startMonth: '2026-04' }), 'duplicate_budget', 409],
      [() => surface.create(food({ startMonth: '2027-01' })), 'duplicate_budget', 409],
      [() => surface.create(food({ startMonth: '2026-12', endMonth: '2026-12' })), 'duplicate_budget', 409],
      [() => surface.create(food({ startMonth: '2027-09', endMonth: '2027-08' })), 'validation', 422],
      [() => surface.update('no-such-budget', { limit: 1 }), 'unknown_budget', 404],
    ];

    for (const [ask, code, status] of refusals) {
      const refused = await ask();
      expect(refused.ok).toBe(false);
      expect(refused.body.error.code, JSON.stringify(refused.body)).toBe(code);
      if (kind === 'REST') {
        expect(refused.status).toBe(status);
        if (code === 'duplicate_budget') expect(ConflictErrorOut.parse(refused.body).error).toEqual(refused.body.error);
      }
    }
    expect((await surface.list()).body).toEqual(before);
  });

  it('names the budget in the way of a create or an update, with its months', async () => {
    const { first, raised } = await raisedInTwentySeven();

    const created = await surface.create(food({ startMonth: '2027-01' }));
    const updated = await surface.update(raised, { startMonth: '2026-04' });

    expect(created.body.error).toMatchObject({ code: 'duplicate_budget', id: raised, startMonth: '2027-02' });
    expect(created.body.error).not.toHaveProperty('endMonth');
    expect(updated.body.error).toMatchObject({ id: first, startMonth: '2026-01', endMonth: '2027-01' });
  });

  it('deletes one row behind its preview, without bringing back the one it replaced', async () => {
    const { raised } = await raisedInTwentySeven();
    harness.ctx.setClock(() => new Date(2027, 1, 28, 23, 59));
    const preview = await surface.remove(raised);
    expect(isDeletePreview(preview.body)).toBe(true);
    if (kind === 'REST') expect(preview.status).toBe(428);
    expect((preview.body as any).wouldDelete).toMatchObject({ id: raised, startMonth: '2027-02' });
    expect((preview.body as any).wouldDelete).not.toHaveProperty('status');

    // The preview does not depend on today's month.
    harness.ctx.setClock(() => new Date(2027, 2, 1, 0, 1));
    const removed = await surface.remove(raised, (preview.body as any).confirmation);

    expect(removed.body).toEqual({ deleted: true });
    expect(await limitsIn(surface, ['2027-01', '2027-02'])).toEqual([1500, undefined]);
    expect((await surface.remove(raised)).body).toEqual({ deleted: false });
  });

  it('refuses a confirmation once the budget changed', async () => {
    const id = await createFood(surface);
    const preview = await surface.remove(id);
    await surface.update(id, { limit: 95 });

    const refused = await surface.remove(id, (preview.body as any).confirmation);

    expect(refused.body.error.code).toBe('record_changed');
    if (kind === 'REST') expect(refused.status).toBe(409);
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

  beforeEach(async () => {
    await harness.ctx.db.delete(budgets);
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

  it('is refused when a month already past would change its limit', async () => {
    const months = { category: 'Transport', startMonth: '2026-01' };
    const longer = await surface.create(food({ ...months, limit: 100, endMonth: '2026-06' }));
    const shorter = await surface.create(food({ ...months, limit: 200, endMonth: '2026-05' }));

    const raised = await surface.update(longer.body.id, { limit: 300 });

    expect(raised.body.error).toMatchObject({ code: 'duplicate_budget', id: shorter.body.id });
    expect(await limitsIn(surface, ['2026-02', '2026-06'], 'Transport')).toEqual([200, 100]);
  });
});

describe('budget_fit reads the month asked for', () => {
  let harness: Harness;
  let client: Client;
  let close: () => Promise<void>;

  const post = (url: string, payload: Args) => harness.ctx.app.inject({ method: 'POST', url, payload });

  beforeAll(async () => {
    harness = await start('REST');
    ({ client, close } = await connectInProcess(
      buildMcpServer(harness.ctx.runtime, harness.ctx.version, { gate: ownerGate }),
    ));
    at(harness.ctx, 2026, 1);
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

    const foodLimits = (result: any) =>
      result.budgeted.filter((line: any) => line.category === 'Food').map((line: any) => line.limit);
    expect(foodLimits(december).sort()).toEqual([3000, 400].sort());
    expect(december.converted.total).toBe(100);
    expect(foodLimits(november)).toEqual([1500]);
    const status = await harness.surface.status('2026-12', { displayCurrency: 'BRL' });
    expect(status.body.converted.total).toBe(100);
  });

  const spentOn = async (category: string, account = 'Wallet') => {
    await post('/api/categories', { name: category, kind: 'expense' });
    for (const date of ['2026-03-05', '2026-04-05', '2026-05-05']) {
      await post('/api/accounts/expenses', { description: category, amount: 200, date, account, category });
    }
  };

  const createOn = async (category: string, extra: Args) => {
    const created = await harness.surface.create({ category, currency: 'BRL', limit: 1500, ...extra });
    expect(created.ok, JSON.stringify(created.body)).toBe(true);
  };

  const unbudgetedCurrencies = (result: any, category: string) =>
    result.unbudgeted.filter((entry: any) => entry.category === category).map((entry: any) => entry.currency);

  it('counts a budget applying in the month asked as covering it, though it has ended since', async () => {
    at(harness.ctx, 2026, 12);
    await spentOn('Ended since');
    await createOn('Ended since', { startMonth: '2026-01', endMonth: '2026-06' });

    const june = await fit(6);

    expect(june.budgeted.map((line: any) => line.category)).toContain('Ended since');
    expect(unbudgetedCurrencies(june, 'Ended since')).toEqual([]);
  });

  it.each([
    ['USD', 'BRL', 'Wallet'],
    ['BRL', 'USD', 'Dollars'],
  ])('leaves a category unbudgeted when its coming %s budget is not the %s spent', async (budgeted, spent, account) => {
    at(harness.ctx, 2026, 12);
    await post('/api/accounts', { name: 'Dollars', type: 'checking', currency: 'USD', initialBalance: 0 });
    const category = `Spent in ${spent}`;
    await spentOn(category, account);
    await createOn(category, { currency: budgeted, startMonth: '2027-03' });

    expect(unbudgetedCurrencies(await fit(6), category)).toEqual([spent]);
  });

  it.each([
    ['one that starts this month, after the month asked', { startMonth: '2026-12' }, false],
    ['one that starts later than this month', { startMonth: '2027-03' }, false],
    ['one that ended before the month asked', { startMonth: '2026-01', endMonth: '2026-02' }, true],
  ])('suggests a budget for a category only when none applies now or later: %s', async (_case, months, suggested) => {
    const category = `Unbudgeted ${months.startMonth} ${suggested}`;
    at(harness.ctx, 2026, 12);
    await spentOn(category);
    await createOn(category, months);

    const june = await fit(6);

    expect(june.budgeted.map((line: any) => line.category)).not.toContain(category);
    expect(june.unbudgeted.map((entry: any) => entry.category).includes(category)).toBe(suggested);
  });
});
