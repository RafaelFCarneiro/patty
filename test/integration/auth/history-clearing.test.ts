import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { GateKind } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { OWNER_PRINCIPAL } from '../../../src/models/auth/principal.js';
import type { AppContext } from '../app-builder.js';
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

/** `/ui/access/history`: the one way to remove the change history. */

const createApp = useAuthApp();

const PAGE = '/ui/access/history';
const UP_TO = /name="upTo" value="([^"]+)"/;

const signedIn = async () => {
  const ctx = await createApp();
  return { ctx, cookie: await claimOwner(ctx) };
};

/** A change the person makes in the browser. */
const record = async (ctx: AppContext, cookie: string, name: string) => {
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

/** The form of the page as it is now, filled in and sent. */
const formOf = async (ctx: AppContext, cookie: string, password = PASSWORD) => {
  const upTo = UP_TO.exec((await open(ctx, { cookie })).body)?.[1];
  if (!upTo) throw new Error('the page holds no form');
  return { upTo, password };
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
    await record(ctx, cookie, 'one');
    const first = await open(ctx, { cookie });
    ctx.setClock(() => new Date('2026-12-02T12:00:00.000Z'));
    await record(ctx, cookie, 'two');

    const res = await open(ctx, { cookie });

    expect(first.body).toContain('1 action will be removed, recorded on 2026-12-01.');
    expect(res.body).toContain('2 actions will be removed, recorded since 2026-12-01.');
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
    await record(ctx, cookie, 'one');
    await record(ctx, cookie, 'two');

    const res = await submit(ctx, browserHeaders(cookie), await formOf(ctx, cookie));

    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(PAGE);
    expect(await stored(ctx)).toEqual({ actions: 0, changes: 0 });
    expect((await open(ctx, { cookie })).body).toContain('There is no history to clear.');
  });

  it('keeps what was recorded after the page was opened, and a second submit removes nothing more', async () => {
    const { ctx, cookie } = await signedIn();
    ctx.setClock(() => new Date('2026-12-02T12:00:00.000Z'));
    await record(ctx, cookie, 'counted');
    const form = await formOf(ctx, cookie);
    // Recorded later, although its call started earlier: it was not counted.
    ctx.setClock(() => new Date('2026-12-01T12:00:00.000Z'));
    await record(ctx, cookie, 'later');

    const first = await submit(ctx, browserHeaders(cookie), form);
    const second = await submit(ctx, browserHeaders(cookie), form);

    expect([first.statusCode, second.statusCode]).toEqual([303, 303]);
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
  });

  it('refuses a wrong password and removes nothing', async () => {
    const { ctx, cookie } = await signedIn();
    await record(ctx, cookie, 'one');

    const res = await submit(ctx, browserHeaders(cookie), await formOf(ctx, cookie, 'not the password'));

    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('That password is not right. Nothing was removed.');
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
  });

  it('refuses even the right password once the attempts are spent', async () => {
    const { ctx, cookie } = await signedIn();
    await record(ctx, cookie, 'one');
    const wrong = await formOf(ctx, cookie, 'not the password');
    for (let n = 0; n < 5; n += 1) await submit(ctx, browserHeaders(cookie), wrong);

    const res = await submit(ctx, browserHeaders(cookie), { ...wrong, password: PASSWORD });

    expect(res.statusCode).toBe(429);
    expect(res.body).toContain('Too many attempts.');
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
  });

  it('refuses a form without its fields, and a submit from another origin', async () => {
    const { ctx, cookie } = await signedIn();
    await record(ctx, cookie, 'one');
    const form = await formOf(ctx, cookie);

    const empty = await submit(ctx, browserHeaders(cookie), {});
    const foreign = await submit(ctx, { ...browserHeaders(cookie), origin: 'http://evil.example' }, form);

    expect(empty.statusCode).toBe(422);
    expect(foreign.statusCode).toBe(403);
    expect(await stored(ctx)).toEqual({ actions: 1, changes: 1 });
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
    await record(ctx, cookie, 'one');
    const form = await formOf(ctx, cookie);
    const { token } = await mintToken(ctx, cookie);

    for (const res of await refusedFor(ctx, token, form)) expect(res.statusCode).toBe(303);
    expect((await stored(ctx)).actions).toBe(1);
  });

  it('a stdio sign-in', async () => {
    const { ctx, cookie } = await signedIn();
    await record(ctx, cookie, 'one');
    const form = await formOf(ctx, cookie);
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
      { password: PASSWORD, upTo: 'x' },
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
