import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as tagAdapters from '../../../../src/adapters/tags.js';
import { createTag } from '../../../../src/controllers/tags.js';
import { PrincipalVia, type Principal } from '../../../../src/models/auth/principal.js';
import { OWNER_USER_ID } from '../../../../src/models/auth/owner.js';
import {
  MAX_ACTION_PAGE,
  MAX_CHANGES_PER_ACTION,
  MAX_LISTED_REFERENCES,
  type ActionView,
  type HistoryPage,
} from '../../../../src/models/history.js';
import { startHistoryHarness, type Harness } from './helpers.js';

/** `list_changes` and `GET /api/changes` over the product, with a clock the tests move. */

let h: Harness;

const MUSE = { via: PrincipalVia.enum.token, callerName: 'Musé', tokenId: 'token-muse' } as const;
const BROWSER = { via: PrincipalVia.enum.session, callerName: 'rafa', sessionId: 'session-1' } as const;

const at = (iso: string) => h.ctx.setClock(() => new Date(iso));

const tagAs = async (name: string, caller: Partial<Principal>) => {
  const { deps, runEffects } = h.ctx.scopedAs({ userId: OWNER_USER_ID, ...caller });
  const made = await runEffects(() => createTag(deps, name).map(tagAdapters.outcomeToDb));
  return made._unsafeUnwrap();
};

const list = (args: Record<string, unknown> = {}): Promise<HistoryPage> => h.call('list_changes', args);

const get = async (args: Record<string, unknown> = {}) => {
  const query = new URLSearchParams(Object.entries(args).map(([key, value]) => [key, String(value)]));
  const res = await h.ctx.app.inject({ method: 'GET', url: `/api/changes?${query}` });
  return { status: res.statusCode, body: res.json() };
};

const labelsOf = (page: HistoryPage) => page.items.flatMap((action) => action.changes.map((change) => change.label));

const walk = async (args: Record<string, unknown>): Promise<ActionView[]> => {
  const page = await list(args);
  return page.nextCursor ? [...page.items, ...(await walk({ ...args, cursor: page.nextCursor }))] : page.items;
};

/** A process-wide time zone for the duration of `act`: days are counted on this computer's calendar. */
const inTimeZone = async (zone: string, act: () => Promise<void>) => {
  const previous = process.env['TZ'];
  process.env['TZ'] = zone;
  try {
    await act();
  } finally {
    if (previous === undefined) delete process.env['TZ'];
    else process.env['TZ'] = previous;
  }
};

beforeAll(async () => {
  h = await startHistoryHarness();
});

afterAll(() => h.close());

