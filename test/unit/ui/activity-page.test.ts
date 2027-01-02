import { getTableColumns } from 'drizzle-orm';
import * as R from 'remeda';
import { describe, expect, it } from 'vitest';
import { RECORDED_ENTITIES } from '../../../src/diplomat/db/history/entities.js';
import { AccountType } from '../../../src/models/account.js';
import { PrincipalVia } from '../../../src/models/auth/principal.js';
import { BillStatus } from '../../../src/models/bill.js';
import { BudgetKind, BudgetPeriod } from '../../../src/models/budget.js';
import { CategoryKind } from '../../../src/models/category.js';
import { validation } from '../../../src/models/error.js';
import { HistoryChangeKind, HistoryField, HistoryRecordType, SnapshotKind } from '../../../src/models/history.js';
import { AssetClass, AssetPricing } from '../../../src/models/investment/asset.js';
import { InvestmentEventType } from '../../../src/models/investment/core.js';
import { Locale } from '../../../src/models/locale.js';
import { RecurringPeriod } from '../../../src/models/recurring.js';
import { TransactionStatus, TransactionType } from '../../../src/models/transaction.js';
import { contract, PATH, STATUS } from './api-contract.js';
import { later, LANGUAGES, loadFragment, messagesOf, tableOf, type Fragment } from './fragment-sandbox.js';

// ui/dashboards/activity.html against GET /api/changes: what it asks for, how it words each change, and that nothing
// the records hold is read as markup.

const html = (fragment: Fragment, id: string) => fragment.document.getElementById(id).innerHTML as string;
const textOf = (fragment: Fragment, id: string) => fragment.document.getElementById(id).textContent as string;
const element = (fragment: Fragment, id: string) => fragment.document.getElementById(id);
const plain = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([:;,)])/g, '$1')
    .trim();

const AT = '2026-03-02T14:02:00.000Z';

const editedAmount = {
  type: 'transaction',
  id: 'tx-1',
  label: 'Uber',
  change: 'edited',
  currency: 'BRL',
  fields: [{ field: 'amount', from: 15.27, to: 51.27 }],
};

const action = (over: Record<string, unknown> = {}) => ({
  id: 'act-1',
  at: AT,
  caller: { via: 'token', name: 'Muse' },
  counts: [{ type: 'transaction', change: 'edited', count: 1 }],
  changes: [editedAmount],
  changeCount: 1,
  ...over,
});

const CALLERS = [{ via: 'token', name: 'Muse' }, { via: 'owner' }];
const pageOf = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, callers: CALLERS, ...over });

const serving = (answer: unknown) => contract().serve('GET', PATH.changes, answer);

const opened = async (api = serving(pageOf([action()])), locale = 'en-US') => {
  const fragment = loadFragment('activity', { locale });
  fragment.sandbox.fetch = api.fetch;
  await fragment.scope.loadActivity();
  return { fragment, api };
};

const list = (fragment: Fragment) => plain(html(fragment, 'activity-list'));

const FIRST_PAGE = `${PATH.changes}?limit=20`;
const actionUrl = (more = '') => `${PATH.changes}?action=act-1&limit=20${more}`;

