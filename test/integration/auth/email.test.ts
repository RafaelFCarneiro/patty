import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  EMAIL_EXEMPT_ROUTES,
  EMAIL_PATH,
  PUBLIC_ROUTES,
  UI_EVENTS_PATH,
} from '../../../src/diplomat/http/auth-paths.js';
import { EMAIL_TEXT } from '../../../src/diplomat/http/email-text.js';
import { MAX_FAILURES_PER_IP_AND_USERNAME } from '../../../src/diplomat/http/rate-limiter.js';
import { AUTH_MESSAGES } from '../../../src/models/auth/message.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import { Locale } from '../../../src/models/locale.js';
import type { AppContext } from '../app-builder.js';
import { callTool, type Actor } from '../tenancy/world.js';
import {
  bearer,
  browserHeaders,
  claimOwner,
  codeFrom,
  concreteUrl,
  EMAIL,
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
  WRONG_PASSWORD,
} from './helpers.js';
import {
  addUser,
  claim,
  countRows,
  get,
  invite,
  loginAs,
  post,
  saveEmail,
  USERS_URL,
  userRow,
  userRows,
  useOldUsername,
} from './user-helpers.js';

const createApp = useAuthApp();

const OLD = 'ana';
const CONNECT = '/ui/connect?code=ABCD-EFGH';
const DAY_MS = 24 * 60 * 60 * 1000;
const text = EMAIL_TEXT[Locale.enum.en];
const emailRedirect = (next: string): string => `${EMAIL_PATH}?next=${encodeURIComponent(next)}`;

const signIn = async (ctx: AppContext, username: string): Promise<string> => {
  const cookie = sessionCookieOf(await loginAs(ctx, username, PASSWORD));
  if (!cookie) throw new Error(`${username} could not sign in`);
  return cookie;
};

const oldInstance = async () => {
  const ctx = await createApp();
  const before = await claimOwner(ctx);
  await useOldUsername(ctx, EMAIL, OLD);
  return { ctx, before };
};

const usernames = async (ctx: AppContext) => (await userRows(ctx)).map((row) => row.username);

const accountField = (userId: string): string => `name="account" value="${userId}"`;

const twoOldLogins = async () => {
  const ctx = await createApp();
  const admin = await claimOwner(ctx);
  const ana = await addUser(ctx, admin, 'ana@example.com');
  const bruno = await addUser(ctx, admin, 'bruno@example.com');
  await useOldUsername(ctx, 'ana@example.com', 'ana');
  await useOldUsername(ctx, 'bruno@example.com', 'bruno');
  return { ctx, admin, ana, bruno };
};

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

    expect((await get(ctx, cookie, CONNECT)).headers.location).toBe(emailRedirect(CONNECT));
    const saved = await saveEmail(ctx, cookie, { email: EMAIL, next: CONNECT });

    expect(saved.headers.location).toBe(CONNECT);
    expect((await get(ctx, cookie, CONNECT)).headers.location).toBeUndefined();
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

  it('keeps where the person was going when the address is refused', async () => {
    const { ctx, bruno } = await twoOldLogins();

    const invalid = await saveEmail(ctx, bruno.cookie, { email: 'bruno', next: CONNECT });
    const taken = await saveEmail(ctx, bruno.cookie, { email: USERNAME, next: CONNECT });

    expect([invalid.statusCode, taken.statusCode]).toEqual([422, 409]);
    for (const res of [invalid, taken]) expect(res.body).toContain(`name="next" value="${CONNECT}"`);
  });

  it('cannot try address after address to learn which are in use', async () => {
    const { ctx, bruno } = await twoOldLogins();
    const statuses: number[] = [];
    for (let attempt = 0; attempt <= MAX_FAILURES_PER_IP_AND_USERNAME; attempt += 1) {
      statuses.push((await saveEmail(ctx, bruno.cookie, { email: USERNAME })).statusCode);
    }

    expect(statuses).toEqual([...Array<number>(MAX_FAILURES_PER_IP_AND_USERNAME).fill(409), 429]);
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

  it('refuses what is not an e-mail, keeping the username', async () => {
    const { ctx, before } = await oldInstance();

    const res = await saveEmail(ctx, before, { email: 'ana', next: '/ui' });

    expect(res.statusCode).toBe(422);
    expect(res.body).toContain(text.invalidEmail);
    expect((await loginAs(ctx, OLD, PASSWORD)).statusCode).toBe(303);
  });
});

