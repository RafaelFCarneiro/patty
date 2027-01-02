import { describe, expect, it } from 'vitest';
import { EMAIL_PATH, HISTORY_CLEARING_PATH, SETUP_PATH, TOKENS_PATH } from '../../../src/diplomat/http/auth-paths.js';
import { EMAIL_TEXT } from '../../../src/diplomat/http/email-text.js';
import { HISTORY_TEXT } from '../../../src/diplomat/http/history-text.js';
import { setupMessage } from '../../../src/diplomat/http/setup-pages.js';
import { AUTH_MESSAGES } from '../../../src/models/auth/message.js';
import { PASSWORD_MAX_LENGTH } from '../../../src/models/auth/password.js';
import { Locale } from '../../../src/models/locale.js';
import type { AppContext } from '../app-builder.js';
import { callTool, type Actor } from '../tenancy/world.js';
import {
  claimOwner,
  codeFrom,
  FORM_HEADERS,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  mintToken,
  PASSWORD,
  useAuthApp,
  USERNAME,
} from './helpers.js';
import { addUser, claim, get, loginAs, mustInvite, post, saveEmail, USERS_URL, userRows } from './user-helpers.js';

const createApp = useAuthApp();

const TOO_LONG = 'x'.repeat(PASSWORD_MAX_LENGTH + 1);
const LIMIT = String(PASSWORD_MAX_LENGTH);

const errorIn = (body: string): string => /class="auth-error"[^>]*>([^<]*)</.exec(body)?.[1] ?? '';

const signedIn = async () => {
  const ctx = await createApp();
  const cookie = await claimOwner(ctx);
  return { ctx, cookie };
};

const speak = async (ctx: AppContext, cookie: string, locale: Locale) => {
  const { token } = await mintToken(ctx, cookie);
  await callTool(ctx.app, { token } as Actor, 'set_locale', { locale, source: 'explicit' });
};

const setUp = (
  ctx: AppContext,
  password: string,
  headers: Record<string, string> = {},
  passwordConfirm: string = password,
) =>
  ctx.app.inject({
    method: 'POST',
    url: SETUP_PATH,
    headers: { ...FORM_HEADERS, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN, ...headers },
    payload: formBody({ code: codeFrom(ctx.announced), username: USERNAME, password, passwordConfirm }),
  });

describe('the longest password, in characters that take the most room in a form', () => {
  const LONGEST = '漢'.repeat(PASSWORD_MAX_LENGTH);

  it('is accepted at setup and then signs in', async () => {
    const ctx = await createApp();

    expect((await setUp(ctx, LONGEST)).statusCode).toBe(303);
    expect((await loginAs(ctx, USERNAME, LONGEST)).statusCode).toBe(303);
  });
});

describe('a password longer than any password can be', () => {
  it.each(Locale.options)('is named as what is wrong on the e-mail page, not the e-mail (%s)', async (locale) => {
    const { ctx, cookie } = await signedIn();
    await speak(ctx, cookie, locale);

    const res = await saveEmail(ctx, cookie, { email: 'new@example.com', password: TOO_LONG });

    expect([res.statusCode, errorIn(res.body)]).toEqual([422, EMAIL_TEXT[locale].passwordTooLong]);
    expect(EMAIL_TEXT[locale].passwordTooLong).toContain(LIMIT);
  });

  it('still names the e-mail when that is wrong', async () => {
    const { ctx, cookie } = await signedIn();

    const res = await saveEmail(ctx, cookie, { email: 'ana@example', password: TOO_LONG });

    expect(errorIn(res.body)).toBe(EMAIL_TEXT.en.invalidEmail);
  });

  it.each(Locale.options)('is named on the page that clears the history (%s)', async (locale) => {
    const { ctx, cookie } = await signedIn();
    await speak(ctx, cookie, locale);
    const [, account = ''] = /name="account" value="([^"]+)"/.exec((await get(ctx, cookie, EMAIL_PATH)).body) ?? [];

    const res = await post(ctx, cookie, HISTORY_CLEARING_PATH, { account, upTo: '1', password: TOO_LONG });

    expect([res.statusCode, errorIn(res.body)]).toEqual([422, HISTORY_TEXT[locale].passwordTooLong]);
  });

  it.each(Locale.options)('is not called too short at setup (%s)', async (locale) => {
    const ctx = await createApp();

    const res = await setUp(ctx, TOO_LONG, { 'accept-language': locale });

    expect([res.statusCode, errorIn(res.body)]).toEqual([422, setupMessage(locale, 'passwordTooLong')]);
    expect(errorIn(res.body)).toContain(LIMIT);
  });

  it.each(Locale.options)(
    'is only a mismatch at setup when just the repeated one is that long (%s)',
    async (locale) => {
      const ctx = await createApp();

      const res = await setUp(ctx, PASSWORD, { 'accept-language': locale }, TOO_LONG);

      expect([res.statusCode, errorIn(res.body)]).toEqual([422, setupMessage(locale, 'passwordsDiffer')]);
    },
  );

  it('is named when claiming an invite, which stays usable', async () => {
    const { ctx, cookie } = await signedIn();
    const code = await mustInvite(ctx, cookie, { username: 'ana@example.com' });

    const res = await claim(ctx, code, TOO_LONG);

    expect([res.statusCode, errorIn(res.body)]).toEqual([
      422,
      `password must be at most ${LIMIT} characters; choose a shorter one`,
    ]);
    expect((await claim(ctx, code)).statusCode).toBe(303);
  });

  it('is named on the token form and on every user action', async () => {
    const { ctx, cookie } = await signedIn();
    const { userId } = await addUser(ctx, cookie, 'ana@example.com');
    const forms: Array<[string, Record<string, string>]> = [
      [TOKENS_PATH, { name: 'x', access: 'read', expiry: '30' }],
      [USERS_URL, { username: 'bruno@example.com', role: 'member' }],
      [`${USERS_URL}/${userId}/reissue`, {}],
      [`${USERS_URL}/${userId}/disable`, {}],
      [`${USERS_URL}/${userId}/enable`, {}],
      [`${USERS_URL}/${userId}/role`, { role: 'admin' }],
      [`${USERS_URL}/sign-in-cap`, { maxSignInDuration: '24h' }],
    ];

    const answers = await Promise.all(
      forms.map(([url, fields]) => post(ctx, cookie, url, { ...fields, password: TOO_LONG })),
    );

    expect(answers.map((res) => [res.statusCode, errorIn(res.body)])).toEqual(
      forms.map(() => [422, AUTH_MESSAGES.passwordTooLong]),
    );
    expect(await userRows(ctx)).toHaveLength(2);
  });
});
