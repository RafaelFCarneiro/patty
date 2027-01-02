import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HistoryPage } from '../../../src/models/history.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { bearer, browserHeaders, claimOwner, formBody, LOOPBACK_HOST, mintToken, PASSWORD } from '../auth/helpers.js';
import { MEMBER_PASSWORD, mustClaim, mustInvite } from '../auth/user-helpers.js';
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
  const member = await mustClaim(ctx, await mustInvite(ctx, owner, { username: 'bob@example.com' }));
  a = await personWith(owner, 'ann');
  b = await personWith(member, 'bob');
});

afterAll(async () => {
  await ctx.app.close();
  rmSync(dir, { recursive: true, force: true });
});

const OWN_FILTERS = [
  {},
  { who: "ann's token" },
  { via: 'token' },
  { type: 'tag' },
  { from: '2000-01-01', to: '2999-01-01' },
];

const clearingPage = async (person: Person) => {
  const res = await ctx.app.inject({
    method: 'GET',
    url: '/ui/access/history',
    headers: { host: LOOPBACK_HOST, cookie: person.cookie },
  });
  const field = (name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(res.body)?.[1] ?? '';
  return { body: res.body, upTo: field('upTo'), account: field('account') };
};

const clearAs = (person: Person, { upTo, account }: { upTo: string; account: string }) =>
  ctx.app.inject({
    method: 'POST',
    url: '/ui/access/history',
    headers: browserHeaders(person.cookie),
    payload: formBody({ password: person === a ? PASSWORD : MEMBER_PASSWORD, upTo, account }),
  });

describe("another person's history", () => {
  it.each(OWN_FILTERS)('is in no list filtered by %j, which still finds your own', async (args) => {
    for (const page of [await list(a, args), await overMcp(a, args)]) {
      expect(page.items.map((action) => action.changes[0]?.label)).toEqual(['tag-of-ann']);
      expect(JSON.stringify(page)).not.toMatch(/bob/);
    }
  });

  it.each([{ who: "bob's token" }, { who: 'bob' }])('is not reached by naming them: %j', async (args) => {
    for (const page of [await list(a, args), await overMcp(a, args)]) {
      expect(page.items).toEqual([]);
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

  it('is not counted on your clearing page, nor covered by its number', async () => {
    const [mine, theirs] = [await clearingPage(a), await clearingPage(b)];

    expect(mine.body).toContain('1 action will be removed');
    expect(Number(mine.upTo)).toBeLessThan(Number(theirs.upTo));
  });

  it('stays when someone who recorded later clears theirs', async () => {
    const before = await list(a);

    expect((await clearAs(b, await clearingPage(b))).statusCode).toBe(303);

    expect((await list(b)).items).toEqual([]);
    expect(await list(a)).toEqual(before);
  });

  it('stays when a page opened by someone else is submitted with your password', async () => {
    a = await personWith(a.cookie, 'ann-again');
    b = await personWith(b.cookie, 'bob-more');
    const before = await list(a);
    const theirs = await clearingPage(b);
    expect(theirs.upTo).not.toBe('');

    const res = await clearAs(a, theirs);

    expect(res.statusCode).toBe(422);
    expect(await list(a)).toEqual(before);
  });

  it('stays when you clear yours, even with a number past all of theirs', async () => {
    b = await personWith(b.cookie, 'bob-again');
    const theirs = await list(b);

    const { account } = await clearingPage(a);
    const { upTo } = await clearingPage(b);
    expect((await clearAs(a, { upTo, account })).statusCode).toBe(303);

    expect((await list(a)).items).toEqual([]);
    expect(await list(b)).toEqual(theirs);
  });
});