describe('activity.html lists what changed', () => {
  it('words a single edit with its old and new value, and reads only what the API sends', async () => {
    const { fragment, api } = await opened();

    expect(list(fragment)).toContain('Muse');
    expect(list(fragment)).toContain('Edited Uber (transaction): amount: R$15.27 → R$51.27');
    expect(api.sent).toEqual([{ method: 'GET', url: FIRST_PAGE, body: undefined }]);
    expect(api.violations()).toEqual([]);
  });

  it('counts an action with several changes', async () => {
    const counts = [
      { type: 'transaction', change: 'created', count: 120 },
      { type: 'bill', change: 'edited', count: 1 },
    ];
    const { fragment } = await opened(serving(pageOf([action({ counts, changeCount: 121 })])));

    expect(list(fragment)).toContain('Added 120 transactions, edited 1 bill');
  });

  it('names a new record with its main values, without repeating its own name', async () => {
    const changes = [
      {
        type: 'budget',
        id: 'b-1',
        label: 'Food',
        change: 'created',
        currency: 'BRL',
        fields: [
          { field: 'category', to: { id: 'c-1', name: 'Food' } },
          { field: 'limit', to: 900 },
          { field: 'period', to: 'monthly' },
        ],
      },
    ];
    const counts = [{ type: 'budget', change: 'created', count: 1 }];
    const { fragment } = await opened(serving(pageOf([action({ changes, counts })])));

    expect(list(fragment)).toContain('Added Food (budget): R$900.00; Monthly');
  });

  it('words the owner, who has no name', async () => {
    const { fragment } = await opened(serving(pageOf([action({ caller: { via: 'owner' } })])));

    expect(list(fragment)).toContain('On this computer');
  });

  it('dates a line today, yesterday or by its date', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const items = [0, 1, 40].map((days) => action({ id: `act-${days}`, at: daysAgo(days) }));
    const { fragment } = await opened(serving(pageOf(items)));

    const times = [...html(fragment, 'activity-list').matchAll(/activity-time">([^<]*)</g)].map((match) => match[1]);
    expect(times[0]).toMatch(/^Today /);
    expect(times[1]).toMatch(/^Yesterday /);
    expect(times[2]).not.toMatch(/Today|Yesterday/);
  });

  it('says that there is nothing yet, or that nothing matches', async () => {
    const { fragment } = await opened(serving(pageOf([])));
    expect(textOf(fragment, 'activity-state')).toBe('Nothing yet. Changes to your records will show here.');

    element(fragment, 'filter-type').value = 'tag';
    await fragment.scope.applyFilters();
    expect(textOf(fragment, 'activity-state')).toBe('Nothing matches these filters.');
  });

  it.each([
    ['en-US', 'Nothing matches these filters.', 'choose “Signed in on the web” in “Who”.'],
    ['pt-BR', 'Nada corresponde a esses filtros.', 'escolha “Login no navegador” em “Quem”.'],
    ['es', 'Nada coincide con estos filtros.', 'elige “Sesión en el navegador” en “Quién”.'],
  ])('says where browser changes are when a name finds nothing (%s)', async (locale, nothing, step) => {
    const callers = [{ via: 'session' }, { via: 'session', name: 'ana' }];
    const { fragment } = await opened(serving(pageOf([], { callers })), locale);

    element(fragment, 'filter-who').value = JSON.stringify({ who: 'ana', via: 'session' });
    await fragment.scope.applyFilters();

    expect(textOf(fragment, 'activity-state')).toContain(nothing);
    expect(textOf(fragment, 'activity-state')).toContain(step);
  });

  it.each([
    ['there are none without a name', CALLERS],
    ['the name is a token', [...CALLERS, { via: 'session' }]],
  ])('does not point at browser changes when %s', async (_why, callers) => {
    const { fragment } = await opened(serving(pageOf([], { callers })));

    element(fragment, 'filter-who').value = JSON.stringify({ who: 'Muse', via: 'token' });
    await fragment.scope.applyFilters();

    expect(textOf(fragment, 'activity-state')).toBe('Nothing matches these filters.');
  });

  it('points at browser changes as soon as the first one arrives', async () => {
    const named = [{ via: 'session', name: 'ana' }];
    const { fragment } = await opened(serving(pageOf([], { callers: named })));
    element(fragment, 'filter-who').value = JSON.stringify({ who: 'ana', via: 'session' });
    await fragment.scope.applyFilters();
    expect(textOf(fragment, 'activity-state')).toBe('Nothing matches these filters.');

    fragment.sandbox.fetch = serving(pageOf([], { callers: [...named, { via: 'session' }] })).fetch;
    await fragment.scope.lookForNewActivity(() => true);

    expect(textOf(fragment, 'activity-state')).toContain('choose “Signed in on the web” in “Who”.');
  });

  it('shows why a load was refused', async () => {
    const api = contract().refuse('GET', PATH.changes, STATUS.unprocessable, validation(['bad cursor']));
    const { fragment } = await opened(api);

    expect(textOf(fragment, 'activity-state')).toBe('bad cursor');
    expect(messagesOf(fragment)).toEqual(['bad cursor']);
  });
});

describe('activity.html escapes what people and clients typed', () => {
  const HOSTILE = '<img src=x onerror=alert(1)>"\'';

  it('in names, values, notes, sets and caller names', async () => {
    const changes = [
      {
        type: 'transaction',
        id: HOSTILE,
        label: HOSTILE,
        change: 'edited',
        fields: [
          { field: 'note', from: HOSTILE, to: `${HOSTILE}2` },
          { field: 'account', to: { id: 'a', name: HOSTILE } },
          { field: 'tags', added: [{ id: 't', name: HOSTILE }] },
          { field: 'status', to: HOSTILE },
        ],
      },
    ];
    const items = [action({ caller: { via: 'token', name: HOSTILE }, changes })];
    const api = serving((url: string) =>
      url.includes('action=') ? { items } : pageOf(items, { callers: [{ via: 'token', name: HOSTILE }] }),
    );
    const { fragment } = await opened(api);
    await fragment.scope.toggleAction('act-1');

    const markup = html(fragment, 'activity-list') + html(fragment, 'filter-who');
    expect(markup).not.toContain('<img');
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(markup).not.toMatch(/data-name="[^"]*<|data-id="[^"]*</);
  });
});

describe('activity.html opens an action', () => {
  const created = {
    type: 'transaction',
    id: 'tx-2',
    label: 'Coffee',
    change: 'created',
    currency: 'BRL',
    fields: [{ field: 'amount', to: 8 }],
  };
  const learned = {
    type: 'merchant',
    id: 'coffee',
    label: 'coffee',
    change: 'created',
    detail: true,
    fields: [{ field: 'merchant', to: 'coffee' }],
  };
  const dashboard = {
    type: 'dashboard',
    id: 'd-1',
    label: 'trip',
    change: 'edited',
    fields: [{ field: 'content', contentChanged: true }],
  };
  const tag = {
    type: 'tag',
    id: 'g-1',
    label: 'travel',
    change: 'deleted',
    fields: [{ field: 'transactions', removed: [{ id: 'tx-1', name: 'Uber' }], more: 3 }],
  };
  const twoPages = (url: string) => {
    if (!url.includes('action=')) return pageOf([action({ changeCount: 4 })]);
    return url.includes('cursor=')
      ? { items: [action({ changes: [dashboard, tag], changeCount: 4 })] }
      : { items: [action({ changes: [created, learned], changeCount: 4 })], nextCursor: 'more' };
  };

  it('offers more without a number once the changes left can no longer be counted', async () => {
    const shrunk = (url: string) =>
      url.includes('action=')
        ? { items: [action({ changes: [created, learned], changeCount: 1 })], nextCursor: 'more' }
        : pageOf([action({ changeCount: 4 })]);
    const { fragment } = await opened(serving(shrunk));

    await fragment.scope.toggleAction('act-1');

    expect(list(fragment)).toContain('Load more');
    expect(list(fragment)).not.toContain('left)');
  });

  it('reads its changes a page at a time and marks what was made on the way', async () => {
    const { fragment, api } = await opened(serving(twoPages));

    await fragment.scope.toggleAction('act-1');
    expect(list(fragment)).toContain('Added Coffee (transaction) Amount R$8.00');
    expect(list(fragment)).toContain('Added coffee (merchant) made on the way');
    expect(list(fragment)).toContain('Load more changes (2 left)');

    await fragment.scope.loadChanges('act-1');
    expect(list(fragment)).toContain('Edited trip (dashboard) Content content changed');
    expect(list(fragment)).toContain('Transactions removed Uber; and 3 more');
    expect(list(fragment)).not.toContain('Load more changes');
    expect(api.sent.map((request) => request.url)).toEqual([FIRST_PAGE, actionUrl(), actionUrl('&cursor=more')]);
    expect(api.violations()).toEqual([]);
  });

  it('closes again', async () => {
    const { fragment } = await opened(serving(twoPages));

    await fragment.scope.toggleAction('act-1');
    await fragment.scope.toggleAction('act-1');

    expect(html(fragment, 'activity-list')).not.toContain('activity-details');
    expect(html(fragment, 'activity-list')).toContain('aria-expanded="false"');
  });

  it('keeps the changes already read when more of them cannot be read', async () => {
    const { fragment, api } = await opened(serving(twoPages));
    await fragment.scope.toggleAction('act-1');
    api.refuse('GET', PATH.changes, STATUS.unprocessable, validation(['nope']));

    await fragment.scope.loadChanges('act-1');
    await fragment.scope.loadChanges('act-1');

    expect(list(fragment)).toContain('Added Coffee (transaction)');
    expect(list(fragment)).toContain('Load more changes (2 left)');
    expect(messagesOf(fragment)).toEqual(['nope', 'nope']);
  });

  it('closes the line and says why when its changes cannot be read', async () => {
    const { fragment, api } = await opened();
    api.refuse('GET', PATH.changes, STATUS.unprocessable, validation(['nope']));

    await fragment.scope.toggleAction('act-1');

    expect(html(fragment, 'activity-list')).not.toContain('activity-details');
    expect(messagesOf(fragment)).toEqual(['nope']);
  });
});