describe('a form left open while the browser signed in as someone else', () => {
  it('saves nothing and shows the page of the account now signed in', async () => {
    const { ctx, ana, bruno } = await twoOldLogins();

    const res = await post(ctx, bruno.cookie, EMAIL_PATH, {
      account: ana.userId,
      email: 'ana@example.com',
      next: CONNECT,
    });

    expect(res.statusCode).toBe(422);
    expect(res.body).toContain(text.anotherAccount);
    expect(res.body).toContain(accountField(bruno.userId));
    expect(res.body).not.toContain('ABCD-EFGH');
    expect(await usernames(ctx)).toEqual([EMAIL, 'ana', 'bruno']);
  });

  it.each<[string, Record<string, string>]>([
    ['no account', {}],
    ['an altered account', { account: 'someone' }],
  ])('refuses a form with %s', async (_name, fields) => {
    const { ctx, bruno } = await twoOldLogins();

    const res = await post(ctx, bruno.cookie, EMAIL_PATH, { ...fields, email: 'new@example.com', next: '/ui' });

    expect(res.statusCode).toBe(422);
    expect(res.body).toContain(text.anotherAccount);
    expect(await usernames(ctx)).toEqual([EMAIL, 'ana', 'bruno']);
  });

  it.each([
    ['not an e-mail', 'ana@example', 0],
    ['too many attempts', 'ana@example.com', 11],
  ])(
    'says so before anything else, so that a retry is not taken for the right page: %s',
    async (_name, email, earlier) => {
      const { ctx, ana, bruno } = await twoOldLogins();
      for (let attempt = 0; attempt < earlier; attempt += 1) await saveEmail(ctx, bruno.cookie, { email: EMAIL });

      const res = await post(ctx, bruno.cookie, EMAIL_PATH, { account: ana.userId, email, next: CONNECT });

      expect(res.statusCode).toBe(422);
      expect(res.body).toContain(text.anotherAccount);
      expect(res.body).not.toContain(text.invalidEmail);
      expect(res.body).not.toContain('ABCD-EFGH');
    },
  );

  it('changes nothing from the change form either, whatever password it holds', async () => {
    const { ctx, admin, ana } = await twoOldLogins();

    const res = await post(ctx, admin, EMAIL_PATH, {
      account: ana.userId,
      email: 'new@example.com',
      password: PASSWORD,
    });

    expect(res.body).toContain(text.anotherAccount);
    expect(await usernames(ctx)).toEqual([EMAIL, 'ana', 'bruno']);
  });

  it('refuses a form from another site, keeping the username', async () => {
    const { ctx, before } = await oldInstance();

    const res = await ctx.app.inject({
      method: 'POST',
      url: EMAIL_PATH,
      headers: { ...browserHeaders(before), origin: 'http://evil.example.com' },
      payload: formBody({ account: OWNER_USER_ID, email: 'new@example.com', next: '/ui' }),
    });

    expect(res.statusCode).toBe(403);
    expect(await usernames(ctx)).toEqual([OLD]);
  });
});

