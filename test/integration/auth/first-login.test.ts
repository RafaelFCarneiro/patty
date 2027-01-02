import { sql } from 'drizzle-orm';
import { okAsync } from 'neverthrow';
import { describe, expect, it, vi } from 'vitest';
import { createSetupPage } from '../../../src/composition/sign-in/setup-page.js';
import { bindAuthRunEffects } from '../../../src/composition/auth.js';
import { httpStatus } from '../../../src/common/errors.js';
import { claimFromSetup } from '../../../src/controllers/auth/first-login.js';
import type { BrowserLauncher } from '../../../src/controllers/deps.js';
import { MAX_CODE_LOOKUP_FAILURES_PER_IP } from '../../../src/diplomat/http/rate-limiter.js';
import { authErrors } from '../../../src/models/auth/errors.js';
import { SignInDuration } from '../../../src/models/auth/grant.js';
import { TokenAccess } from '../../../src/models/auth/token.js';
import { STDIO_MESSAGES } from '../../../src/models/auth/message.js';
import { AuthMode } from '../../../src/models/auth/mode.js';
import { SETUP_REOPEN_INTERVAL_MS } from '../../../src/models/auth/setup-launch.js';
import { NPX_COMMAND } from '../../../src/models/package.js';
import {
  authDepsOf,
  claimOwner,
  codeFrom,
  FORM_HEADERS,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  movableClock,
  PASSWORD,
  sessionCookieOf,
  stdioSessionFor,
  USERNAME,
  useAuthApp,
  userCodeIn,
} from './helpers.js';

const createApp = useAuthApp();
type Ctx = Awaited<ReturnType<typeof createApp>>;

/** A launcher that opens nothing: it keeps the addresses it was asked to open. */
const fakeLauncher = (options: { canOpen?: boolean; opens?: boolean } = {}) => {
  const urls: string[] = [];
  const launcher: BrowserLauncher = {
    canOpen: options.canOpen ?? true,
    open: async (url) => {
      urls.push(url);
      return options.opens ?? true;
    },
    discard: vi.fn(async () => undefined),
    removeStale: async () => undefined,
  };
  return { launcher, urls };
};

const fragmentOf = (url: string) => Object.fromEntries(new URLSearchParams(new URL(url).hash.slice(1)));

/** A stdio session whose process opens the setup page through `launcher`, on a clock the test moves. */
const openingSession = (ctx: Ctx, launcher: BrowserLauncher) => {
  const clock = movableClock();
  const deps = { ...authDepsOf(ctx), clock: clock.now };
  const run = bindAuthRunEffects(ctx.authRunEffects);
  const setupPage = createSetupPage({ deps, run, mode: AuthMode.enum.required, launcher });
  return { ...stdioSessionFor(ctx, { clock: clock.now, setupPage }), clock };
};

