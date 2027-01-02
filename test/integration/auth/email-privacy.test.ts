import { sql } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { httpLoggerOptions } from '../../../src/composition/http-surface.js';
import { EMAIL_PATH, emailPathFor, LOGIN_PATH } from '../../../src/diplomat/http/auth-paths.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import type { HistoryPage } from '../../../src/models/history.js';
import type { AppContext } from '../app-builder.js';
import { callTool, type Actor } from '../tenancy/world.js';
import {
  bearer,
  browserHeaders,
  claimOwner,
  EMAIL,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  mintToken,
  PASSWORD,
  useAuthApp,
} from './helpers.js';
import { useOldUsername } from './user-helpers.js';

const createApp = useAuthApp();

const changeFromTheBrowser = async (ctx: AppContext, cookie: string, tag: string) => {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/tags',
    headers: { host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN, cookie },
    payload: { name: tag },
  });
  if (res.statusCode !== 200 && res.statusCode !== 201) throw new Error(res.body);
};

const changesBothWays = async (ctx: AppContext, token: string, args: Record<string, string> = {}) => {
  const rest = await ctx.app.inject({
    method: 'GET',
    url: `/api/changes?${new URLSearchParams(args)}`,
    headers: { host: LOOPBACK_HOST, ...bearer(token) },
  });
  const tool = await callTool(ctx.app, { token } as Actor, 'list_changes', args);
  expect(rest.statusCode).toBe(200);
  expect(tool.failed).toBe(false);
  return { pages: [rest.json() as HistoryPage, tool.payload as HistoryPage], text: rest.body + tool.text };
};

const nameStored = (ctx: AppContext, actionId: string, name: string) =>
  ctx.db.run(sql`UPDATE history_actions SET caller_name = ${name} WHERE id = ${actionId}`);

const browserWorld = async () => {
  const ctx = await createApp();
  const cookie = await claimOwner(ctx);
  const { token } = await mintToken(ctx, cookie);
  return { ctx, cookie, token };
};

describe('the change history', () => {
  it('holds no e-mail in any answer after a change in the browser', async () => {
    const { ctx, cookie, token } = await browserWorld();
    await changeFromTheBrowser(ctx, cookie, 'from-browser');

    const { pages, text } = await changesBothWays(ctx, token);

    expect(text.toLowerCase()).not.toContain(EMAIL);
    for (const page of pages) expect(page.items[0]?.caller).toEqual({ via: 'session' });
    const stored = await ctx.db.all<{ caller_name: string | null }>(
      sql`SELECT caller_name FROM history_actions WHERE via = 'session'`,
    );
    expect(stored).toEqual([{ caller_name: null }]);
  });

  it('keeps an older username, leaves out an older e-mail, and still filters by who', async () => {
    const { ctx, cookie, token } = await browserWorld();
    await changeFromTheBrowser(ctx, cookie, 'by-username');
    await changeFromTheBrowser(ctx, cookie, 'by-email');
    await changeFromTheBrowser(ctx, cookie, 'unnamed');
    const [, byEmailAction, byNameAction] = (await changesBothWays(ctx, token)).pages[0]!.items;
    await nameStored(ctx, byNameAction!.id, 'ana');
    await nameStored(ctx, byEmailAction!.id, 'ana@example.com');

    const all = await changesBothWays(ctx, token, { via: 'session' });
    const byName = await changesBothWays(ctx, token, { who: 'ana' });
    const byEmail = await changesBothWays(ctx, token, { who: 'ana@example.com' });

    expect(all.text).not.toContain('ana@example.com');
    for (const page of all.pages) {
      expect(page.items).toHaveLength(3);
      expect(page.callers?.filter((caller) => caller.via === 'session')).toEqual([
        { via: 'session' },
        { via: 'session', name: 'ana' },
      ]);
    }
    for (const page of byName.pages) expect(page.items.map((item) => item.caller.name)).toEqual(['ana']);
    for (const page of byEmail.pages) {
      expect(page.items).toEqual([]);
      expect(page.hint).toContain('carry no name');
      expect(page.callers).toContainEqual({ via: 'session' });
    }
    for (const page of [...all.pages, ...byName.pages]) expect(page.hint).toBeUndefined();
    expect(byEmail.text).not.toContain('ana@example.com');
  });
});

describe('a token whose name looks like an e-mail', () => {
  it('is still named in the history and filters by that name', async () => {
    const { ctx, cookie, token } = await browserWorld();
    const name = 'bot@example.com';
    const { token: named } = await mintToken(ctx, cookie, { name });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/tags',
      headers: { host: LOOPBACK_HOST, ...bearer(named) },
      payload: { name: 'from-token' },
    });
    expect(created.statusCode).toBe(201);

    const { pages } = await changesBothWays(ctx, token, { who: name });

    for (const page of pages) expect(page.items.map((item) => item.caller)).toEqual([{ via: 'token', name }]);
  });
});

