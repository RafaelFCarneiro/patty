import { describe, expect, it } from 'vitest';
import { MAX_FAILURES_PER_IP, MAX_FAILURES_PER_IP_AND_USERNAME } from '../../../src/diplomat/http/rate-limiter.js';
import { SEE_OTHER } from '../../../src/diplomat/http/auth-paths.js';
import { httpStatus } from '../../../src/common/errors.js';
import { authErrors } from '../../../src/models/auth/errors.js';
import type { AppContext } from '../app-builder.js';
import {
  claimOwner,
  FORM_HEADERS,
  formBody,
  LOOPBACK_HOST,
  LOOPBACK_ORIGIN,
  PASSWORD,
  USERNAME,
  useAuthApp,
} from './helpers.js';

const createApp = useAuthApp();

const STRANGER = '203.0.113.7';
const OWNER = '192.168.0.20';
const WRONG = 'not the password at all';
const REFUSED = httpStatus(authErrors.invalidCredentials);
const BLOCKED = httpStatus(authErrors.rateLimited);

const logIn = async (ctx: AppContext, from: string, username: string, password: string): Promise<number> =>
  (
    await ctx.app.inject({
      method: 'POST',
      url: '/ui/login',
      remoteAddress: from,
      headers: { ...FORM_HEADERS, host: LOOPBACK_HOST, origin: LOOPBACK_ORIGIN },
      payload: formBody({ username, password }),
    })
  ).statusCode;

const claimedApp = async () => {
  const ctx = await createApp();
  await claimOwner(ctx);
  return ctx;
};

const guess = async (ctx: AppContext, from: string, username: string, times: number): Promise<number[]> => {
  const statuses: number[] = [];
  for (let attempt = 0; attempt < times; attempt += 1) statuses.push(await logIn(ctx, from, username, WRONG));
  return statuses;
};

describe('the sign-in limit', () => {
  it('blocks the guessing address at that name, and lets the owner sign in from another', async () => {
    const ctx = await claimedApp();
    await guess(ctx, STRANGER, USERNAME, MAX_FAILURES_PER_IP_AND_USERNAME);

    expect(await logIn(ctx, STRANGER, USERNAME, PASSWORD)).toBe(BLOCKED);
    expect(await logIn(ctx, OWNER, USERNAME, PASSWORD)).toBe(SEE_OTHER);
  });

  it('keeps the guessing address blocked after the owner signs in elsewhere', async () => {
    const ctx = await claimedApp();
    await guess(ctx, STRANGER, USERNAME, MAX_FAILURES_PER_IP_AND_USERNAME);
    expect(await logIn(ctx, OWNER, USERNAME, PASSWORD)).toBe(SEE_OTHER);

    expect(await logIn(ctx, STRANGER, USERNAME, PASSWORD)).toBe(BLOCKED);
  });

  it('blocks an address after too many failures across names, for any name', async () => {
    const ctx = await claimedApp();
    for (let attempt = 0; attempt < MAX_FAILURES_PER_IP; attempt += 1) {
      await guess(ctx, STRANGER, `nobody-${attempt}`, 1);
    }

    expect(await logIn(ctx, STRANGER, USERNAME, PASSWORD)).toBe(BLOCKED);
    expect(await logIn(ctx, OWNER, USERNAME, PASSWORD)).toBe(SEE_OTHER);
  });

  it.each([USERNAME, 'nobody'])('answers the same for guesses at %s, known or not', async (username) => {
    const ctx = await claimedApp();

    const statuses = await guess(ctx, STRANGER, username, MAX_FAILURES_PER_IP_AND_USERNAME + 1);

    expect(statuses).toEqual([...Array<number>(MAX_FAILURES_PER_IP_AND_USERNAME).fill(REFUSED), BLOCKED]);
    expect((await guess(ctx, OWNER, username, 1))[0]).toBe(REFUSED);
  });
});
