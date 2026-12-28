import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { okAsync, ResultAsync } from 'neverthrow';
import * as tagAdapters from '../../../src/adapters/tags.js';
import { createTag } from '../../../src/controllers/tags.js';
import { clear } from '../../../src/controllers/history.js';
import { createAuthDeps } from '../../../src/composition/auth.js';
import { sessionPrincipal } from '../../../src/logic/auth/session.js';
import * as persistence from '../../../src/logic/persistence.js';
import { SESSION_ENTITY_TAG, USER_ENTITY_TAG } from '../../../src/models/auth/entity.js';
import { PASSWORD_MAX_LENGTH } from '../../../src/models/auth/password.js';
import { openDatabase } from '../../../src/diplomat/db/driver.js';
import { describe, expect, it } from 'vitest';
import { GateKind } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { OWNER_PRINCIPAL } from '../../../src/models/auth/principal.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';
import { TEST_ENCRYPTION_KEY, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';
import {
  approveConnect,
  browserHeaders,
  claimOwner,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  mintToken,
  PASSWORD,
  registeredRoutes,
  stdioSessionFor,
  useAuthApp,
  userCodeIn,
} from './helpers.js';

const createApp = useAuthApp();

const PAGE = '/ui/access/history';
const UP_TO = /name="upTo" value="([^"]+)"/;
const ACCOUNT = /name="account" value="([^"]+)"/;

const signedIn = async () => {
  const ctx = await createApp();
  return { ctx, cookie: await claimOwner(ctx) };
};

const recordInBrowser = async (ctx: AppContext, cookie: string, name: string) => {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/tags',
    headers: { cookie, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN },
    payload: { name },
  });
  if (res.statusCode !== 201 && res.statusCode !== 200) throw new Error(res.body);
};