describe('activity.html filters', () => {
  const queryOf = (url: string | undefined) => {
    const { limit: _limit, ...filters } = Object.fromEntries(new URL(url ?? '', 'http://x').searchParams);
    return filters;
  };

  it('asks for who, the days and the record type, and can drop them all', async () => {
    const { fragment, api } = await opened();

    element(fragment, 'filter-who').value = JSON.stringify({ who: 'Muse', via: 'token' });
    element(fragment, 'filter-from').value = '2026-03-01';
    element(fragment, 'filter-to').value = '2026-03-31';
    element(fragment, 'filter-type').value = 'transaction';
    await fragment.scope.applyFilters();

    expect(queryOf(api.sent.at(-1)?.url)).toEqual({
      who: 'Muse',
      via: 'token',
      from: '2026-03-01',
      to: '2026-03-31',
      type: 'transaction',
    });
    await fragment.scope.clearFilters();
    expect(api.sent.at(-1)?.url).toBe(FIRST_PAGE);
    expect(api.violations()).toEqual([]);
  });

  it('does not ask again when nothing about the filters changed', async () => {
    const { fragment, api } = await opened();

    await fragment.scope.applyFilters();

    expect(api.sent).toHaveLength(1);
  });

  it('shows one record’s history by its name, and goes back to the filters it left', async () => {
    const { fragment, api } = await opened();
    element(fragment, 'filter-type').value = 'transaction';
    await fragment.scope.applyFilters();

    await fragment.scope.showRecord('tx-1', 'Uber');
    expect(queryOf(api.sent.at(-1)?.url)).toEqual({ record: 'tx-1' });
    expect(textOf(fragment, 'activity-record-title')).toBe('History of Uber');
    expect(element(fragment, 'activity-record').hidden).toBe(false);

    await fragment.scope.leaveRecord();
    expect(queryOf(api.sent.at(-1)?.url)).toEqual({ type: 'transaction' });
    expect(element(fragment, 'activity-record').hidden).toBe(true);
  });

  it('starts from the filters in the page address, ignoring a type that is not one', async () => {
    const { fragment, api } = await opened();
    fragment.sandbox.location.search = '?record=tx-1&type=nonsense';

    fragment.reload();
    await later(0);

    expect(api.sent.at(-1)?.url).toBe(`${PATH.changes}?record=tx-1&limit=20`);
    expect(textOf(fragment, 'activity-record-title')).toBe('History of Uber');
  });

  it('tells apart two ways in under one name', async () => {
    const callers = [
      { via: 'token', name: 'Muse' },
      { via: 'stdio', name: 'Muse' },
    ];
    const { fragment } = await opened(serving(pageOf([action()], { callers })));

    expect(plain(html(fragment, 'filter-who'))).toContain('Muse · Access token Muse · Connected app');
  });

  it('lists the browser, which has no name, beside an older entry that kept a username, and selects each', async () => {
    const callers = [{ via: 'session' }, { via: 'session', name: 'ana' }];
    const { fragment, api } = await opened(serving(pageOf([action()], { callers })));
    const options = () => html(fragment, 'filter-who');
    expect(options()).toContain('{&quot;via&quot;:&quot;session&quot;}');
    expect(options()).toContain('>ana</option>');

    for (const chosen of [{ via: 'session' }, { who: 'ana', via: 'session' }]) {
      element(fragment, 'filter-who').value = JSON.stringify(chosen);
      await fragment.scope.applyFilters();
      expect(queryOf(api.sent.at(-1)?.url)).toEqual(chosen);
      expect(element(fragment, 'filter-who').value).toBe(JSON.stringify(chosen));
    }
  });
});

describe('activity.html loads older actions', () => {
  it('adds them under the ones on screen', async () => {
    const api = serving((url: string) =>
      url.includes('cursor=')
        ? { items: [action({ id: 'act-0', caller: { via: 'owner' } })] }
        : pageOf([action()], { nextCursor: 'older' }),
    );
    const { fragment } = await opened(api);
    expect(element(fragment, 'activity-more').hidden).toBe(false);

    await fragment.scope.loadOlder();

    expect(api.sent.at(-1)?.url).toBe(`${PATH.changes}?limit=20&cursor=older`);
    expect(list(fragment)).toContain('Muse');
    expect(list(fragment)).toContain('On this computer');
    expect(element(fragment, 'activity-more').hidden).toBe(true);
    expect(api.violations()).toEqual([]);
  });
});

describe('activity.html while a new list is on its way', () => {
  it('drops the older-page button, whose cursor belongs to the list being replaced', async () => {
    const { fragment } = await opened(serving(pageOf([action()], { nextCursor: 'older' })));
    expect(element(fragment, 'activity-more').hidden).toBe(false);

    const api = serving(pageOf([action()]));
    fragment.sandbox.fetch = api.fetch;
    const loading = fragment.scope.loadActivity();

    expect(element(fragment, 'activity-more').hidden).toBe(true);
    await loading;
  });
});

const lookAsTheTimerDoes = (fragment: Fragment) => fragment.scope.lookForNewActivity(fragment.sandbox.PATTY.current());

