import { describe, expect, it } from 'vitest';
import { bindAuthRunEffects } from '../../../src/composition/auth.js';
import { inviteUser } from '../../../src/controllers/auth/users.js';
import { SETUP_PATH } from '../../../src/diplomat/http/auth-paths.js';
import { EMAIL_TEXT, type EmailTextKey } from '../../../src/diplomat/http/email-text.js';
import { EMAIL_EXAMPLE, EMAIL_MAX_LENGTH } from '../../../src/models/auth/password.js';
import { UserRole } from '../../../src/models/auth/owner.js';
import { ActorKind } from '../../../src/models/auth/users.js';
import { Locale } from '../../../src/models/locale.js';
import type { AppContext } from '../app-builder.js';
import { callTool, type Actor } from '../tenancy/world.js';
import {
  authDepsOf,
  claimOwner,
  codeFrom,
  FORM_HEADERS,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  mintToken,
  PASSWORD,
  useAuthApp,
} from './helpers.js';
import { mustInvite, saveEmail } from './user-helpers.js';

const createApp = useAuthApp();

const errorIn = (body: string): string => /class="auth-error"[^>]*>([^<]*)</.exec(body)?.[1] ?? '';

const REFUSED: Array<[EmailTextKey, string]> = [
  ['invalidEmail', 'ana@example'],
  ['emailCharacters', 'aná@example.com'],
  ['emailCharacters', 'ana@xn--exmple-cua.com'],
  ['emailCharacters', 'a#b@example.com'],
];

const TOO_LONG = `${'a'.repeat(250)}@example.com`;
const inEveryLanguage = Locale.options.flatMap((locale) =>
  REFUSED.map(([key, email]) => [locale, key, email] as const),
);

const NEXT_STEP: Readonly<Record<Locale, string>> = { en: 'Use another one.', pt: 'Use outro.', es: 'Usa otro.' };

const PASSWORD_STEP: Readonly<Record<Locale, string>> = {
  en: 'Enter the password you sign in with.',
  pt: 'Informe a senha que você usa para entrar.',
  es: 'Introduce la contraseña con la que inicias sesión.',
};

const signedIn = async (locale: Locale) => {
  const ctx = await createApp();
  const cookie = await claimOwner(ctx);
  const { token } = await mintToken(ctx, cookie);
  await callTool(ctx.app, { token } as Actor, 'set_locale', { locale, source: 'explicit' });
  return { ctx, cookie };
};

const setUp = (ctx: AppContext, username: string, locale: Locale) =>
  ctx.app.inject({
    method: 'POST',
    url: SETUP_PATH,
    headers: { ...FORM_HEADERS, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN, 'accept-language': locale },
    payload: formBody({ code: codeFrom(ctx.announced), username, password: PASSWORD, passwordConfirm: PASSWORD }),
  });

describe('what the e-mail page says about a refusal', () => {
  it.each(inEveryLanguage)('%s: %s for %j, with the format', async (locale, key, email) => {
    const { ctx, cookie } = await signedIn(locale);

    const res = await saveEmail(ctx, cookie, { email, password: PASSWORD });

    expect([res.statusCode, errorIn(res.body)]).toEqual([422, EMAIL_TEXT[locale][key]]);
    expect(errorIn(res.body)).toContain(EMAIL_EXAMPLE);
  });

  it.each(Locale.options)('%s: an address too long says how long one may be', async (locale) => {
    const { ctx, cookie } = await signedIn(locale);

    const res = await saveEmail(ctx, cookie, { email: TOO_LONG, password: PASSWORD });

    expect([res.statusCode, errorIn(res.body)]).toEqual([422, EMAIL_TEXT[locale].emailTooLong]);
    expect(errorIn(res.body)).toContain(String(EMAIL_MAX_LENGTH));
  });

  it.each(Locale.options)('%s: an e-mail already in use asks for another one', async (locale) => {
    const { ctx, cookie } = await signedIn(locale);
    await mustInvite(ctx, cookie, { username: 'ana@example.com' });

    const res = await saveEmail(ctx, cookie, { email: 'ana@example.com', password: PASSWORD });

    expect([res.statusCode, errorIn(res.body)]).toEqual([409, EMAIL_TEXT[locale].emailTaken]);
    expect(errorIn(res.body)).toContain(NEXT_STEP[locale]);
  });

  it.each(Locale.options)('%s: a wrong password says which password is asked', async (locale) => {
    const { ctx, cookie } = await signedIn(locale);

    const res = await saveEmail(ctx, cookie, { email: 'new@example.com', password: 'not my password' });

    expect([res.statusCode, errorIn(res.body)]).toEqual([403, EMAIL_TEXT[locale].invalidPassword]);
    expect(errorIn(res.body)).toContain(PASSWORD_STEP[locale]);
  });
});

describe('what setup says about a refused e-mail', () => {
  it.each(inEveryLanguage)('%s: %s for %j, with the format', async (locale, key, email) => {
    const ctx = await createApp();

    const res = await setUp(ctx, email, locale);

    expect([res.statusCode, errorIn(res.body)]).toEqual([422, EMAIL_TEXT[locale][key]]);
  });

  it.each(Locale.options)('%s: an address too long, or already in use', async (locale) => {
    const ctx = await createApp();
    const person = { username: 'ana@example.com', role: UserRole.enum.member };
    const run = bindAuthRunEffects(ctx.authRunEffects);
    await run(() => inviteUser(authDepsOf(ctx), { kind: ActorKind.enum.terminal }, person));

    const [tooLong, taken] = [await setUp(ctx, TOO_LONG, locale), await setUp(ctx, 'ana@example.com', locale)];

    expect([tooLong.statusCode, errorIn(tooLong.body)]).toEqual([422, EMAIL_TEXT[locale].emailTooLong]);
    expect([taken.statusCode, errorIn(taken.body)]).toEqual([409, EMAIL_TEXT[locale].emailTaken]);
  });
});
