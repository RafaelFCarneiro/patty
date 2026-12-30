import { describe, expect, it } from 'vitest';
import {
  EMAIL_EXEMPT_ROUTES,
  EMAIL_PATH,
  PUBLIC_ROUTES,
  UI_EVENTS_PATH,
} from '../../../src/diplomat/http/auth-paths.js';
import { EMAIL_TEXT } from '../../../src/diplomat/http/email-text.js';
import { AUTH_MESSAGES } from '../../../src/models/auth/message.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import { Locale } from '../../../src/models/locale.js';
import type { AppContext } from '../app-builder.js';
import { callTool, type Actor } from '../tenancy/world.js';
import {
  bearer,
  claimOwner,
  codeFrom,
  concreteUrl,
  FORM_HEADERS,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  mintToken,
  movableClock,
  PASSWORD,
  registeredRoutes,
  sessionCookieOf,
  stdioSessionFor,
  useAuthApp,
  userCodeIn,
  USERNAME,
} from './helpers.js';
import {
  addUser,
  claim,
  countRows,
  get,
  invite,
  loginAs,
  post,
  USERS_URL,
  userRow,
  userRows,
  useOldUsername,
} from './user-helpers.js';

const createApp = useAuthApp();

const EMAIL = USERNAME.toLowerCase();
const OLD = 'ana';
const DAY_MS = 24 * 60 * 60 * 1000;
const text = EMAIL_TEXT[Locale.enum.en];
const emailRedirect = (next: string): string => `${EMAIL_PATH}?next=${encodeURIComponent(next)}`;

const signIn = async (ctx: AppContext, username: string): Promise<string> => {
  const cookie = sessionCookieOf(await loginAs(ctx, username, PASSWORD));
  if (!cookie) throw new Error(`${username} could not sign in`);
  return cookie;
};

/** An instance claimed by an earlier version: the owner signs in as `ana`. */
const oldInstance = async () => {
  const ctx = await createApp();
  const before = await claimOwner(ctx);
  await useOldUsername(ctx, EMAIL, OLD);
  return { ctx, before };
};

const saveEmail = (ctx: AppContext, cookie: string, fields: Record<string, string>) =>
  post(ctx, cookie, EMAIL_PATH, fields);