// The page's timer, run by hand.
const heldTimers = (fragment: Fragment) => {
  const due = new Map<number, () => void>();
  let next = 0;
  fragment.sandbox.setTimeout = (run: () => void) => {
    due.set(++next, run);
    return next;
  };
  fragment.sandbox.clearTimeout = (id: number) => void due.delete(id);
  return async () => {
    const running = [...due.values()];
    due.clear();
    running.forEach((run) => run());
    await later(0);
  };
};

type Answer = { resolve: (page: unknown) => void; reject: () => void };

const holdRequests = (fragment: Fragment) => {
  const answers: Answer[] = [];
  fragment.sandbox.fetch = (_url: string, init?: { signal?: AbortSignal }) =>
    new Promise((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      answers.push({
        resolve: (page) => resolve({ ok: true, json: async () => page }),
        reject: () => reject(new TypeError('Failed to fetch')),
      });
    });
  return answers;
};

describe('activity.html when something changes elsewhere', () => {
  const newer = action({ id: 'act-2', caller: { via: 'token', name: 'Later' } });
  const changed = async (prepare: (fragment: Fragment) => unknown = () => undefined) => {
    let items = [action()];
    const api = serving(() => pageOf(items, { nextCursor: 'older' }));
    const { fragment } = await opened(api);
    await prepare(fragment);
    items = [newer, ...items];
    await lookAsTheTimerDoes(fragment);
    return fragment;
  };

  it('listens for every write, and looks once for several in a row', async () => {
    const { fragment, api } = await opened();
    const elapse = heldTimers(fragment);

    fragment.sandbox.onAppDataChanged(['anything']);
    fragment.sandbox.onAppDataChanged(['anything']);
    fragment.sandbox.onAppDataChanged(['else']);
    expect(api.sent).toHaveLength(1);
    await elapse();

    expect(api.sent).toHaveLength(2);
  });

  it('never looks twice at once, and looks again for what changed in the meantime', async () => {
    const { fragment } = await opened();
    const elapse = heldTimers(fragment);
    const answers: (() => void)[] = [];
    let items = [action()];
    fragment.sandbox.fetch = () => {
      const page = pageOf(items);
      return new Promise((resolve) => answers.push(() => resolve({ ok: true, json: async () => page })));
    };

    fragment.sandbox.onAppDataChanged([]);
    await elapse();
    items = [newer, ...items];
    fragment.sandbox.onAppDataChanged([]);
    await elapse();
    expect(answers).toHaveLength(1);

    answers[0]!();
    await later(0);
    expect(answers).toHaveLength(2);
    answers[1]!();
    await later(0);
    expect(list(fragment)).toContain('Later');
  });

  it.each([
    ['an action below the top grew', (first: unknown, second: object) => [first, { ...second, changeCount: 2 }]],
    [
      'an action that started earlier appears below the top',
      (first: unknown, second: unknown) => [first, action({ id: 'act-slow' }), second],
    ],
  ])('notices that %s', async (_case, change) => {
    const [first, second] = [action({ id: 'act-top' }), action({ id: 'act-low' })];
    let items: unknown[] = [first, second];
    const { fragment } = await opened(serving(() => pageOf(items)));
    await fragment.scope.toggleAction('act-top');
    items = change(first, second);

    await lookAsTheTimerDoes(fragment);

    expect(element(fragment, 'activity-new').hidden).toBe(false);
  });

  it('shows it at once while nothing is open and no older page was loaded', async () => {
    const fragment = await changed();

    expect(list(fragment)).toContain('Later');
    expect(element(fragment, 'activity-new').hidden).toBe(true);
  });

  it.each([
    ['a line is open', (fragment: Fragment) => fragment.scope.toggleAction('act-1')],
    ['older actions were loaded', (fragment: Fragment) => fragment.scope.loadOlder()],
  ])('only offers it while %s', async (_case, prepare) => {
    const fragment = await changed(prepare);

    expect(list(fragment)).not.toContain('Later');
    expect(element(fragment, 'activity-new').hidden).toBe(false);
  });

  it('says nothing when the history did not move', async () => {
    const { fragment } = await opened();
    await fragment.scope.toggleAction('act-1');
    element(fragment, 'activity-new').hidden = true;

    await lookAsTheTimerDoes(fragment);

    expect(element(fragment, 'activity-new').hidden).toBe(true);
  });

  it('leaves a replacement page alone when an answer arrives late', async () => {
    let items = [action()];
    const { fragment } = await opened(serving(() => pageOf(items)));
    items = [newer, ...items];
    const pending = lookAsTheTimerDoes(fragment);
    element(fragment, 'activity-list').innerHTML = 'replacement';
    fragment.supersede();

    await pending;

    expect(html(fragment, 'activity-list')).toBe('replacement');
  });

  it.each([
    ['load', 'loadActivity', (answer: Answer) => answer.resolve(pageOf([newer]))],
    ['load that fails', 'loadActivity', (answer: Answer) => answer.reject()],
    ['older page', 'loadOlder', (answer: Answer) => answer.resolve(pageOf([newer]))],
    ['older page that fails', 'loadOlder', (answer: Answer) => answer.reject()],
  ])('leaves a replacement page alone when a %s answers late', async (_case, read, late) => {
    const { fragment } = await opened(serving(pageOf([action()], { nextCursor: 'older' })));
    const answers = holdRequests(fragment);
    const pending = fragment.scope[read]!();
    element(fragment, 'activity-list').innerHTML = 'replacement';
    fragment.supersede();

    late(answers[0]!);
    await pending;

    expect(html(fragment, 'activity-list')).toBe('replacement');
    expect(messagesOf(fragment)).toEqual([]);
  });

  it('offers someone new in the filter even when the list shown is the same', async () => {
    let callers: unknown[] = CALLERS;
    const { fragment } = await opened(serving(() => pageOf([action()], { callers })));
    callers = [...CALLERS, { via: 'token', name: 'Newcomer' }];

    await lookAsTheTimerDoes(fragment);

    expect(html(fragment, 'filter-who')).toContain('Newcomer');
  });

  it('applies changes by itself again after a reload that failed', async () => {
    let items = [action()];
    const api = serving(() => pageOf(items, { nextCursor: 'older' }));
    const { fragment } = await opened(api);
    await fragment.scope.loadOlder();
    const answers = holdRequests(fragment);
    const reload = fragment.scope.loadActivity();
    answers[0]!.reject();
    await reload;
    fragment.sandbox.fetch = api.fetch;
    items = [action({ id: 'act-2', caller: { via: 'token', name: 'Later' } })];

    await lookAsTheTimerDoes(fragment);

    expect(list(fragment)).toContain('Later');
  });

  it('drops a way in the address names that does not exist', async () => {
    const { fragment, api } = await opened();
    fragment.sandbox.location.search = '?via=garbage';
    fragment.reload();
    await later(0);

    expect(api.sent.at(-1)?.url).toBe(FIRST_PAGE);
    expect(html(fragment, 'filter-who')).not.toContain('via_garbage');
  });

  it('asks nothing for a timer that fires after the page was replaced', async () => {
    const { fragment, api } = await opened();
    const elapse = heldTimers(fragment);
    fragment.sandbox.onAppDataChanged([]);
    fragment.supersede();

    await elapse();

    expect(api.sent).toHaveLength(1);
  });

  it('does not look again for a page replaced while it was looking', async () => {
    const { fragment } = await opened();
    const elapse = heldTimers(fragment);
    const answers = holdRequests(fragment);
    fragment.sandbox.onAppDataChanged([]);
    await elapse();
    fragment.sandbox.onAppDataChanged([]);
    await elapse();
    fragment.supersede();

    answers[0]!.resolve(pageOf([newer]));
    await later(0);

    expect(answers).toHaveLength(1);
  });

  it('looks after two seconds of writes that never pause', async () => {
    const { fragment, api } = await opened();
    let now = 0;
    let due: { at: number; run: () => void } | undefined;
    fragment.sandbox.Date = class extends Date {
      static override now() {
        return now;
      }
    };
    fragment.sandbox.setTimeout = (run: () => void, ms: number) => void (due = { at: now + ms, run });
    fragment.sandbox.clearTimeout = () => undefined;

    const writeEvery = 300;
    const looked: number[] = [];
    for (; now <= 2400; now += 100) {
      if (due && now >= due.at) {
        due.run();
        due = undefined;
        looked.push(now);
      }
      if (now % writeEvery === 0) fragment.sandbox.onAppDataChanged([]);
    }
    await later(0);

    expect(looked).toEqual([2000]);
    expect(api.sent).toHaveLength(2);
  });

  it('gives a read up after a while, so that a later write is looked for again', async () => {
    const { fragment } = await opened();
    const elapse = heldTimers(fragment);
    const limits: number[] = [];
    const clocks: AbortController[] = [];
    fragment.sandbox.AbortSignal = {
      timeout: (ms: number) => {
        limits.push(ms);
        clocks.push(new AbortController());
        return clocks.at(-1)!.signal;
      },
    };
    const answers = holdRequests(fragment);
    fragment.sandbox.onAppDataChanged([]);
    await elapse();

    clocks[0]!.abort();
    await later(0);
    fragment.sandbox.onAppDataChanged([]);
    await elapse();

    expect(limits).toEqual([15000, 15000]);
    expect(answers).toHaveLength(2);
  });

  it('says that the first load failed when it is never answered', async () => {
    const fragment = loadFragment('activity');
    const clock = new AbortController();
    fragment.sandbox.AbortSignal = { timeout: () => clock.signal };
    holdRequests(fragment);
    const loading = fragment.scope.loadActivity();

    clock.abort();
    await loading;

    expect(textOf(fragment, 'activity-state')).toBe('Could not load the activity.');
  });

  it('only offers what it finds while an older page is being read, which is then added', async () => {
    const { fragment } = await opened(serving(pageOf([action()], { nextCursor: 'older' })));
    const answers = holdRequests(fragment);
    const looking = lookAsTheTimerDoes(fragment);
    const older = fragment.scope.loadOlder();

    answers[0]!.resolve(pageOf([newer, action()], { nextCursor: 'older' }));
    await looking;
    answers[1]!.resolve(pageOf([action({ id: 'act-0', caller: { via: 'token', name: 'Oldest' } })]));
    await older;

    expect(list(fragment)).toContain('Oldest');
    expect(list(fragment)).not.toContain('Later');
    expect(element(fragment, 'activity-new').hidden).toBe(false);
  });

  it.each([
    [
      'the filters changed while an older page of the replaced list was on its way',
      async (fragment: Fragment) => {
        const answers = holdRequests(fragment);
        void fragment.scope.loadOlder();
        element(fragment, 'filter-type').value = 'tag';
        const filtering = fragment.scope.applyFilters();
        answers[1]!.resolve(pageOf([action()], { nextCursor: 'older' }));
        await filtering;
      },
    ],
    [
      'an older page was refused',
      async (fragment: Fragment) => {
        const answers = holdRequests(fragment);
        const older = fragment.scope.loadOlder();
        answers[0]!.reject();
        await older;
      },
    ],
  ])('updates the list by itself after %s', async (_case, prepare) => {
    let items = [action()];
    const api = serving(() => pageOf(items, { nextCursor: 'older' }));
    const { fragment } = await opened(api);
    await prepare(fragment);
    fragment.sandbox.fetch = api.fetch;
    items = [newer, ...items];

    await lookAsTheTimerDoes(fragment);

    expect(list(fragment)).toContain('Later');
    expect(element(fragment, 'activity-new').hidden).toBe(true);
  });

  it('gives the keyboard back to the control it was on after redrawing', async () => {
    let items = [action()];
    const { fragment } = await opened(serving(() => pageOf(items)));
    const link = element(fragment, 'activity-name-act-1');
    const focused: unknown[] = [];
    Object.assign(link, { focus: (options: unknown) => void focused.push(options) });
    (fragment.document as unknown as { activeElement: object }).activeElement = link;
    expect(html(fragment, 'activity-list')).toContain('id="activity-name-act-1"');
    items = [newer, ...items];

    await lookAsTheTimerDoes(fragment);

    expect(list(fragment)).toContain('Later');
    expect(focused).toEqual([{ preventScroll: true }]);
  });
});