const postSetup = (ctx: Ctx, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  ctx.app.inject({
    method: 'POST',
    url: '/ui/setup',
    headers: { ...FORM_HEADERS, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN, ...headers },
    payload: formBody(fields),
  });

const launch = (ctx: Ctx, code: string, connect?: string, headers?: Record<string, string>) =>
  postSetup(ctx, { intent: 'launch', code, ...(connect === undefined ? {} : { connect }) }, headers);

const login = { username: USERNAME, password: PASSWORD, passwordConfirm: PASSWORD };
const consentTo = (connect: string) => ({ connect, approve: 'on', access: 'write', duration: '7d' });

const owner = async (ctx: Ctx) =>
  (await ctx.db.all<{ username: string | null }>(sql`SELECT username FROM users WHERE id = 'user-owner'`))[0];
const grants = (ctx: Ctx) =>
  ctx.db.all<{ status: string; user_id: string | null; scopes: string | null; duration: string | null }>(
    sql`SELECT status, user_id, scopes, duration FROM client_grants`,
  );

/** A pending request of a stdio session that cannot open pages, and its user code — the page's `connect`. */
const pendingRequest = async (ctx: Ctx) => {
  const { session } = stdioSessionFor(ctx);
  return { session, userCode: userCodeIn(await session.resolve()) };
};

describe('the stdio path while the owner is unclaimed', () => {
  it('opens the setup page once, codes in its fragment, and says so with no code and no link', async () => {
    const ctx = await createApp();
    const { launcher, urls } = fakeLauncher();
    const { session } = openingSession(ctx, launcher);

    const outcome = await session.resolve();

    expect(outcome).toEqual({ kind: 'not_signed_in', message: STDIO_MESSAGES.setupOpened });
    expect(urls).toHaveLength(1);
    const { code, connect } = fragmentOf(urls[0] ?? '');
    expect(code).not.toBe(codeFrom(ctx.announced));
    expect(JSON.stringify(outcome)).not.toContain(code);
    const page = await launch(ctx, code ?? '', connect);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(`(code ${connect})`);
  });

  it('repeats the message within the minute without opening again, and reopens with a new code after it', async () => {
    const ctx = await createApp();
    const { launcher, urls } = fakeLauncher();
    const { session, clock } = openingSession(ctx, launcher);

    await session.resolve();
    clock.advance(SETUP_REOPEN_INTERVAL_MS - 1000);
    expect(await session.resolve()).toEqual({ kind: 'not_signed_in', message: STDIO_MESSAGES.setupOpened });
    expect(urls).toHaveLength(1);

    clock.advance(1000);
    expect(await session.resolve()).toEqual({ kind: 'not_signed_in', message: STDIO_MESSAGES.setupOpened });
    expect(urls).toHaveLength(2);
    const [first, second] = urls.map((url) => fragmentOf(url));
    expect(second?.code).not.toBe(first?.code);
    expect(second?.connect).toBe(first?.connect);

    const replaced = await launch(ctx, first?.code ?? '', first?.connect);
    expect(replaced.statusCode).toBe(403);
    expect(replaced.body).toContain('A newer setup page was opened; use that tab, or ask Claude again for a new one.');
  });

  it('falls back to the terminal instructions when a new request starts within the minute', async () => {
    const ctx = await createApp();
    const { launcher, urls } = fakeLauncher();
    const { session } = openingSession(ctx, launcher);
    await session.resolve();
    await ctx.db.run(sql`UPDATE client_grants SET expires_at = '2000-01-01T00:00:00.000Z'`);

    const outcome = await session.resolve();

    expect(JSON.stringify(outcome)).toContain(`Owner not set up yet? Run \`${NPX_COMMAND} auth setup\`.`);
    expect(userCodeIn(outcome)).not.toBe(fragmentOf(urls[0] ?? '').connect);
    expect(urls).toHaveLength(1);
  });

  it.each([
    ['the page cannot be opened here (no HTTP, PUBLIC_URL, no display)', { canOpen: false, opens: true }],
    ['the opener fails to start', { canOpen: true, opens: false }],
  ])('falls back to the terminal instructions when %s', async (_case, options) => {
    const ctx = await createApp();
    const { launcher, urls } = fakeLauncher(options);
    const { session } = openingSession(ctx, launcher);

    const outcome = await session.resolve();

    expect(outcome.kind).toBe('not_signed_in');
    expect(JSON.stringify(outcome)).toContain(`Owner not set up yet? Run \`${NPX_COMMAND} auth setup\`.`);
    expect(JSON.stringify(outcome)).toContain(`/ui/connect?code=${userCodeIn(outcome)}`);
    expect(urls).toHaveLength(options.canOpen === false ? 0 : 1);
    await session.resolve();
    expect(urls).toHaveLength(options.canOpen === false ? 0 : 2);
  });

  it('signs the session in once the page claimed and approved, and lets the launcher go', async () => {
    const ctx = await createApp();
    const { launcher, urls } = fakeLauncher();
    const { session } = openingSession(ctx, launcher);
    await session.resolve();
    const { code, connect } = fragmentOf(urls[0] ?? '');

    const done = await postSetup(ctx, { intent: 'opened', code: code ?? '', ...login, ...consentTo(connect ?? '') });

    expect(done.statusCode).toBe(200);
    expect(sessionCookieOf(done)).toBeDefined();
    expect(done.body).toContain('Go back to Claude and ask again.');
    expect((await session.resolve()).kind).toBe('granted');
    expect(launcher.discard).toHaveBeenCalled();
  });
});

describe('POST /ui/setup — the page a stdio process opened', () => {
  it('answers the fragment codes with the form, the code hidden, and that request’s consent', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);

    const page = await launch(ctx, codeFrom(ctx.announced), userCode);

    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(`<input type="hidden" name="code" value="${codeFrom(ctx.announced)}" />`);
    expect(page.body).toContain(`Connect Claude Desktop (code ${userCode})`);
    expect(page.body).toContain('name="approve" value="on" checked');
    expect(page.body).toContain('Create login and connect');
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
  });

  it('shows no consent when the fragment names no pending request', async () => {
    const ctx = await createApp();
    for (const connect of [undefined, 'ZZZZ-ZZZZ']) {
      const page = await launch(ctx, codeFrom(ctx.announced), connect);
      expect(page.statusCode).toBe(200);
      expect(page.body).not.toContain('name="approve"');
      expect(page.body).toContain('Create login</button>');
    }
  });

  it('answers a replaced or unknown code with "a newer page"', async () => {
    const ctx = await createApp();
    const page = await launch(ctx, 'AAAA-BBBB-CCCC-DDDD-EEEE');
    expect(page.statusCode).toBe(403);
    expect(page.body).toContain('A newer setup page was opened');
    expect(page.body).not.toContain('AAAA-BBBB-CCCC-DDDD-EEEE');
  });

  it('throttles a run of unknown codes from one address, and does not count a code that opens a page', async () => {
    const ctx = await createApp();
    const real = codeFrom(ctx.announced);
    for (let miss = 0; miss < MAX_CODE_LOOKUP_FAILURES_PER_IP - 1; miss += 1) {
      expect((await launch(ctx, 'AAAA-BBBB-CCCC-DDDD-EEEE')).statusCode).toBe(403);
    }
    expect((await launch(ctx, real)).statusCode).toBe(200);
    expect((await launch(ctx, 'AAAA-BBBB-CCCC-DDDD-EEEE')).statusCode).toBe(403);

    const blocked = await launch(ctx, real);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body).not.toContain(`value="${real}"`);
  });

  it('claims the owner and approves the request in one run, with the access and duration chosen', async () => {
    const ctx = await createApp();
    const { session, userCode } = await pendingRequest(ctx);

    const done = await postSetup(ctx, {
      intent: 'opened',
      code: codeFrom(ctx.announced),
      ...login,
      ...consentTo(userCode),
    });

    expect(done.statusCode).toBe(200);
    expect(await owner(ctx)).toEqual({ username: 'owner@example.com' });
    expect(await grants(ctx)).toEqual([
      {
        status: 'approved',
        user_id: 'user-owner',
        scopes: JSON.stringify(['patty:read', 'patty:write']),
        duration: '7d',
      },
    ]);
    expect((await session.resolve()).kind).toBe('granted');
  });

  it('claims only, leaving the request pending, when the box is unticked', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);
    const { approve: _unticked, ...consent } = consentTo(userCode);

    const claimed = await postSetup(ctx, { intent: 'opened', code: codeFrom(ctx.announced), ...login, ...consent });

    expect(claimed.statusCode).toBe(303);
    expect(claimed.headers.location).toBe('/ui');
    expect(await owner(ctx)).toEqual({ username: 'owner@example.com' });
    expect((await grants(ctx)).map((grant) => grant.status)).toEqual(['pending']);
  });

  it('writes nothing when the approval cannot be made: the claim and the approval are one run', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);
    await ctx.db.run(sql`UPDATE client_grants SET status = 'denied'`);

    const refused = await postSetup(ctx, {
      intent: 'opened',
      code: codeFrom(ctx.announced),
      ...login,
      ...consentTo(userCode),
    });

    expect(refused.statusCode).toBe(404);
    expect(refused.body).toContain('This sign-in request has expired or was already answered.');
    expect(refused.body).not.toContain('name="approve"');
    expect(await owner(ctx)).toEqual({ username: null });
    expect((await launch(ctx, codeFrom(ctx.announced))).statusCode).toBe(200);
  });

  it('re-runs and writes nothing when the request is answered between the read and the write', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);
    const deps = authDepsOf(ctx);
    const run = bindAuthRunEffects(ctx.authRunEffects);
    const input = {
      code: codeFrom(ctx.announced),
      username: USERNAME,
      password: PASSWORD,
      approval: { userCode, access: TokenAccess.enum.write, duration: SignInDuration.enum['7d'] },
    };
    const stale = (await claimFromSetup(deps, input))._unsafeUnwrap(); // read the pending request at version v…
    await ctx.db.run(sql`UPDATE client_grants SET status = 'denied', version = version + 1`); // …answered elsewhere
    let attempts = 0;

    const result = await run(() => (attempts++ === 0 ? okAsync(stale) : claimFromSetup(deps, input)));

    expect(attempts).toBe(2);
    expect(result._unsafeUnwrapErr().code).toBe('invalid_grant');
    expect(await owner(ctx)).toEqual({ username: null });
    expect(await ctx.db.all(sql`SELECT 1 FROM sessions`)).toEqual([]);
  });

  it('lets one of two submits of the same page win, the other refused, one owner and one approval', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);
    const submit = (username: string) =>
      postSetup(ctx, { intent: 'opened', code: codeFrom(ctx.announced), ...login, username, ...consentTo(userCode) });

    const statuses = (await Promise.all([submit('owner@example.com'), submit('someone@example.com')]))
      .map((res) => res.statusCode)
      .sort();

    expect(statuses[0]).toBe(200);
    expect([403, 404, 409]).toContain(statuses[1]);
    expect(await ctx.db.all(sql`SELECT 1 FROM users WHERE username IS NOT NULL`)).toHaveLength(1);
    expect((await grants(ctx)).map((grant) => grant.status)).toEqual(['approved']);
  });

  it('refuses a duration the request cannot have and writes nothing', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);
    await ctx.db.run(sql`UPDATE client_grants SET channel = 'cli'`);

    const refused = await postSetup(ctx, {
      intent: 'opened',
      code: codeFrom(ctx.announced),
      ...login,
      ...consentTo(userCode),
      duration: SignInDuration.enum.session,
    });

    expect(refused.statusCode).toBe(httpStatus(authErrors.sessionDurationRefused));
    expect(await owner(ctx)).toEqual({ username: null });
    expect((await grants(ctx)).map((grant) => grant.status)).toEqual(['pending']);
  });

  it('refuses two passwords that differ and shows the opened page again, code kept', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);

    const refused = await postSetup(ctx, {
      intent: 'opened',
      code: codeFrom(ctx.announced),
      ...login,
      passwordConfirm: `${PASSWORD}!`,
      ...consentTo(userCode),
    });

    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('The two passwords are not the same.');
    expect(refused.body).toContain(`value="${codeFrom(ctx.announced)}"`);
    expect(await owner(ctx)).toEqual({ username: null });
  });

  it('keeps the box unticked and the choices made when it shows the form again', async () => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);
    const { approve: _ticked, ...declined } = consentTo(userCode);

    const refused = await postSetup(ctx, {
      intent: 'opened',
      code: codeFrom(ctx.announced),
      ...login,
      passwordConfirm: `${PASSWORD}!`,
      ...declined,
      duration: SignInDuration.enum.session,
    });

    expect(refused.statusCode).toBe(422);
    expect(refused.body).toMatch(/name="approve" value="on"\s+\/>/);
    expect(refused.body).toContain(`value="${TokenAccess.enum.write}" checked`);
    expect(refused.body).toContain(`value="${SignInDuration.enum.session}" checked`);
  });

  it('answers a code replaced by a newer page with "a newer page", not with the form', async () => {
    const ctx = await createApp();
    const stale = codeFrom(ctx.announced);
    const { launcher } = fakeLauncher();
    await openingSession(ctx, launcher).session.resolve();

    const refused = await postSetup(ctx, { intent: 'opened', code: stale, ...login });

    expect(refused.statusCode).toBe(403);
    expect(refused.body).toContain('A newer setup page was opened');
    expect(refused.body).not.toContain(stale);
  });

  it('refuses an owner already claimed with 409', async () => {
    const ctx = await createApp();
    const code = codeFrom(ctx.announced);
    await claimOwner(ctx);

    const refused = await postSetup(ctx, { intent: 'opened', code, ...login });

    expect(refused.statusCode).toBe(409);
    expect(refused.body).toContain('Setup has already been completed. Log in instead.');
    expect((await launch(ctx, code)).headers.location).toBe('/ui/login');
  });

  it.each([
    ['pt-BR,pt;q=0.9', 'pt', 'Criar login e conectar', 'Conectar Claude Desktop (código'],
    ['es-AR,es;q=0.9', 'es', 'Crear acceso y conectar', 'Conectar Claude Desktop (código'],
  ])('speaks the browser’s language (%s)', async (acceptLanguage, lang, submit, legend) => {
    const ctx = await createApp();
    const { userCode } = await pendingRequest(ctx);
    const headers = { 'accept-language': acceptLanguage };

    const page = await launch(ctx, codeFrom(ctx.announced), userCode, headers);
    expect(page.body).toContain(`<html lang="${lang}">`);
    expect(page.body).toContain(`${legend} ${userCode})`);
    expect(page.body).toContain(submit);

    const done = await postSetup(
      ctx,
      { intent: 'opened', code: codeFrom(ctx.announced), ...login, ...consentTo(userCode) },
      headers,
    );
    expect(done.body).toContain(`<html lang="${lang}">`);
    expect(done.body).not.toContain('Go back to Claude and ask again.');
  });
});

describe('GET /ui/setup', () => {
  it('serves the typed-code page with its one script allowed by the policy', async () => {
    const ctx = await createApp();
    const page = await ctx.app.inject({ method: 'GET', url: '/ui/setup', headers: { host: LOOPBACK_HOST } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<script src="/ui/assets/setup.js" defer></script>');
    expect(page.body).toContain('name="passwordConfirm"');
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");

    const script = await ctx.app.inject({
      method: 'GET',
      url: '/ui/assets/setup.js',
      headers: { host: LOOPBACK_HOST },
    });
    expect(script.statusCode).toBe(200);
    expect(script.headers['content-type']).toContain('javascript');
  });
});