const stored = async (ctx: AppContext) => {
  const count = async (table: string) =>
    (await ctx.db.all<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM ${table}`)))[0]?.n;
  return { actions: await count('history_actions'), changes: await count('history_changes') };
};

const open = (ctx: AppContext, headers: Record<string, string>) =>
  ctx.app.inject({ method: 'GET', url: PAGE, headers: { host: LOOPBACK_HOST, ...headers } });

const submit = (ctx: AppContext, headers: Record<string, string>, fields: Record<string, string>) =>
  ctx.app.inject({ method: 'POST', url: PAGE, headers, payload: formBody(fields) });

const filledForm = async (ctx: AppContext, cookie: string, password = PASSWORD) => {
  const { body } = await open(ctx, { cookie });
  const [upTo, account] = [UP_TO.exec(body)?.[1], ACCOUNT.exec(body)?.[1]];
  if (!upTo || !account) throw new Error('the page holds no form');
  return { upTo, account, password };
};

const filledFormAfter = async (ctx: AppContext, cookie: string, name: string) => {
  await recordInBrowser(ctx, cookie, name);
  return filledForm(ctx, cookie);
};

describe('/ui/access/history', () => {
  it('says there is nothing to clear, with no form, while the history is empty', async () => {
    const { ctx, cookie } = await signedIn();

    const res = await open(ctx, { cookie });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('There is no history to clear.');
    expect(res.body).not.toContain('<form');
  });

  it('says how many actions will go and since when, locked down like the token page', async () => {
    const { ctx, cookie } = await signedIn();
    ctx.setClock(() => new Date('2026-12-01T12:00:00.000Z'));
    await recordInBrowser(ctx, cookie, 'one');
    const first = await open(ctx, { cookie });
    ctx.setClock(() => new Date('2026-12-02T12:00:00.000Z'));
    await recordInBrowser(ctx, cookie, 'two');

    const res = await open(ctx, { cookie });

    expect(first.body).toContain('1 action will be removed, recorded on December 1, 2026.');
    expect(res.body).toContain('2 actions will be removed, recorded since December 1, 2026.');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it.each([
    ['pt', 'Apagar o histórico de alterações'],
    ['es', 'Borrar el historial de cambios'],
  ])("speaks the person's language (%s)", async (locale, heading) => {
    const { ctx, cookie } = await signedIn();
    await ctx.db.run(sql`INSERT INTO user_settings (user_id, locale, locale_source)
      VALUES (${OWNER_PRINCIPAL.userId}, ${locale}, 'explicit')
      ON CONFLICT (user_id) DO UPDATE SET locale = ${locale}`);

    const res = await open(ctx, { cookie });

    expect(res.body).toContain(`<html lang="${locale}">`);
    expect(res.body).toContain(heading);
  });

  it('removes the actions and their changes once the password is given again, and records nothing of it', async () => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');
    await recordInBrowser(ctx, cookie, 'two');

    const res = await submit(ctx, browserHeaders(cookie), await filledForm(ctx, cookie));

    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(PAGE);
    expect(await stored(ctx)).toEqual({ actions: 0, changes: 0 });
    expect((await open(ctx, { cookie })).body).toContain('There is no history to clear.');
  });

  it('keeps what was recorded after the page was opened, and a second submit removes nothing more', async () => {
    const { ctx, cookie } = await signedIn();
    ctx.setClock(() => new Date('2026-12-02T12:00:00.000Z'));
    await recordInBrowser(ctx, cookie, 'counted');
    const form = await filledForm(ctx, cookie);
    // Recorded later, although its call started earlier: it was not counted.
    ctx.setClock(() => new Date('2026-12-01T12:00:00.000Z'));
    await recordInBrowser(ctx, cookie, 'later');

    const first = await submit(ctx, browserHeaders(cookie), form);
    const second = await submit(ctx, browserHeaders(cookie), form);

    expect([first.statusCode, second.statusCode]).toEqual([303, 303]);
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
  });

  it('keeps what was recorded after a stale form, even under an action that form counted', async () => {
    const { ctx, cookie } = await signedIn();
    const owner = ctx.scopedAs({ userId: OWNER_PRINCIPAL.userId });
    const other = await filledFormAfter(ctx, cookie, 'earlier');
    let stale = other;
    // A running import, one action: the page is opened and then cleared elsewhere between its two lines.
    await owner.runEffectsSequence(['first', 'last'], (name) => () => {
      const line = createTag(owner.deps, name).map(tagAdapters.outcomeToDb);
      if (name === 'first') return line;
      return ResultAsync.fromSafePromise(
        (async () => {
          stale = await filledForm(ctx, cookie);
          await submit(ctx, browserHeaders(cookie), await filledForm(ctx, cookie));
          await recordInBrowser(ctx, cookie, 'between');
        })(),
      ).andThen(() => line);
    });
    expect(await stored(ctx)).toEqual({ actions: 2, changes: 2 });

    const res = await submit(ctx, browserHeaders(cookie), stale);

    expect(res.statusCode).toBe(303);
    expect(await stored(ctx)).toEqual({ actions: 2, changes: 2 });
  });

  it("removes a running import's lines up to when the page was opened, and keeps its later ones", async () => {
    const { ctx, cookie } = await signedIn();
    const owner = ctx.scopedAs({ userId: OWNER_PRINCIPAL.userId });
    let form = { upTo: '', account: '', password: PASSWORD };

    await owner.runEffectsSequence(['before', 'after-1', 'after-2'], (name) => () => {
      const line = createTag(owner.deps, name).map(tagAdapters.outcomeToDb);
      if (name !== 'after-1') return line;
      return ResultAsync.fromSafePromise(filledForm(ctx, cookie)).andThen((opened) => {
        form = opened;
        return line;
      });
    });
    await submit(ctx, browserHeaders(cookie), form);

    const labels = await ctx.db.all<{ label: string }>(sql`SELECT label FROM history_changes ORDER BY id`);
    expect(labels.map((row) => JSON.parse(row.label).name)).toEqual(['after-1', 'after-2']);
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 2 });
  });

  it('counts no attempt against the person when the clearing fails for another reason', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'patty-history-busy-'));
    const path = join(dir, 'test.db');
    const ctx = await createApp({ dbPath: path });
    const cookie = await claimOwner(ctx);
    await recordInBrowser(ctx, cookie, 'one');
    const form = await filledForm(ctx, cookie);
    for (let n = 0; n < 4; n += 1) await submit(ctx, browserHeaders(cookie), { ...form, password: 'wrong' });

    // Another process holds the write lock: the password is right and the write still fails.
    const database = await openDatabase({
      DB_PATH: path,
      PATTY_DB_KEY: TEST_ENCRYPTION_KEY,
      KEY_LOCK_PATH: keyLockPathForTest(),
    });
    const other = (database as unknown as { $client: Client }).$client;
    const held = await other.transaction('write');
    const busy = await submit(ctx, browserHeaders(cookie), form);
    await held.rollback();
    other.close();
    const res = await submit(ctx, browserHeaders(cookie), form);
    rmSync(dir, { recursive: true, force: true });

    expect(busy.statusCode).toBe(409);
    expect(res.statusCode).toBe(303);
  }, 30_000);

  it('refuses a wrong password and removes nothing', async () => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');

    const res = await submit(ctx, browserHeaders(cookie), await filledForm(ctx, cookie, 'not the password'));

    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('That password is not right. Nothing was removed.');
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
  });

  it('refuses even the right password once the attempts are spent', async () => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');
    const wrong = await filledForm(ctx, cookie, 'not the password');
    for (let n = 0; n < 5; n += 1) await submit(ctx, browserHeaders(cookie), wrong);

    const res = await submit(ctx, browserHeaders(cookie), { ...wrong, password: PASSWORD });

    expect(res.statusCode).toBe(429);
    expect(res.body).toContain('Too many attempts.');
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
  });

  it('refuses a form without its fields, and a submit from another origin', async () => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');
    const form = await filledForm(ctx, cookie);

    const empty = await submit(ctx, browserHeaders(cookie), {});
    const foreign = await submit(ctx, { ...browserHeaders(cookie), origin: 'http://evil.example' }, form);

    expect(empty.statusCode).toBe(422);
    expect(foreign.statusCode).toBe(403);
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
  });
});

describe('a session or account that changes while the password is checked', () => {
  const clearWhile = async (interfere: (ctx: AppContext) => Promise<unknown>) => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');
    const auth = await createAuthDeps(ctx.db);
    const user = (await auth.users.findById(OWNER_PRINCIPAL.userId))!;
    const [session] = await auth.sessions.listByUser(user.id);
    const secrets = {
      ...auth.secrets,
      verifyPassword: async (hash: string, password: string) => {
        const verified = await auth.secrets.verifyPassword(hash, password);
        await interfere(ctx);
        return verified;
      },
    };
    const principal = sessionPrincipal(user, session!);
    const cleared = await ctx
      .scopedAs(principal)
      .runEffects(() => clear({ ...auth, secrets }, principal, { account: user.id, password: PASSWORD, upTo: 1 }));
    return { cleared, kept: (await stored(ctx)).actions };
  };

  it.each([
    ['the session ends', sql`DELETE FROM sessions`],
    ['the account is disabled', sql`UPDATE users SET disabled_at = '2026-12-01T00:00:00.000Z', version = version + 1`],
  ])('removes nothing when %s', async (_name, change) => {
    const { cleared, kept } = await clearWhile((ctx) => ctx.db.run(change));

    expect(cleared.isErr()).toBe(true);
    expect(kept).toBe(1);
  });
});

describe('a session that changes after it is read', () => {
  const clearWhileRead = async (change: ReturnType<typeof sql>, times: number) => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');
    const auth = await createAuthDeps(ctx.db);
    const user = (await auth.users.findById(OWNER_PRINCIPAL.userId))!;
    const [session] = await auth.sessions.listByUser(user.id);
    let left = times;
    let reads = 0;
    const sessions = {
      ...auth.sessions,
      listByUser: async (userId: string) => {
        reads += 1;
        const found = await auth.sessions.listByUser(userId);
        if (left-- > 0) await ctx.db.run(change);
        return found;
      },
    };
    const principal = sessionPrincipal(user, session!);
    const cleared = await ctx
      .scopedAs(principal)
      .runEffects(() => clear({ ...auth, sessions }, principal, { account: user.id, password: PASSWORD, upTo: 1 }));
    return { cleared, kept: (await stored(ctx)).actions, reads };
  };

  it('removes nothing when it ends before the write', async () => {
    const { cleared, kept } = await clearWhileRead(sql`DELETE FROM sessions`, 1);

    expect(cleared.isErr()).toBe(true);
    expect(kept).toBe(1);
  });

  it('tries again and clears when it was only touched', async () => {
    const { cleared, kept, reads } = await clearWhileRead(sql`UPDATE sessions SET version = version + 1`, 1);

    expect(cleared.isOk()).toBe(true);
    expect(reads).toBe(2);
    expect(kept).toBe(0);
  });

  it('refuses a password longer than any password can be', async () => {
    const { ctx, cookie } = await signedIn();
    const form = await filledFormAfter(ctx, cookie, 'one');

    const res = await submit(ctx, browserHeaders(cookie), { ...form, password: 'x'.repeat(PASSWORD_MAX_LENGTH + 1) });

    expect(res.statusCode).toBe(422);
  });

  it.each([SESSION_ENTITY_TAG, USER_ENTITY_TAG])('cannot write a %s through a person’s own writes', async (entity) => {
    const { ctx } = await signedIn();

    const write = ctx.runEffects(() =>
      okAsync({ persist: [persistence.remove({ entity, id: 'any', version: 0 })], response: null }),
    );

    await expect(Promise.resolve(write)).rejects.toThrow('never writes them');
  });
});

describe('who cannot clear the history', () => {
  const refusedFor = async (ctx: AppContext, token: string, form: Record<string, string>) => {
    const bare = { host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN, authorization: `Bearer ${token}` };
    const read = await open(ctx, bare);
    const write = await submit(ctx, { ...bare, 'content-type': 'application/x-www-form-urlencoded' }, form);
    return [read, write];
  };

  it('a personal access token: the page is for a browser session', async () => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');
    const form = await filledForm(ctx, cookie);
    const { token } = await mintToken(ctx, cookie);

    for (const res of await refusedFor(ctx, token, form)) expect(res.statusCode).toBe(303);
    expect((await stored(ctx)).actions).toBe(1);
  });

  it('a stdio sign-in', async () => {
    const { ctx, cookie } = await signedIn();
    await recordInBrowser(ctx, cookie, 'one');
    const form = await filledForm(ctx, cookie);
    const { session, store } = stdioSessionFor(ctx);
    await approveConnect(ctx, cookie, userCodeIn(await session.resolve()), { access: 'write' });
    const granted = await session.resolve();

    expect(granted.kind).toBe(GateKind.enum.granted);
    for (const res of await refusedFor(ctx, store.saved()!, form)) expect(res.statusCode).toBe(303);
    expect((await stored(ctx)).actions).toBe(1);
  });

  it('the owner without sign-in: there is no page', async () => {
    const ctx = await createApp({ auth: undefined });

    const read = await open(ctx, {});
    const write = await submit(
      ctx,
      { host: LOOPBACK_HOST, 'content-type': 'application/x-www-form-urlencoded' },
      { account: OWNER_PRINCIPAL.userId, password: PASSWORD, upTo: '1' },
    );

    expect([read.statusCode, write.statusCode]).toEqual([404, 404]);
  });

  it('any tool or /api route: none removes history', async () => {
    const { ctx } = await signedIn();
    const gate = async () => ({ kind: GateKind.enum.granted, principal: OWNER_PRINCIPAL });
    const { client, close } = await connectInProcess(buildMcpServer(ctx.runtime, ctx.version, { gate }));

    const { tools } = await client.listTools();
    const routes = await registeredRoutes(ctx);
    await close();

    expect(tools.map((tool) => tool.name).filter((name) => /histor|_changes|clear/.test(name))).toEqual([
      'list_changes',
    ]);
    const historyRoutes = routes.filter(({ url }) => /\/api\/changes|histor/.test(url) && url !== '/api/changes');
    expect(historyRoutes.map(({ url }) => url)).toEqual(historyRoutes.map(() => PAGE));
    expect(routes.filter(({ url, method }) => url === '/api/changes' && !['GET', 'HEAD'].includes(method))).toEqual([]);
  });
});