describe('activity.html when an answer is no longer wanted', () => {
  const stale = pageOf([action({ id: 'act-stale', caller: { via: 'token', name: 'Stale' } })]);
  const fresh = pageOf([action({ id: 'act-fresh', caller: { via: 'token', name: 'Fresh' } })]);

  it.each([
    ['page', (answer: Answer) => answer.resolve(stale)],
    ['failure', (answer: Answer) => answer.reject()],
  ])('drops the %s of a load that a newer load replaced', async (_case, late) => {
    const { fragment } = await opened();
    const answers = holdRequests(fragment);
    const first = fragment.scope.loadActivity();
    const second = fragment.scope.loadActivity();

    answers[1]!.resolve(fresh);
    await second;
    late(answers[0]!);
    await first;

    expect(list(fragment)).toContain('Fresh');
    expect(list(fragment)).not.toContain('Stale');
    expect(textOf(fragment, 'activity-state')).toBe('');
    expect(messagesOf(fragment)).toEqual([]);
  });

  it('drops an older page asked for by the list that was replaced', async () => {
    const { fragment } = await opened(serving(pageOf([action()], { nextCursor: 'older' })));
    const answers = holdRequests(fragment);
    const older = fragment.scope.loadOlder();
    const reload = fragment.scope.loadActivity();
    answers[1]!.resolve(fresh);
    await reload;

    answers[0]!.resolve(stale);
    await older;

    expect(list(fragment)).not.toContain('Stale');
  });

  it('drops a load that answers after a look replaced the list', async () => {
    const { fragment } = await opened();
    const answers = holdRequests(fragment);
    const loading = fragment.scope.loadActivity();
    const looking = lookAsTheTimerDoes(fragment);
    answers[1]!.resolve(fresh);
    await looking;

    answers[0]!.resolve(stale);
    await loading;

    expect(list(fragment)).toContain('Fresh');
    expect(list(fragment)).not.toContain('Stale');
  });

  it('drops a look that a filter change overtook', async () => {
    const { fragment } = await opened();
    const answers = holdRequests(fragment);
    const looking = lookAsTheTimerDoes(fragment);
    element(fragment, 'filter-type').value = 'tag';
    const loading = fragment.scope.applyFilters();
    answers[1]!.resolve(fresh);
    await loading;

    answers[0]!.resolve(stale);
    await looking;

    expect(list(fragment)).toContain('Fresh');
    expect(list(fragment)).not.toContain('Stale');
  });

  it('says nothing when the older page of a replaced list fails', async () => {
    const { fragment } = await opened(serving(pageOf([action()], { nextCursor: 'older' })));
    const answers = holdRequests(fragment);
    const older = fragment.scope.loadOlder();
    const reload = fragment.scope.loadActivity();
    answers[1]!.resolve(fresh);
    await reload;

    answers[0]!.reject();
    await older;

    expect(messagesOf(fragment)).toEqual([]);
  });

  it.each([
    ['changes', (answer: Answer) => answer.resolve({ items: [action()] })],
    ['failure', (answer: Answer) => answer.reject()],
  ])('keeps the %s of a line away from a page that replaced it', async (_case, late) => {
    const { fragment } = await opened();
    const answers = holdRequests(fragment);
    const opening = fragment.scope.toggleAction('act-1');
    element(fragment, 'activity-list').innerHTML = 'replacement';
    fragment.supersede();

    late(answers[0]!);
    await opening;

    expect(html(fragment, 'activity-list')).toBe('replacement');
    expect(messagesOf(fragment)).toEqual([]);
  });

  it('does not repeat an action that an older page brings again', async () => {
    const api = serving((url: string) =>
      url.includes('cursor=')
        ? { items: [action(), action({ id: 'act-0' })] }
        : pageOf([action()], { nextCursor: 'o' }),
    );
    const { fragment } = await opened(api);

    await fragment.scope.loadOlder();

    expect([...html(fragment, 'activity-list').matchAll(/<li /g)]).toHaveLength(2);
  });

  it('drops the changes of a line that was closed and opened again', async () => {
    const { fragment } = await opened();
    const answers = holdRequests(fragment);
    const first = fragment.scope.toggleAction('act-1');
    await fragment.scope.toggleAction('act-1');
    const second = fragment.scope.toggleAction('act-1');

    answers[1]!.resolve({ items: [action({ changes: [{ ...editedAmount, label: 'Kept' }] })] });
    await second;
    answers[0]!.resolve({ items: [action({ changes: [{ ...editedAmount, label: 'Dropped' }] })] });
    await first;

    expect(list(fragment)).toContain('Kept');
    expect(list(fragment)).not.toContain('Dropped');
  });

  it('keeps a reopened line open when the first request for it fails late', async () => {
    const { fragment } = await opened();
    const answers = holdRequests(fragment);
    const first = fragment.scope.toggleAction('act-1');
    await fragment.scope.toggleAction('act-1');
    const second = fragment.scope.toggleAction('act-1');
    answers[1]!.resolve({ items: [action()] });
    await second;

    answers[0]!.reject();
    await first;

    expect(html(fragment, 'activity-list')).toContain('activity-details');
    expect(messagesOf(fragment)).toEqual([]);
  });
});