describe('the server log', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  const logged = async (ctx: AppContext) => {
    const lines: string[] = [];
    const options = httpLoggerOptions(true);
    if (!options) throw new Error('logging is off');
    const app = Fastify({ logger: { ...options, stream: { write: (line: string) => void lines.push(line) } } });
    ctx.registerOn(app);
    apps.push(app);
    await app.ready();
    return { app, log: () => lines.join('') };
  };

  const browserPost = (app: FastifyInstance, cookie: string, url: string, fields: Record<string, string>) =>
    app.inject({ method: 'POST', url, headers: browserHeaders(cookie), payload: formBody(fields) });

  it('holds no e-mail through a sign-in, the switch and a change', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    await useOldUsername(ctx, EMAIL, 'ana');
    const { app, log } = await logged(ctx);

    const account = OWNER_USER_ID;
    const answers = [
      await browserPost(app, '', '/ui/login', { username: 'ana', password: PASSWORD }),
      await app.inject({ method: 'GET', url: '/ui', headers: { host: LOOPBACK_HOST, cookie } }),
      await browserPost(app, cookie, EMAIL_PATH, { account, email: 'ana@example.com', next: '/ui' }),
      await browserPost(app, cookie, EMAIL_PATH, { account, email: 'new@example.com', password: PASSWORD }),
      await browserPost(app, '', '/ui/login', { username: 'new@example.com', password: PASSWORD }),
    ];

    expect(answers.map((res) => res.statusCode)).toEqual([303, 303, 303, 200, 303]);
    for (const res of answers) expect(String(res.headers.location ?? '')).not.toMatch(/@|%40/i);
    expect(log()).toContain('request completed');
    expect(log()).not.toMatch(/@example\.com|%40example/i);
  });

  it('holds no e-mail typed as a filter of the history, also on the way through the sign-in page', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const { app, log } = await logged(ctx);
    const get = (url: string, session: string) =>
      app.inject({ method: 'GET', url, headers: { host: LOOPBACK_HOST, cookie: session } });
    const activity = '/ui/activity?who=ana%40example.com';

    const read = await get('/api/changes?who=ana%40example.com', cookie);
    const held = await get(activity, '');
    const signIn = await get(String(held.headers.location), '');

    expect([read, held, signIn].map((res) => res.statusCode)).toEqual([200, 303, 200]);
    expect(String(held.headers.location)).toContain('example.com');
    expect(log()).toContain('/api/changes?who=');
    expect(log()).not.toMatch(/example\.com/i);
  });

  it('holds no connect code carried through the held redirect, the add form and the sign-in page', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    await useOldUsername(ctx, EMAIL, 'ana');
    const { app, log } = await logged(ctx);
    const get = (url: string, session: string) =>
      app.inject({ method: 'GET', url, headers: { host: LOOPBACK_HOST, cookie: session } });
    const connect = '/ui/connect?code=ABCD-EFGH';
    const action = emailPathFor(connect);
    const fields = { account: OWNER_USER_ID, email: 'ana@example.com', next: connect };

    const held = await get(connect, cookie);
    const form = await get(String(held.headers.location), cookie);
    const lost = await browserPost(app, '', action, fields);
    const signIn = await get(String(lost.headers.location), '');
    const nested = await get(`${LOGIN_PATH}?next=${encodeURIComponent(action)}`, '');
    const saved = await browserPost(app, cookie, action, fields);

    expect([held, form, lost, signIn, nested, saved].map((res) => res.statusCode)).toEqual([
      303, 200, 303, 200, 200, 303,
    ]);
    expect(saved.headers.location).toBe(connect);
    expect(log()).toContain(`${EMAIL_PATH}?next=`);
    expect(log()).toContain(`${LOGIN_PATH}?next=`);
    expect(log()).not.toContain('ABCD');
  });

  it('holds no e-mail when the database fails during a sign-in', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const { app, log } = await logged(ctx);
    await ctx.db.run(sql`ALTER TABLE users RENAME COLUMN role TO renamed_role`);

    const res = await browserPost(app, '', '/ui/login', { username: EMAIL, password: PASSWORD });

    expect(res.statusCode).toBe(500);
    expect(log()).toContain('Failed query');
    expect(log()).not.toContain(EMAIL);
  });

  it('holds no e-mail when the database fails while one is saved', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const { app, log } = await logged(ctx);
    await ctx.db.run(sql`CREATE TRIGGER broken BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'broken'); END`);

    const fields = { account: OWNER_USER_ID, email: 'new@example.com', password: PASSWORD };
    const res = await browserPost(app, cookie, EMAIL_PATH, fields);

    expect(res.statusCode).toBe(500);
    expect(log()).toContain('broken');
    expect(log()).not.toMatch(/@example\.com/i);
  });
});
