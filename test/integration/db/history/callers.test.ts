import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { historyRepo } from '../../../../src/diplomat/db/repos/history.js';
import { accessTokens, users } from '../../../../src/diplomat/db/schema.js';
import { buildApp, type AppContext } from '../../app-builder.js';
import { useAuthApp, claimOwner, LOOPBACK_HOST } from '../../auth/helpers.js';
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
  });

  afterAll(async () => {
    await ctx.app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('records each user under their token name, over MCP and REST, and shows each only their own', async () => {
    ({ a, b } = await seedTwoUsers(ctx));

    await callTool(ctx.app, a, 'create_tag', { name: 'from-mcp' });
    await callRoute(ctx.app, b, 'POST', '/api/tags', { name: 'from-rest' });

    const [mine, theirs] = [historyRepo(ctx.db, a.world.userId), historyRepo(ctx.db, b.world.userId)];
    expect(await mine.actions()).toEqual([
      expect.objectContaining({ via: 'token', callerName: "A's token", credentialId: 'pat-A' }),
    ]);
    expect((await mine.changes()).map((change) => change.label.name)).toEqual(['from-mcp']);
    expect((await theirs.actions()).map((action) => action.callerName)).toEqual(["B's token"]);
    expect((await theirs.changes()).map((change) => change.label.name)).toEqual(['from-rest']);
  });

  it('keeps the name a token had when it is later renamed and revoked', async () => {
    await ctx.db
      .update(accessTokens)
      .set({ name: 'Renamed', revokedAt: new Date().toISOString() })
      .where(eq(accessTokens.id, 'pat-A'));

    expect((await historyRepo(ctx.db, a.world.userId).actions())[0]?.callerName).toBe("A's token");
  });
});

describe('a signed-in browser', () => {
  it('is recorded under the username', async () => {
    const ctx = await create();
    const cookie = await claimOwner(ctx);

    await ctx.app.inject({
      method: 'POST',
      url: '/api/tags',
      headers: { cookie, host: LOOPBACK_HOST, origin: `http://${LOOPBACK_HOST}` },
      payload: { name: 'from-browser' },
    });

    const [owner] = await ctx.db.select().from(users);
    expect(await historyRepo(ctx.db, owner!.id).actions()).toEqual([
      expect.objectContaining({ via: 'session', callerName: owner!.username }),
    ]);
  });
});