describe('activity.html when a request fails', () => {
  it.each([
    ['does not get through', () => Promise.reject(new TypeError('Failed to fetch'))],
    [
      'is answered with something that is not JSON',
      () => Promise.resolve({ ok: true, json: async () => JSON.parse('<html>') }),
    ],
  ])('says so in the person’s language when it %s', async (_case, fetch) => {
    const fragment = loadFragment('activity', { locale: 'pt-BR' });
    fragment.sandbox.fetch = fetch;

    await fragment.scope.loadActivity();

    expect(textOf(fragment, 'activity-state')).toBe('Não foi possível carregar a atividade.');
    expect(messagesOf(fragment)).toEqual(['Não foi possível carregar a atividade.']);
  });
});

describe('activity.html opens an action that is no longer there', () => {
  it('says that it was cleared, not that it is loading', async () => {
    const { fragment } = await opened(
      serving((url: string) => (url.includes('action=') ? { items: [] } : pageOf([action()]))),
    );

    await fragment.scope.toggleAction('act-1');

    expect(list(fragment)).toContain('This is no longer in the history.');
    expect(list(fragment)).not.toContain('Loading');
  });
});

describe('activity.html opens an action under a filter', () => {
  it('reads the changes the line counted', async () => {
    const { fragment, api } = await opened();
    element(fragment, 'filter-who').value = JSON.stringify({ who: 'Muse', via: 'token' });
    element(fragment, 'filter-type').value = 'transaction';
    await fragment.scope.applyFilters();
    await fragment.scope.toggleAction('act-1');
    expect(api.sent.at(-1)?.url).toBe(actionUrl('&type=transaction'));

    await fragment.scope.showRecord('tx-1', 'Uber');
    await fragment.scope.toggleAction('act-1');
    expect(api.sent.at(-1)?.url).toBe(actionUrl('&record=tx-1'));
    expect(api.violations()).toEqual([]);
  });
});