describe('a second tab, or a link followed after the e-mail was saved', () => {
  it('says the e-mail is saved and asks for the password, counting no guess', async () => {
    const { ctx, before } = await oldInstance();
    const tab = { account: OWNER_USER_ID, email: 'other@example.com', next: '/ui' };
    expect((await saveEmail(ctx, before, { email: EMAIL, next: '/ui' })).statusCode).toBe(303);

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const res = await post(ctx, before, EMAIL_PATH, tab);
      statuses.push(res.statusCode);
      expect(res.body).toContain(text.alreadySaved);
      expect(res.body).toContain(text.changeHeading);
    }

    expect(statuses).toEqual(Array(8).fill(422));
    expect(await usernames(ctx)).toEqual([EMAIL]);
    expect((await saveEmail(ctx, before, { email: 'other@example.com', password: PASSWORD })).statusCode).toBe(200);
  });

  it('still returns a second tab to where it was heading once the password is given', async () => {
    const { ctx, before } = await oldInstance();
    expect((await saveEmail(ctx, before, { email: EMAIL, next: '/ui' })).statusCode).toBe(303);
    const tab = { account: OWNER_USER_ID, email: 'other@example.com' };

    const refused = await post(ctx, before, EMAIL_PATH, { ...tab, next: CONNECT });
    expect(refused.body).toContain(text.changeHeading);
    const next = /name="next" value="([^"]*)"/.exec(refused.body)?.[1] ?? '';
    expect(refused.body).toContain(`action="${emailRedirect(CONNECT)}"`);
    const saved = await post(ctx, before, EMAIL_PATH, { ...tab, next, password: PASSWORD });

    expect([saved.statusCode, saved.headers.location]).toEqual([303, CONNECT]);
  });

  it('keeps the destination of an add form posted after the session ended', async () => {
    const { ctx, before } = await oldInstance();
    const form = await get(ctx, before, emailRedirect(CONNECT));
    const action = /action="([^"]*)" *><input type="hidden" name="account"/.exec(form.body)?.[1] ?? '';
    await post(ctx, before, '/ui/logout', {});

    const lost = await post(ctx, '', action, { account: OWNER_USER_ID, email: EMAIL, next: CONNECT });

    expect([lost.statusCode, lost.headers.location]).toEqual([303, `/ui/login?next=${encodeURIComponent(action)}`]);
    const signedIn = await post(ctx, '', '/ui/login', { username: OLD, password: PASSWORD, next: action });
    const back = await get(ctx, sessionCookieOf(signedIn)!, String(signedIn.headers.location));
    expect(back.body).toContain(text.addHeading);
    expect(back.body).toContain(`name="next" value="${CONNECT}"`);
  });

  it('goes where the person was heading, and shows the change page when headed nowhere', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);

    const headed = await get(ctx, cookie, emailRedirect(CONNECT));
    const opened = await get(ctx, cookie, EMAIL_PATH);

    expect([headed.statusCode, headed.headers.location]).toEqual([303, CONNECT]);
    expect(opened.statusCode).toBe(200);
    expect(opened.body).toContain(text.changeHeading);
  });
});