describe('the filters', () => {
  beforeAll(async () => {
    at('2026-03-07T12:00:00.000Z');
    await tagAs('from-muse', MUSE);
    at('2026-03-10T12:00:00.000Z');
    await tagAs('from-browser', BROWSER);
    at('2026-03-20T12:00:00.000Z');
    await h.call('create_tag', { name: 'from-owner' });
    at('2026-03-21T12:00:00.000Z');
    await h.call('create_account', { name: 'Filtered', initialBalance: 1 });
  });

  it.each([
    [{ who: 'MUSÉ' }, ['from-muse']],
    [{ who: 'nobody' }, []],
    [{ via: 'session' }, ['from-browser']],
    [{ via: 'owner' }, ['Filtered', 'from-owner']],
    [{ type: 'account' }, ['Filtered']],
    [{ from: '2026-03-10', to: '2026-03-20' }, ['from-owner', 'from-browser']],
    [{ to: '2026-03-09' }, ['from-muse']],
    [{ from: '2026-03-21' }, ['Filtered']],
    [{ via: 'owner', type: 'tag' }, ['from-owner']],
    [{ who: 'rafa', from: '2026-03-11' }, []],
    [{ who: 'rafa', via: 'session', from: '2026-03-10', to: '2026-03-10', type: 'tag' }, ['from-browser']],
  ])('%j', async (args, labels) => {
    expect(labelsOf(await list(args))).toEqual(labels);
  });

  it("`record` is that record's own history", async () => {
    at('2026-03-22T12:00:00.000Z');
    const tag = await tagAs('own-history', MUSE);
    at('2026-03-23T12:00:00.000Z');
    await h.remove('delete_tag', { id: tag.id });

    const page = await list({ record: tag.id });

    expect(page.items.map((action) => action.changes[0]?.change)).toEqual(['deleted', 'created']);
  });

  it('names who can be filtered by on the first page only, whatever the filters', async () => {
    const first = await list({ type: 'account', limit: 1, via: 'owner' });
    expect(first.callers).toEqual([{ via: 'owner' }, { via: 'session', name: 'rafa' }, { via: 'token', name: 'Musé' }]);

    const page = await list({ limit: 1 });
    const next = await list({ limit: 1, cursor: page.nextCursor });

    expect(next.items).toHaveLength(1);
    expect(next).not.toHaveProperty('callers');
  });

  it('answers the same over MCP and REST', async () => {
    const args = { via: 'owner', type: 'tag', limit: 1 };

    const overRest = await get(args);

    expect(overRest.status).toBe(200);
    expect(overRest.body).toEqual(await list(args));
  });

  it.each([
    [{ limit: MAX_ACTION_PAGE + 1 }],
    [{ limit: 0 }],
    [{ from: '2026-02-30' }],
    [{ via: 'robot' }],
    [{ type: 'user' }],
  ])('refuses %j over REST', async (args) => {
    expect((await get(args)).status).toBe(422);
  });

  it('takes a limit at the maximum', async () => {
    expect((await get({ limit: MAX_ACTION_PAGE })).status).toBe(200);
  });
});

