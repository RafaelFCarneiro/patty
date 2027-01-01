import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { bindAuthRunEffects } from '../../../src/composition/auth.js';
import { save } from '../../../src/controllers/auth/email.js';
import type { AuthDeps } from '../../../src/controllers/deps.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import { PrincipalVia, type Principal } from '../../../src/models/auth/principal.js';
import type { AppContext } from '../app-builder.js';
import { authDepsOf, claimOwner, EMAIL, PASSWORD, useAuthApp } from './helpers.js';
import { addUser, sessionPrincipalFor, useOldUsername, userRows } from './user-helpers.js';

const createApp = useAuthApp();

const NEW = 'new@example.com';
const DISABLE = sql`UPDATE users SET disabled_at = '2026-12-01T00:00:00.000Z', version = version + 1`;
const END_SESSIONS = sql`DELETE FROM sessions`;

const usernames = async (ctx: AppContext) => (await userRows(ctx)).map((row) => row.username);

const signedIn = async () => {
  const ctx = await createApp();
  await claimOwner(ctx);
  const deps = authDepsOf(ctx);
  return { ctx, deps, principal: await sessionPrincipalFor(ctx, OWNER_USER_ID) };
};

const run = (ctx: AppContext, deps: AuthDeps, principal: Principal, email = NEW) =>
  bindAuthRunEffects(ctx.authRunEffects)(() =>
    save(deps, principal, { account: principal.userId, email, password: PASSWORD }),
  );

const codeOf = async (result: ReturnType<typeof run>) => (await result)._unsafeUnwrapErr().code;

describe('who may save the e-mail', () => {
  it('is not a token, even one of the same person', async () => {
    const { ctx, deps, principal } = await signedIn();

    const result = run(ctx, deps, { ...principal, via: PrincipalVia.enum.token });

    expect(await codeOf(result)).toBe('session_required');
    expect(await usernames(ctx)).toEqual([EMAIL]);
  });

  it('is not a disabled person', async () => {
    const { ctx, deps, principal } = await signedIn();
    await ctx.db.run(DISABLE);

    expect(await codeOf(run(ctx, deps, principal))).toBe('unauthenticated');
    expect(await usernames(ctx)).toEqual([EMAIL]);
  });

  it('is not a session that has ended', async () => {
    const { ctx, deps, principal } = await signedIn();

    const result = run(ctx, deps, { ...principal, sessionId: 'gone' });

    expect(await codeOf(result)).toBe('unauthenticated');
    expect(await usernames(ctx)).toEqual([EMAIL]);
  });
});

describe('what changes while the e-mail is being saved', () => {
  it.each([
    ['the session ends', END_SESSIONS],
    ['the person is disabled', DISABLE],
  ])('changes nothing when %s during the password check', async (_name, change) => {
    const { ctx, deps, principal } = await signedIn();
    const secrets = {
      ...deps.secrets,
      verifyPassword: async (hash: string, password: string) => {
        const verified = await deps.secrets.verifyPassword(hash, password);
        await ctx.db.run(change);
        return verified;
      },
    };

    expect(await codeOf(run(ctx, { ...deps, secrets }, principal))).toBe('unauthenticated');
    expect(await usernames(ctx)).toEqual([EMAIL]);
  });

  it('adds nothing when the session ends after it was read', async () => {
    const { ctx, deps, principal } = await signedIn();
    await useOldUsername(ctx, EMAIL, 'ana');
    const sessions = {
      ...deps.sessions,
      listByUser: async (userId: string) => {
        const found = await deps.sessions.listByUser(userId);
        await ctx.db.run(END_SESSIONS);
        return found;
      },
    };

    expect(await codeOf(run(ctx, { ...deps, sessions }, principal))).toBe('unauthenticated');
    expect(await usernames(ctx)).toEqual(['ana']);
  });

  it.each([
    ['add', 'ana'],
    ['change', EMAIL],
  ])('lets two tabs of one person %s the same e-mail at once', async (_name, before) => {
    const { ctx, deps, principal } = await signedIn();
    if (before !== EMAIL) await useOldUsername(ctx, EMAIL, before);
    let reads = 0;
    const users = {
      ...deps.users,
      findByUsername: async (name: string) => {
        reads += 1;
        if (reads === 1) expect((await run(ctx, deps, principal)).isOk()).toBe(true);
        return deps.users.findByUsername(name);
      },
    };

    const result = await run(ctx, { ...deps, users }, principal);

    expect(result.isOk()).toBe(true);
    expect(reads).toBe(1);
    expect(await usernames(ctx)).toEqual([NEW]);
  });

  it('gives one e-mail to one person when another takes it after it was found free', async () => {
    const ctx = await createApp();
    const admin = await claimOwner(ctx);
    const { userId } = await addUser(ctx, admin, 'bruno@example.com');
    await useOldUsername(ctx, 'bruno@example.com', 'bruno');
    const deps = authDepsOf(ctx);
    const principal = await sessionPrincipalFor(ctx, userId);
    let reads = 0;
    const users = {
      ...deps.users,
      findByUsername: async (name: string) => {
        reads += 1;
        const found = await deps.users.findByUsername(name);
        if (reads === 1) await ctx.db.run(sql`UPDATE users SET username = ${NEW} WHERE id = ${OWNER_USER_ID}`);
        return found;
      },
    };

    const result = run(ctx, { ...deps, users }, principal);

    expect(await codeOf(result)).toBe('username_taken');
    expect(reads).toBe(2);
    expect(await usernames(ctx)).toEqual([NEW, 'bruno']);
  });
});
