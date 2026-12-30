import { sql } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { httpLoggerOptions } from '../../../src/composition/http-surface.js';
import { EMAIL_PATH } from '../../../src/diplomat/http/auth-paths.js';
import type { HistoryPage } from '../../../src/models/history.js';
import type { AppContext } from '../app-builder.js';
import { callTool, type Actor } from '../tenancy/world.js';
import {
  bearer,
  browserHeaders,
  claimOwner,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  mintToken,
  PASSWORD,
  useAuthApp,
  USERNAME,
} from './helpers.js';
import { useOldUsername } from './user-helpers.js';

/** An e-mail is personal data: nothing an AI reads and no log line holds it. */

const createApp = useAuthApp();

const EMAIL = USERNAME.toLowerCase();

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
    for (const page of byEmail.pages) expect(page.items).toEqual([]);
  });
});

describe('the server log', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  /** The whole surface under the real logger options, with its lines captured instead of printed. */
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

    await browserPost(app, '', '/ui/login', { username: 'ana', password: PASSWORD });
    await app.inject({ method: 'GET', url: '/ui', headers: { host: LOOPBACK_HOST, cookie } });
    await browserPost(app, cookie, EMAIL_PATH, { email: 'ana@example.com', next: '/ui' });
    await browserPost(app, cookie, EMAIL_PATH, { email: 'new@example.com', password: PASSWORD });
    await browserPost(app, '', '/ui/login', { username: 'new@example.com', password: PASSWORD });

    expect(log()).toContain('request completed');
    expect(log()).not.toMatch(/@example\.com|%40example/i);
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

    const res = await browserPost(app, cookie, EMAIL_PATH, { email: 'new@example.com', password: PASSWORD });

    expect(res.statusCode).toBe(500);
    expect(log()).toContain('broken');
    expect(log()).not.toMatch(/@example\.com/i);
  });
});