describe('a day on the calendar of this computer', () => {
  // New York springs forward on 2026-03-08 (a day of 23 hours) and falls back on 2026-11-01 (25 hours).
  it.each([
    ['2026-03-08', '2026-03-08T04:59:59.999Z', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
    ['2026-11-01', '2026-11-01T03:59:59.999Z', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  ])('%s holds exactly its own hours', async (day, before, first, after) => {
    at(before);
    await tagAs(`before ${day}`, MUSE);
    at(first);
    await tagAs(`first of ${day}`, MUSE);
    at(new Date(new Date(after).getTime() - 1).toISOString());
    await tagAs(`last of ${day}`, MUSE);
    at(after);
    await tagAs(`after ${day}`, MUSE);

    await inTimeZone('America/New_York', async () => {
      expect(labelsOf(await list({ from: day, to: day }))).toEqual([`last of ${day}`, `first of ${day}`]);
    });
  });
});

describe('the pages', () => {
  beforeAll(async () => {
    // Three actions of one instant: the id breaks the tie.
    at('2027-01-05T12:00:00.000Z');
    for (const name of ['tie-1', 'tie-2', 'tie-3']) await h.call('create_tag', { name });
  });

  it('walks every action once, newest first', async () => {
    const all = await walk({ limit: 1 });
    const whole = await walk({ limit: MAX_ACTION_PAGE });

    expect(all.map((action) => action.id)).toEqual(whole.map((action) => action.id));
    expect(new Set(all.map((action) => action.id)).size).toBe(all.length);
    expect(all.map((action) => action.at)).toEqual(
      all
        .map((action) => action.at)
        .sort()
        .reverse(),
    );
    const ofThatDay = await walk({ from: '2027-01-05', to: '2027-01-05', limit: 2 });
    expect(ofThatDay.flatMap((action) => action.changes)).toHaveLength(3);
  });

  it("pages one action's changes, details last, and refuses a cursor of another kind of page", async () => {
    at('2027-02-01T12:00:00.000Z');
    await h.call('create_account', { name: 'Bank', initialBalance: 100 });
    at('2027-02-01T13:00:00.000Z');
    const items = Array.from({ length: MAX_CHANGES_PER_ACTION + 5 }, (_, n) => ({
      amount: 1,
      date: '2027-02-01',
      type: 'expense',
      description: `shop ${String.fromCharCode(97 + n)}x`,
      category: 'Food',
    }));
    await h.call('import_account_statement', { account: 'Bank', items });

    const list1 = await list({ limit: 1 });
    const [imported] = list1.items;
    expect(imported?.changes).toHaveLength(MAX_CHANGES_PER_ACTION);
    expect(imported?.changeCount).toBeGreaterThan(MAX_CHANGES_PER_ACTION);
    expect(imported?.changes.every((change) => !change.detail)).toBe(true);
    expect(imported?.counts).toEqual([{ type: 'transaction', change: 'created', count: items.length }]);

    const pages = await walk({ action: imported!.id, limit: 7 });
    const changes = pages.flatMap((action) => action.changes);
    expect(changes).toHaveLength(imported!.changeCount);
    expect(new Set(changes.map((change) => JSON.stringify([change.type, change.id]))).size).toBe(changes.length);
    const firstDetail = changes.findIndex((change) => change.detail);
    expect(firstDetail).toBe(items.length);
    expect(changes.slice(firstDetail).every((change) => change.detail)).toBe(true);

    const onlyRules = await list({ action: imported!.id, type: 'merchant' });
    expect(onlyRules.items[0]?.counts).toEqual([expect.objectContaining({ type: 'merchant' })]);

    const actionCursor = list1.nextCursor!;
    const changeCursor = (await list({ action: imported!.id, limit: 1 })).nextCursor!;
    const refused = [
      { cursor: changeCursor },
      { action: imported!.id, cursor: actionCursor },
      { action: 'another', cursor: changeCursor },
      { cursor: 'not-a-cursor' },
    ];
    for (const args of refused) {
      const res = await get(args);
      expect(res.status).toBe(422);
      expect(res.body.error.issues[0]).toContain('cursor');
    }
  });
});

describe('what a reference reads as', () => {
  it('cuts a long set in a list, says how many are left out, and keeps it whole for the action', async () => {
    at('2027-03-01T12:00:00.000Z');
    const names = Array.from({ length: MAX_LISTED_REFERENCES + 3 }, (_, n) => `many-${n}`);
    for (const name of names) await h.call('create_tag', { name });
    await h.call('create_account', { name: 'Tagging', initialBalance: 100 });
    const made = await h.call('add_account_expense', {
      account: 'Tagging',
      amount: 1,
      date: '2027-03-01',
      description: 'much tagged',
      tags: names,
    });

    const [listed] = (await list({ record: made.transaction.id })).items;
    const [whole] = (await list({ record: made.transaction.id, action: listed!.id })).items;

    const tagsOf = (action: ActionView | undefined) =>
      action?.changes[0]?.fields.find((field) => field.field === 'tags') as { added: unknown[]; more?: number };
    expect(tagsOf(listed)).toMatchObject({ more: 3 });
    expect(tagsOf(listed).added).toHaveLength(MAX_LISTED_REFERENCES);
    expect(tagsOf(whole).added).toHaveLength(names.length);
    expect(tagsOf(whole)).not.toHaveProperty('more');
  });

  it("names a default category in the person's language", async () => {
    at('2027-04-01T12:00:00.000Z');
    await h.call('create_account', { name: 'Comida', initialBalance: 1 });
    const made = await h.call('add_account_expense', {
      account: 'Comida',
      amount: 1,
      date: '2027-04-01',
      description: 'almoço',
      category: 'Food',
    });
    await h.call('set_locale', { locale: 'pt', source: 'explicit' });

    const [action] = (await list({ record: made.transaction.id })).items;

    expect(action?.changes[0]?.fields).toContainEqual({
      field: 'category',
      to: { id: expect.any(String), name: 'Alimentação' },
    });
    expect(action?.changes[0]?.fields).toContainEqual({ field: 'type', to: 'expense' });
  });
});