describe('a login made with a username', () => {
  it('signs in with it once, is asked for an e-mail, and from then on only the e-mail signs in', async () => {
    const { ctx } = await oldInstance();
    const cookie = await signIn(ctx, OLD);

    const held = await get(ctx, cookie, '/ui/budget?month=3');
    expect(held.statusCode).toBe(303);
    expect(held.headers.location).toBe(emailRedirect('/ui/budget?month=3'));

    const asked = await get(ctx, cookie, String(held.headers.location));
    expect(asked.statusCode).toBe(200);
    expect(asked.body).toContain(text.addHeading);
    expect(asked.body).toContain(`“${OLD}”`);
    expect(asked.body).toContain('name="next" value="/ui/budget?month=3"');
    expect(asked.body).not.toContain('type="password"');

    const saved = await saveEmail(ctx, cookie, { email: ' Ana@Example.COM ', next: '/ui/budget?month=3' });
    expect(saved.statusCode).toBe(303);
    expect(saved.headers.location).toBe('/ui/budget?month=3');
    expect((await get(ctx, cookie, '/ui/budget?month=3')).statusCode).toBe(200);
    expect((await userRow(ctx, 'ana@example.com'))?.id).toBe(OWNER_USER_ID);

    expect((await loginAs(ctx, 'ana@example.com', PASSWORD)).statusCode).toBe(303);
    expect((await loginAs(ctx, 'ANA@EXAMPLE.COM', PASSWORD)).statusCode).toBe(303);
    const refused = await loginAs(ctx, OLD, PASSWORD);
    expect(refused.statusCode).toBe(401);
    expect(refused.body).toContain(AUTH_MESSAGES.invalidCredentials);
  });

  it('keeps working for someone who does not come back for months', async () => {
    const clock = movableClock();
    const ctx = await createApp();
    await claimOwner(ctx);
    await useOldUsername(ctx, EMAIL, OLD);
    clock.advance(200 * DAY_MS);
    ctx.setClock(clock.now);

    const cookie = await signIn(ctx, OLD);
    expect((await get(ctx, cookie, '/ui')).headers.location).toBe(emailRedirect('/ui'));
  });

  it('keeps every session, token and connected AI client through the switch', async () => {
    const ctx = await createApp();
    const browser = await claimOwner(ctx);
    const { session } = stdioSessionFor(ctx);
    const connectCode = userCodeIn(await session.resolve());
    await post(ctx, browser, '/ui/connect', {
      code: connectCode,
      decision: 'approve',
      access: 'write',
      duration: '24h',
      password: PASSWORD,
    });
    expect((await session.resolve()).kind).toBe('granted');
    const { token } = await mintToken(ctx, browser);
    await useOldUsername(ctx, EMAIL, OLD);
    const other = await signIn(ctx, OLD);
    const sessions = await countRows(ctx, 'sessions', OWNER_USER_ID);
    const tokens = await countRows(ctx, 'access_tokens', OWNER_USER_ID);

    expect((await saveEmail(ctx, other, { email: EMAIL, next: '/ui' })).statusCode).toBe(303);

    expect(await countRows(ctx, 'sessions', OWNER_USER_ID)).toBe(sessions);
    expect(await countRows(ctx, 'access_tokens', OWNER_USER_ID)).toBe(tokens);
    expect((await get(ctx, browser, '/ui')).statusCode).toBe(200);
    expect((await session.resolve()).kind).toBe('granted');
    const status = await ctx.app.inject({
      method: 'GET',
      url: '/api/status',
      headers: { host: LOOPBACK_HOST, ...bearer(token) },
    });
    expect(status.statusCode).toBe(200);
  });

  it('returns to the connection a client asked for', async () => {
    const { ctx } = await oldInstance();
    const cookie = await signIn(ctx, OLD);
    const page = '/ui/connect?code=ABCD-EFGH';

    expect((await get(ctx, cookie, page)).headers.location).toBe(emailRedirect(page));
    const saved = await saveEmail(ctx, cookie, { email: EMAIL, next: page });

    expect(saved.headers.location).toBe(page);
    expect((await get(ctx, cookie, page)).headers.location).toBeUndefined();
  });

  it('is asked on EVERY page a person can open, a page added later included', async () => {
    const { ctx, before } = await oldInstance();
    const routes = await registeredRoutes(ctx);
    expect(routes.map(({ url }) => url)).toEqual(expect.arrayContaining([...EMAIL_EXEMPT_ROUTES, '/ui/connect']));
    const pages = routes.filter(
      ({ method, url }) =>
        ['GET', 'HEAD'].includes(method) &&
        /^\/ui(\/|$)/.test(url) &&
        !(PUBLIC_ROUTES[url]?.includes(method) ?? false) &&
        !EMAIL_EXEMPT_ROUTES.includes(url),
    );
    expect(pages.length).toBeGreaterThan(8);

    const open: string[] = [];
    for (const { method, url } of pages) {
      const res = await ctx.app.inject({
        method: method as 'GET',
        url: concreteUrl(url),
        headers: { host: LOOPBACK_HOST, cookie: before },
      });
      const held = res.statusCode === 303 && String(res.headers.location).startsWith(`${EMAIL_PATH}?next=`);
      if (!held) open.push(`${method} ${url} → ${res.statusCode}`);
    }
    expect(open).toEqual([]);
  });

  it('still loads what the e-mail page is made of', async () => {
    const { ctx, before } = await oldInstance();
    // The event stream never ends, so it cannot be injected.
    for (const url of EMAIL_EXEMPT_ROUTES.filter((route) => route !== UI_EVENTS_PATH)) {
      const res = await get(ctx, before, url);
      expect(String(res.headers.location ?? ''), url).not.toContain(EMAIL_PATH);
    }
  });

  it('holds no form post, API call or log out', async () => {
    const { ctx, before } = await oldInstance();
    const token = await post(ctx, before, '/ui/access/tokens', {
      password: PASSWORD,
      name: 'laptop',
      access: 'read',
      expiry: '30',
    });
    expect(token.statusCode).toBe(200);
    expect((await get(ctx, before, '/api/status')).statusCode).toBe(200);
    expect((await post(ctx, before, '/ui/logout', {})).statusCode).toBe(303);
    expect((await get(ctx, before, '/ui')).headers.location).toContain('/ui/login');
  });

  it('can switch after an invitation made before the update is opened', async () => {
    const ctx = await createApp();
    const admin = await claimOwner(ctx);
    const { code } = await invite(ctx, admin, { username: 'bruno@example.com' });
    await useOldUsername(ctx, 'bruno@example.com', 'bruno');

    const cookie = sessionCookieOf(await claim(ctx, code));

    expect((await get(ctx, cookie!, '/ui')).headers.location).toBe(emailRedirect('/ui'));
  });

  it('cannot take the e-mail of another person', async () => {
    const ctx = await createApp();
    const admin = await claimOwner(ctx);
    const { cookie } = await addUser(ctx, admin, 'bruno@example.com');
    await useOldUsername(ctx, 'bruno@example.com', 'bruno');

    const res = await saveEmail(ctx, cookie, { email: USERNAME, next: '/ui' });

    expect(res.statusCode).toBe(409);
    expect(res.body).toContain(text.emailTaken);
    expect(await userRow(ctx, 'bruno')).toBeDefined();
  });

  it('gives one e-mail to one person when two save it at the same moment', async () => {
    const ctx = await createApp();
    const admin = await claimOwner(ctx);
    const first = await addUser(ctx, admin, 'bruno@example.com');
    const second = await addUser(ctx, admin, 'carla@example.com');
    await useOldUsername(ctx, 'bruno@example.com', 'bruno');
    await useOldUsername(ctx, 'carla@example.com', 'carla');

    const answers = await Promise.all(
      [first, second].map(({ cookie }) => saveEmail(ctx, cookie, { email: 'same@example.com', next: '/ui' })),
    );

    expect(answers.map((res) => res.statusCode).sort()).toEqual([303, 409]);
    expect((await userRows(ctx)).filter((row) => row.username === 'same@example.com')).toHaveLength(1);
  });

  it('refuses what is not an e-mail, keeping the username', async () => {
    const { ctx, before } = await oldInstance();

    const res = await saveEmail(ctx, before, { email: 'ana', next: '/ui' });

    expect(res.statusCode).toBe(422);
    expect(res.body).toContain(text.invalidEmail);
    expect((await loginAs(ctx, OLD, PASSWORD)).statusCode).toBe(303);
  });
});