describe('activity.html keeps what the person was doing', () => {
  it('leaves the keyboard on the line once its details arrive', async () => {
    const { fragment } = await opened();
    const toggle = element(fragment, 'activity-toggle-act-1');
    let focused = 0;
    toggle.focus = () => void (focused += 1);
    (fragment.document as unknown as { activeElement: object }).activeElement = toggle;

    await fragment.scope.toggleAction('act-1');

    // Once on opening, and again after the list is drawn with the details.
    expect(focused).toBe(2);
  });

  it('clears one day without the other', async () => {
    const { fragment, api } = await opened();
    element(fragment, 'filter-from').value = '2026-03-01';
    element(fragment, 'filter-to').value = '2026-03-31';
    await fragment.scope.applyFilters();
    expect(element(fragment, 'filter-from-clear').hidden).toBe(false);

    await fragment.scope.clearDay('filter-from');

    expect(api.sent.at(-1)?.url).toBe(`${PATH.changes}?to=2026-03-31&limit=20`);
    expect(element(fragment, 'filter-from-clear').hidden).toBe(true);
  });

  it('does not narrow a name from the address to one way in when another filter changes', async () => {
    const { fragment, api } = await opened();
    fragment.sandbox.location.search = '?who=Muse';
    fragment.reload();
    await later(0);

    element(fragment, 'filter-type').value = 'tag';
    await fragment.scope.applyFilters();

    expect(api.sent.at(-1)?.url).toBe(`${PATH.changes}?who=Muse&type=tag&limit=20`);
  });

  it('keeps a caller from the address that the history does not list', async () => {
    const { fragment, api } = await opened();
    fragment.sandbox.location.search = '?who=Ghost';
    fragment.reload();
    await later(0);

    expect(plain(html(fragment, 'filter-who'))).toContain('Ghost');
    element(fragment, 'filter-type').value = 'tag';
    await fragment.scope.applyFilters();

    expect(api.sent.at(-1)?.url).toBe(`${PATH.changes}?who=Ghost&type=tag&limit=20`);
  });
});

describe('activity.html words what the values do not say', () => {
  const change = (over: Record<string, unknown>) => ({ ...editedAmount, change: 'created', ...over });
  const single = async (type: string, over: Record<string, unknown>, locale?: string) => {
    const counts = [{ type, change: 'created', count: 1 }];
    const changes = [change({ type, ...over })];
    const { fragment } = await opened(serving(pageOf([action({ changes, counts })])), locale);
    return list(fragment);
  };

  it.each([
    ['en-US', 'en', 'Changed preferences'],
    ['pt-BR', 'pt', 'Alterou preferências'],
    ['es', 'es', 'Cambió las preferencias'],
  ])('words preferences as changed in %s, on the line and when opened', async (locale, _language, heading) => {
    const changes = [change({ type: 'settings', label: '', fields: [{ field: 'language', to: 'pt' }] })];
    const counts = [{ type: 'settings', change: 'created', count: 1 }];
    const { fragment } = await opened(serving(pageOf([action({ changes, counts })])), locale);
    expect(list(fragment)).toContain(`${heading}: Português`);

    await fragment.scope.toggleAction('act-1');

    expect(list(fragment).split(heading)).toHaveLength(3);
  });

  it('shows the first preferences set', async () => {
    const fields = [
      { field: 'language', to: 'pt' },
      { field: 'baseCurrency', to: 'BRL' },
    ];

    expect(await single('settings', { label: '', currency: undefined, fields })).toContain(
      'Changed preferences: Português; BRL',
    );
  });

  it.each([
    ['en-US', 'Changed preferences, edited 1 bill'],
    ['pt-BR', 'Alterou preferências, editou 1 fatura'],
    ['es', 'Cambió las preferencias, editó 1 factura'],
  ])('counts preferences without a number in %s', async (locale, sentence) => {
    const counts = [
      { type: 'settings', change: 'edited', count: 1 },
      { type: 'bill', change: 'edited', count: 1 },
    ];
    const { fragment } = await opened(serving(pageOf([action({ counts, changeCount: 2 })])), locale);

    expect(list(fragment)).toContain(sentence);
  });

  it('shows each side of an amount in its own currency when the currency changed too', async () => {
    const fields = [
      { field: 'currency', from: 'USD', to: 'BRL' },
      { field: 'amount', from: 1, to: 5 },
    ];
    const { fragment } = await opened(serving(pageOf([action({ changes: [{ ...editedAmount, fields }] })])));

    expect(list(fragment)).toContain('$1.00 → R$5.00');
  });

  it('keeps the digits of a unit price that the cents hide', async () => {
    const fields = [{ field: 'price', from: 9.4012, to: 9.4049 }];
    const { fragment } = await opened(
      serving(pageOf([action({ changes: [{ ...editedAmount, type: 'asset_price', fields }] })])),
    );

    expect(list(fragment)).toContain('R$9.4012 → R$9.4049');
  });

  it('names an investment event by its type and symbol, and a price by its symbol and instant', async () => {
    expect(await single('investment_event', { label: 'NU', eventType: 'buy', fields: [] })).toContain('Buy NU');
    expect(await single('asset_price', { label: 'NU', asOf: AT, fields: [] })).toContain(`NU [en-US] ${AT}`);
  });

  it('shows a label with spaces as it is', async () => {
    expect(await single('account', { label: 'My old bank 2026', fields: [] })).toContain('Added My old bank 2026');
  });

  it('calls an effective status "Efectuado" in es', () => {
    expect(tableOf(loadFragment('activity', { locale: 'es' }), 'es').value_status_effective).toBe('Efectuado');
  });
});

