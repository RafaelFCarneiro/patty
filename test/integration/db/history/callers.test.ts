import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accessTokens, historyActions, users } from '../../../../src/diplomat/db/schema.js';
import { buildApp, type AppContext } from '../../app-builder.js';
import { authDepsOf, useAuthApp, claimOwner, LOOPBACK_HOST } from '../../auth/helpers.js';
import { storedHistory } from './helpers.js';
import { callRoute, callTool, seedTwoUsers, type Actor } from '../../tenancy/world.js';

/** Who a change is recorded as, over the real edges with real credentials, and who can read it. */

const create = useAuthApp();

describe('callers', () => {
  let ctx: AppContext;
  let a: Actor;
  let b: Actor;

  const dir = mkdtempSync(join(tmpdir(), 'patty-history-callers-'));

  beforeAll(async () => {
    ctx = await buildApp({ auth: {}, dbPath: join(dir, 'test.db') });
    ({ a, b } = await seedTwoUsers(ctx));
    await ctx.db.delete(historyActions);
    await callTool(ctx.app, a, 'create_tag', { name: 'from-mcp' });
    await callRoute(ctx.app, b, 'POST', '/api/tags', { name: 'from-rest' });
  });

  afterAll(async () => {
    await ctx.app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('records each user under their token name, over MCP and REST, and shows each only their own', async () => {
    const [mine, theirs] = [await storedHistory(ctx.db, a.world.userId), await storedHistory(ctx.db, b.world.userId)];
    expect(mine.actions).toEqual([
      expect.objectContaining({ via: 'token', callerName: "A's token", credentialId: 'pat-A' }),
    ]);
    expect(mine.changes.map((change) => change.label.name)).toEqual(['from-mcp']);
    expect(theirs.actions.map((action) => action.callerName)).toEqual(["B's token"]);
    expect(theirs.changes.map((change) => change.label.name)).toEqual(['from-rest']);
  });

  it('records a budget written over REST under its caller, both halves of a raise in one action', async () => {
    const body = { category: 'Food', currency: 'USD', limit: 100, startMonth: '2026-01' };
    const created = await callRoute(ctx.app, b, 'POST', '/api/budgets', body);
    const { id } = created.payload as { id: string };
    const before = await storedHistory(ctx.db, b.world.userId);

    const raise = { limit: 150, fromMonth: '2026-09' };
    const raised = await callRoute(ctx.app, b, 'PATCH', `/api/budgets/${id}`, raise);

    expect(raised.failed).toBe(false);
    const after = await storedHistory(ctx.db, b.world.userId);
    const known = new Set(before.actions.map((action) => action.id));
    const actions = after.actions.filter((action) => !known.has(action.id));
    expect(actions).toEqual([expect.objectContaining({ via: 'token', callerName: "B's token" })]);
    const changes = after.changes.filter((change) => change.actionId === actions[0]!.id);
    expect(changes.map((change) => change.change).sort()).toEqual(['created', 'edited']);
  });

  it('keeps the name a token had when it is later renamed and revoked', async () => {
    const reader = `ptk_reader${'x'.repeat(40)}`;
    const [token] = await ctx.db.select().from(accessTokens).where(eq(accessTokens.id, 'pat-A'));
    await ctx.db.insert(accessTokens).values({
      ...token!,
      id: 'pat-reader',
      name: 'reader',
      tokenHash: authDepsOf(ctx).secrets.hashSecret(reader),
    });
    await ctx.db
      .update(accessTokens)
      .set({ name: 'Renamed', revokedAt: new Date().toISOString() })
      .where(eq(accessTokens.id, 'pat-A'));

    const listed = await callRoute(ctx.app, { ...a, token: reader }, 'GET', '/api/changes');

    expect(listed.payload).toMatchObject({ items: [{ caller: { via: 'token', name: "A's token" } }] });
    expect((await storedHistory(ctx.db, a.world.userId)).actions[0]?.callerName).toBe("A's token");
  });
});

describe('a signed-in browser', () => {
  it('is recorded with no name, since the login name is an e-mail', async () => {
    const ctx = await create();
    const cookie = await claimOwner(ctx);

    await ctx.app.inject({
      method: 'POST',
      url: '/api/tags',
      headers: { cookie, host: LOOPBACK_HOST, origin: `http://${LOOPBACK_HOST}` },
      payload: { name: 'from-browser' },
    });

    const [owner] = await ctx.db.select().from(users);
    expect((await storedHistory(ctx.db, owner!.id)).actions).toEqual([
      expect.objectContaining({ via: 'session', callerName: null }),
    ]);
  });
});