describe('a new login', () => {
  it('cannot be set up in the browser with a name that is not an e-mail', async () => {
    const ctx = await createApp();

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/ui/setup',
      headers: { ...FORM_HEADERS, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN },
      payload: formBody({
        code: codeFrom(ctx.announced),
        username: OLD,
        password: PASSWORD,
        passwordConfirm: PASSWORD,
      }),
    });

    expect(sessionCookieOf(res)).toBeUndefined();
    expect(res.statusCode).toBe(422);
    expect((await userRows(ctx)).map((row) => row.password_hash)).toEqual([null]);
  });

  it('cannot be invited with a name that is not an e-mail', async () => {
    const ctx = await createApp();
    const admin = await claimOwner(ctx);

    const res = await post(ctx, admin, USERS_URL, { username: 'bruno', role: 'member', password: PASSWORD });

    expect(res.statusCode).toBe(422);
    expect(await userRows(ctx)).toHaveLength(1);
  });
});

describe('changing the e-mail', () => {
  const NEW = 'new@example.com';

  it('shows the current one and needs the password', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);

    const page = await get(ctx, cookie, EMAIL_PATH);
    expect(page.body).toContain(EMAIL);
    expect(page.body).toContain('type="password"');
    const refused: Record<string, string>[] = [{ email: NEW }, { email: NEW, password: 'wrong wrong wrong' }];
    for (const fields of refused) {
      const res = await saveEmail(ctx, cookie, fields);
      expect(res.statusCode).toBe(403);
      expect(res.body).toContain(text.invalidPassword);
    }
    expect(await userRow(ctx, EMAIL)).toBeDefined();
  });

  it('saves it with the password, ends no session, and only the new one signs in', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const other = await signIn(ctx, USERNAME);

    const res = await saveEmail(ctx, cookie, { email: 'New@Example.com', password: PASSWORD });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(text.savedHeading);
    expect((await get(ctx, other, '/ui')).statusCode).toBe(200);
    expect((await loginAs(ctx, NEW, PASSWORD)).statusCode).toBe(303);
    expect((await loginAs(ctx, EMAIL, PASSWORD)).statusCode).toBe(401);
  });

  it('says an e-mail is taken only to someone who gave the right password', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    await addUser(ctx, cookie, 'bruno@example.com');

    const guess = await saveEmail(ctx, cookie, { email: 'bruno@example.com', password: 'wrong wrong wrong' });
    expect(guess.statusCode).toBe(403);
    expect(guess.body).not.toContain(text.emailTaken);

    const res = await saveEmail(ctx, cookie, { email: 'Bruno@example.com', password: PASSWORD });
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain(text.emailTaken);
  });

  it('limits password guesses, and saving the current e-mail does not reset the count', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const answers: number[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      answers.push((await saveEmail(ctx, cookie, { email: NEW, password: 'wrong wrong wrong' })).statusCode);
      if (!answers.includes(429)) await saveEmail(ctx, cookie, { email: EMAIL });
    }

    expect(answers).toContain(429);
    expect((await saveEmail(ctx, cookie, { email: NEW, password: PASSWORD })).statusCode).toBe(429);
  });

  it('takes the same e-mail sent again without asking for the password', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const version = (await userRow(ctx, EMAIL))?.version;

    const res = await saveEmail(ctx, cookie, { email: USERNAME });

    expect(res.statusCode).toBe(200);
    expect((await userRow(ctx, EMAIL))?.version).toBe(version);
  });

  it('is for a browser session alone: no token reaches it', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const { token } = await mintToken(ctx, cookie);

    const res = await ctx.app.inject({
      method: 'POST',
      url: EMAIL_PATH,
      headers: { ...FORM_HEADERS, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN, ...bearer(token) },
      payload: formBody({ email: NEW, password: PASSWORD }),
    });

    expect(res.statusCode).not.toBe(200);
    expect(await userRow(ctx, EMAIL)).toBeDefined();
  });

  it('answers in the person’s own language', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const { token } = await mintToken(ctx, cookie);
    const set = await callTool(ctx.app, { token } as Actor, 'set_locale', { locale: 'pt', source: 'explicit' });
    expect(set.failed).toBe(false);

    expect((await get(ctx, cookie, EMAIL_PATH)).body).toContain(EMAIL_TEXT.pt.changeHeading);
  });
});

describe('a failed sign-in', () => {
  it('answers the same for an unknown e-mail, a retired username and a wrong password', async () => {
    const ctx = await createApp();
    const admin = await claimOwner(ctx);
    const { cookie } = await addUser(ctx, admin, 'bruno@example.com');
    await useOldUsername(ctx, 'bruno@example.com', 'bruno');
    await saveEmail(ctx, cookie, { email: 'bruno@example.com', next: '/ui' });

    const answers = await Promise.all([
      loginAs(ctx, 'nobody@example.com', PASSWORD),
      loginAs(ctx, 'bruno', PASSWORD),
      loginAs(ctx, 'bruno@example.com', 'wrong wrong wrong'),
    ]);

    expect(answers.map((res) => res.statusCode)).toEqual([401, 401, 401]);
    expect(new Set(answers.map((res) => res.body)).size).toBe(1);
  });
});