describe('activity.html and clearing', () => {
  const linkWith = (sessionControl: object | null) => {
    const fragment = loadFragment('activity', {
      beforeRun: (document) => void (document.querySelector = () => sessionControl as never),
    });
    return element(fragment, 'activity-clear').hidden;
  };

  it('offers it only where the shell has session controls, that is with sign-in on', () => {
    expect(linkWith({})).toBe(false);
    expect(linkWith(null)).toBe(true);
  });
});

describe('activity.html words', () => {
  // Currency codes are shown as they are.
  const CODE_FIELDS: string[] = [HistoryField.enum.currency, HistoryField.enum.baseCurrency];
  const MODEL_ENUMS: [string, readonly string[]][] = [
    ['type', [...AccountType.options, ...TransactionType.options, ...InvestmentEventType.options]],
    ['status', [...TransactionStatus.options, ...BillStatus.options]],
    ['period', [...BudgetPeriod.options, ...RecurringPeriod.options]],
    ['kind', [...CategoryKind.options, ...BudgetKind.options]],
    ['assetClass', AssetClass.options],
    ['pricing', AssetPricing.options],
    ['language', Locale.options],
  ];
  // Whatever a recorded column is limited to in the schema, so a new enum column cannot go without words.
  const columnEnums = Object.values(RECORDED_ENTITIES).flatMap(({ record }) =>
    Object.entries(record.own.rules).flatMap(([column, rule]) =>
      rule !== 'internal' && rule.kind === SnapshotKind.enum.scalar && !CODE_FIELDS.includes(rule.field)
        ? ((getTableColumns(record.own.table)[column]?.enumValues ?? []) as string[]).map(
            (value) => `value_${rule.field}_${value}`,
          )
        : [],
    ),
  );
  const needed = R.unique([
    ...HistoryRecordType.options.flatMap((type) => [`record_${type}_one`, `record_${type}_many`]),
    ...HistoryChangeKind.options.flatMap((change) => [`change_${change}`, `count_${change}`]),
    ...HistoryField.options.map((field) => `field_${field}`),
    'field_budget_kind',
    ...PrincipalVia.options.map((via) => `via_${via}`),
    ...MODEL_ENUMS.flatMap(([field, values]) => values.map((value) => `value_${field}_${value}`)),
    ...columnEnums,
  ]);

  it.each(LANGUAGES)('has in %s a text for everything a change can hold', (tag, key) => {
    const table = tableOf(loadFragment('activity', { locale: tag }), key);

    expect(needed.filter((entry) => !table[entry])).toEqual([]);
  });

  it('has the same keys in every language, and one for each the page asks for', () => {
    const fragment = loadFragment('activity');
    const keys = (language: string) => Object.keys(tableOf(fragment, language)).sort();

    expect(keys('pt')).toEqual(keys('en'));
    expect(keys('es')).toEqual(keys('en'));
  });

  it('keeps every way of signing in that an address can name', () => {
    expect([...(loadFragment('activity').scope.VIAS as string[])].sort()).toEqual([...PrincipalVia.options].sort());
  });

  it('offers every record type as a filter', () => {
    expect(loadFragment('activity').scope.RECORD_TYPES).toEqual(HistoryRecordType.options);
  });

  it.each([
    ['pt-BR', 'Editou Uber (lançamento): valor:'],
    ['es', 'Editó Uber (transacción): importe:'],
  ])('words a change in %s', async (tag, sentence) => {
    const { fragment } = await opened(serving(pageOf([action()])), tag);

    expect(list(fragment)).toContain(sentence);
  });

  it.each(['pt-BR', 'es'])('keeps a category’s word for its kind and gives a budget its own in %s', async (tag) => {
    const label = async (type: string, value: string) => {
      const made = action({
        counts: [{ type, change: 'created', count: 1 }],
        changes: [{ type, id: 'r-1', label: 'Food', change: 'created', fields: [{ field: 'kind', to: value }] }],
      });
      const { fragment } = await opened(serving(pageOf([made])), tag);
      await fragment.scope.toggleAction('act-1');
      return list(fragment);
    };

    expect(await label('category', CategoryKind.enum.expense)).toMatch(/\bUso\b/);
    const budget = await label('budget', BudgetKind.enum.temporary);
    expect(budget).toMatch(/\bTipo\b/);
    expect(budget).not.toMatch(/\bUso\b/);
  });

  const budgetChange = (change: string, fields: unknown[]) =>
    action({
      counts: [{ type: 'budget', change, count: 1 }],
      changes: [{ type: 'budget', id: 'b-1', label: 'Food', change, currency: 'BRL', fields }],
    });

  it.each([
    ['en-US', 'until: — → August 2026', 'From September 2026 Until December 2026 Kind Temporary', 'Ongoing'],
    ['pt-BR', 'até: — → agosto de 2026', 'Desde setembro de 2026 Até dezembro de 2026 Tipo Temporário', 'Contínuo'],
    ['es', 'hasta: — → agosto de 2026', 'Desde septiembre de 2026 Hasta diciembre de 2026 Tipo Temporal', 'Continuo'],
  ])('words a budget’s months and kind in %s', async (tag, ended, temporary, ongoing) => {
    const edit = budgetChange('edited', [{ field: 'endMonth', to: '2026-08' }]);
    const { fragment } = await opened(serving(pageOf([edit])), tag);
    expect(list(fragment)).toContain(ended);

    const fields = (kind: string) => [
      { field: 'startMonth', to: '2026-09' },
      { field: 'endMonth', to: '2026-12' },
      { field: 'kind', to: kind },
    ];
    for (const [kind, words] of [
      [BudgetKind.enum.temporary, temporary],
      [BudgetKind.enum.ongoing, ongoing],
    ] as const) {
      const made = await opened(serving(pageOf([budgetChange('created', fields(kind))])), tag);
      await made.fragment.scope.toggleAction('act-1');
      expect(list(made.fragment)).toContain(words);
      expect(list(made.fragment)).not.toMatch(/2026-(09|12)/);
      expect(made.api.violations()).toEqual([]);
    }
  });
});
