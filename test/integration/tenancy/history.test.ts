import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HistoryPage } from '../../../src/models/history.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { bearer, browserHeaders, claimOwner, formBody, LOOPBACK_HOST, mintToken, PASSWORD } from '../auth/helpers.js';
import { mustClaim, mustInvite } from '../auth/user-helpers.js';
import { callTool, type Actor } from './world.js';

/** Each person reads and clears only their own history, over the real edges with real credentials. */

type Person = { cookie: string; token: string; tagId: string; actionId: string };

let ctx: AppContext;
let a: Person;
let b: Person;

const dir = mkdtempSync(join(tmpdir(), 'patty-history-tenancy-'));

const list = async (person: Person, args: Record<string, unknown> = {}): Promise<HistoryPage> => {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/changes?${new URLSearchParams(args as Record<string, string>)}`,
    headers: { host: LOOPBACK_HOST, ...bearer(person.token) },
  });
  if (res.statusCode !== 200) throw new Error(res.body);
  return res.json();
};

const overMcp = async (person: Person, args: Record<string, unknown> = {}): Promise<HistoryPage> => {
  const outcome = await callTool(ctx.app, { token: person.token } as Actor, 'list_changes', args);
  if (outcome.failed) throw new Error(outcome.text);
  return outcome.payload as HistoryPage;
};

const personWith = async (cookie: string, name: string): Promise<Person> => {
  const { token } = await mintToken(ctx, cookie, { name: `${name}'s token` });
  const made = await ctx.app.inject({
    method: 'POST',
    url: '/api/tags',
    headers: { host: LOOPBACK_HOST, ...bearer(token) },
    payload: { name: `tag-of-${name}` },
  });
  const person = { cookie, token, tagId: made.json().id as string, actionId: '' };
  return { ...person, actionId: (await list(person)).items[0]!.id };
};

beforeAll(async () => {
  ctx = await buildApp({ auth: {}, dbPath: join(dir, 'test.db') });
  await ctx.app.ready();
  const owner = await claimOwner(ctx);
  const member = await mustClaim(ctx, await mustInvite(ctx, owner, { username: 'bob' }));
  a = await personWith(owner, 'ann');
  b = await personWith(member, 'bob');
});

afterAll(async () => {
  await ctx.app.close();
  rmSync(dir, { recursive: true, force: true });
});

const EVERY_FILTER = [
  {},
  { who: "bob's token" },
  { who: 'bob' },
  { via: 'token' },
  { type: 'tag' },
  { from: '2000-01-01', to: '2999-01-01' },
];

describe("another person's history", () => {
  it.each(EVERY_FILTER)('is in no list filtered by %j', async (args) => {
    for (const page of [await list(a, args), await overMcp(a, args)]) {
      expect(JSON.stringify(page)).not.toMatch(/bob/);
    }
  });

  it('is an empty page by record or by action id, like one that never existed', async () => {
    for (const args of [{ record: b.tagId }, { action: b.actionId }, { record: 'never' }, { action: 'never' }]) {
      expect((await list(a, args)).items).toEqual([]);
      expect((await overMcp(a, args)).items).toEqual([]);
    }
    expect((await list(b, { action: b.actionId })).items).toHaveLength(1);
    expect((await list(b, { record: b.tagId })).items).toHaveLength(1);
  });

  it('names only your own callers', async () => {
    expect((await list(a)).callers).toEqual([{ via: 'token', name: "ann's token" }]);
    expect((await list(b)).callers).toEqual([{ via: 'token', name: "bob's token" }]);
  });

  it("stays when you clear yours, even when your form names the other's action", async () => {
    const before = await list(b);
    const submit = (upTo: string) =>
      ctx.app.inject({
        method: 'POST',
        url: '/ui/access/history',
        headers: browserHeaders(a.cookie),
        payload: formBody({ password: PASSWORD, upTo }),
      });

    const foreign = await submit(b.actionId);
    expect(foreign.statusCode).toBe(303);
    expect((await list(a)).items).toHaveLength(1);

    const own = await submit(a.actionId);
    expect(own.statusCode).toBe(303);
    expect((await list(a)).items).toEqual([]);
    expect(await list(b)).toEqual(before);
  });
});