describe('the pages around the switch', () => {
  it('lets the sign-in field take a username, and says so', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);

    const { body } = await ctx.app.inject({ method: 'GET', url: '/ui/login', headers: { host: LOOPBACK_HOST } });
    const field = /<input name="username"[^>]*>/.exec(body)?.[0];

    expect(field).toBeDefined();
    expect(field).not.toContain('type="email"');
    expect(body).toContain('If you have not added an e-mail yet, use your username.');
  });

  it('sends an e-mail as typed where a login is made, so the page says what is wrong and not the browser', async () => {
    const ctx = await createApp();
    const field = /<input[^>]*name="username"[^>]*>/;

    const setup = await ctx.app.inject({ method: 'GET', url: '/ui/setup', headers: { host: LOOPBACK_HOST } });
    const users = await get(ctx, await claimOwner(ctx), USERS_URL);

    for (const { body } of [setup, users]) expect(field.exec(body)?.[0]).toContain('inputmode="email"');
    for (const { body } of [setup, users]) expect(body).not.toContain('type="email"');
  });

  it('says the same on every invite, true with or without an e-mail', async () => {
    const ctx = await createApp();
    const admin = await claimOwner(ctx);
    const withUsername = await invite(ctx, admin, { username: 'bruno@example.com' });
    await useOldUsername(ctx, 'bruno@example.com', 'bruno');
    const withEmail = await invite(ctx, admin, { username: 'ana@example.com' });

    const [first, second] = await Promise.all(
      [withUsername, withEmail].map(async ({ code }) => {
        const url = `/ui/access/invite?code=${code}`;
        const { body } = await ctx.app.inject({ method: 'GET', url, headers: { host: LOOPBACK_HOST } });
        return body.replace(code, '').replace(/\s+/g, ' ');
      }),
    );

    expect(first).toBe(second);
    expect(first).toContain('If your login has no e-mail yet, PATTY asks for one next.');
    expect(first).not.toContain('already set');
  });

  it('keeps the event stream open to a person who still has to add an e-mail', async () => {
    const { ctx, before } = await oldInstance();
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = ctx.app.server.address() as AddressInfo;
    const controller = new AbortController();

    const res = await fetch(`http://127.0.0.1:${port}${UI_EVENTS_PATH}`, {
      headers: { cookie: before },
      redirect: 'manual',
      signal: controller.signal,
    });
    controller.abort();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
  });

  it('lets through only these', () => {
    expect(EMAIL_EXEMPT_ROUTES).toEqual([
      '/ui/access/email',
      '/ui/assets/app.js',
      '/ui/assets/bridge.js',
      '/ui/assets/bridge-allowlist.json',
      '/ui/assets/dashboards/:file',
      '/ui/frame/:name',
      '/ui/events',
    ]);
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
    expect(res.body).toContain('Enter a valid e-mail address, in the format name@example.com.');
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
    expect(page.body).not.toContain('name="next"');
    const missing = await saveEmail(ctx, cookie, { email: NEW });
    const wrong = await saveEmail(ctx, cookie, { email: NEW, password: WRONG_PASSWORD });

    expect([missing.statusCode, wrong.statusCode]).toEqual([422, 403]);
    expect(missing.body).toContain(text.alreadySaved);
    expect(wrong.body).toContain(text.invalidPassword);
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

    const guess = await saveEmail(ctx, cookie, { email: 'bruno@example.com', password: WRONG_PASSWORD });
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
      answers.push((await saveEmail(ctx, cookie, { email: NEW, password: WRONG_PASSWORD })).statusCode);
      if (!answers.includes(429)) await saveEmail(ctx, cookie, { email: EMAIL });
    }

    expect(answers).toContain(429);
    const limited = await saveEmail(ctx, cookie, { email: NEW, password: PASSWORD });
    expect(limited.statusCode).toBe(429);
    expect(limited.body).toContain(text.rateLimited);
  });

  it('counts an e-mail already in use like a wrong password, and a change forgets both', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    await addUser(ctx, cookie, 'bruno@example.com');
    const answers = async (times: number, fields: Record<string, string>) => {
      const statuses: number[] = [];
      for (let attempt = 0; attempt < times; attempt += 1) {
        statuses.push((await saveEmail(ctx, cookie, fields)).statusCode);
      }
      return statuses;
    };

    expect(await answers(2, { email: 'bruno@example.com', password: PASSWORD })).toEqual(Array(2).fill(409));
    expect(await answers(2, { email: NEW, password: WRONG_PASSWORD })).toEqual(Array(2).fill(403));
    expect(await answers(1, { email: NEW, password: PASSWORD })).toEqual([200]);
    expect(await answers(5, { email: EMAIL, password: WRONG_PASSWORD })).toEqual(Array(5).fill(403));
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
      payload: formBody({ account: OWNER_USER_ID, email: NEW, password: PASSWORD }),
    });

    expect([res.statusCode, res.headers.location]).toEqual([303, `/ui/login?next=${encodeURIComponent(EMAIL_PATH)}`]);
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
      loginAs(ctx, 'bruno@example.com', WRONG_PASSWORD),
    ]);

    expect(answers.map((res) => res.statusCode)).toEqual([401, 401, 401]);
    expect(new Set(answers.map((res) => res.body)).size).toBe(1);
  });
});
