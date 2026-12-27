import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SIGN_OUT_TEXT } from '../../../src/diplomat/http/sign-out-page.js';
import { escapeHtml } from '../../../src/diplomat/http/auth-pages.js';
import { Locale } from '../../../src/models/locale.js';
import type { AppContext } from '../app-builder.js';
import { claimOwner, FORM_HEADERS, LOOPBACK_HOST, LOOPBACK_ORIGIN, setCookieOf, useAuthApp } from './helpers.js';

const createApp = useAuthApp();

const signOut = (ctx: AppContext, cookie: string, headers: Record<string, string> = {}) =>
  ctx.app.inject({
    method: 'POST',
    url: '/ui/logout',
    headers: { ...FORM_HEADERS, cookie, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN, ...headers },
    payload: '',
  });

// The delete then changes no row, so the engine gives up after its retries: the sign-out's expected failure.
const keepSessions = (ctx: AppContext) =>
  ctx.db.run(sql`CREATE TRIGGER keep_sessions BEFORE DELETE ON sessions BEGIN SELECT RAISE(IGNORE); END`);

const stuckSession = async () => {
  const ctx = await createApp();
  const cookie = await claimOwner(ctx);
  await keepSessions(ctx);
  return { ctx, cookie };
};

const sessionWorks = async (ctx: AppContext, cookie: string) =>
  (await ctx.app.inject({ method: 'GET', url: '/api/accounts', headers: { cookie, host: LOOPBACK_HOST } }))
    .statusCode === 200;

describe('POST /ui/logout', () => {
  it('clears the cookie and goes to the login page', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);

    const res = await signOut(ctx, cookie);

    expect(res.statusCode).toBe(303);
    expect(res.headers['location']).toBe('/ui/login');
    expect(setCookieOf(res)).toContain('Max-Age=0');
    expect(await sessionWorks(ctx, cookie)).toBe(false);
  });

  it('answers a page with a retry when the session cannot be deleted, and keeps the cookie', async () => {
    const { ctx, cookie } = await stuckSession();

    const res = await signOut(ctx, cookie);

    expect(res.statusCode).toBe(409);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.body).toContain(escapeHtml(SIGN_OUT_TEXT.en.message));
    expect(res.body).toMatch(/<form class="auth-form" method="post" action="\/ui\/logout">/);
    expect(res.body).toContain('href="/ui"');
    expect(res.body).not.toContain('<script');
    expect(await sessionWorks(ctx, cookie)).toBe(true);
  });

  it('signs out when tried again', async () => {
    const { ctx, cookie } = await stuckSession();
    await signOut(ctx, cookie);
    await ctx.db.run(sql`DROP TRIGGER keep_sessions`);

    const res = await signOut(ctx, cookie);

    expect(res.statusCode).toBe(303);
    expect(await sessionWorks(ctx, cookie)).toBe(false);
  });

  it.each([Locale.enum.pt, Locale.enum.es])('translates every word of the failure page into %s', (locale) => {
    const english = Object.values(SIGN_OUT_TEXT.en);
    expect(Object.values(SIGN_OUT_TEXT[locale]).filter((text) => english.includes(text))).toEqual([]);
  });

  it.each([
    ['en-GB,en;q=0.9', Locale.enum.en],
    ['pt-BR,pt;q=0.9', Locale.enum.pt],
    ['es-AR', Locale.enum.es],
  ])('writes the failure page in the language of %s', async (header, locale) => {
    const { ctx, cookie } = await stuckSession();

    const res = await signOut(ctx, cookie, { 'accept-language': header });

    expect(res.body).toContain(`<html lang="${locale}">`);
    Object.values(SIGN_OUT_TEXT[locale]).forEach((text) => expect(res.body).toContain(escapeHtml(text)));
  });
});
