import { describe, expect, it } from 'vitest';
import {
  actionCursor,
  actionKeyOf,
  actionOf,
  actionView,
  boundsOf,
  callerViews,
  changeCursor,
  changeKeyOf,
  differenceOf,
  filterOf,
  emptyPageHint,
  firstPageCallers,
  pageOf,
  namesMatching,
  worthRecording,
} from '../../../src/logic/history.js';
import { OWNER_PRINCIPAL } from '../../../src/models/auth/principal.js';
import {
  historyErrors,
  HistoryRecordType,
  MAX_LISTED_REFERENCES,
  SnapshotKind,
  type HistoryChange,
  type RecordSnapshot,
  type SnapshotValues,
  type TouchedRecord,
} from '../../../src/models/history.js';
import type { Locale } from '../../../src/models/locale.js';

const scalar = (value: string | number) => ({ kind: SnapshotKind.enum.scalar, value });
const reference = (id: string, name: string) => ({ kind: SnapshotKind.enum.reference, ref: { id, name } });
const set = (...ids: string[]) => ({ kind: SnapshotKind.enum.set, refs: ids.map((id) => ({ id, name: id })) });
const content = (html: string) => ({ kind: SnapshotKind.enum.content, content: html });

const snapshot = (values: SnapshotValues, name = 'Uber'): RecordSnapshot => ({
  label: { name },
  currency: 'BRL',
  values,
});

const touched = (
  before: RecordSnapshot | null,
  after: RecordSnapshot | null,
  recordType: HistoryRecordType = HistoryRecordType.enum.transaction,
): TouchedRecord => ({ recordType, recordId: 'r1', before, after });

describe('differenceOf', () => {
  it('keeps only the fields that differ, under the new label', () => {
    const before = snapshot({ amount: scalar(15.27), date: scalar('2026-09-01') });
    const after = snapshot({ amount: scalar(51.27), date: scalar('2026-09-01') }, 'Uber trip');

    expect(differenceOf(touched(before, after))).toMatchObject({
      change: 'edited',
      label: { name: 'Uber trip' },
      currency: 'BRL',
      fields: [{ field: 'amount', from: 15.27, to: 51.27 }],
    });
  });

  it('gives a create only new values and a delete only old ones, leaving empty values out', () => {
    const values = { amount: scalar(1), account: reference('a', 'Bank'), tags: set('t') };

    expect(differenceOf(touched(null, snapshot(values)))?.fields).toEqual([
      { field: 'amount', to: 1 },
      { field: 'account', to: { id: 'a', name: 'Bank' } },
      { field: 'tags', added: [{ id: 't', name: 't' }] },
    ]);
    expect(differenceOf(touched(snapshot(values), null))).toMatchObject({
      change: 'deleted',
      fields: [
        { field: 'amount', from: 1 },
        { field: 'account', from: { id: 'a', name: 'Bank' } },
        { field: 'tags', removed: [{ id: 't', name: 't' }] },
      ],
    });
  });

  it('compares references by id and sets by what entered and left', () => {
    const before = snapshot({ category: reference('c1', 'Food'), tags: set('a', 'b') });
    const renamed = snapshot({ category: reference('c1', 'Meals'), tags: set('a', 'b') });
    const moved = snapshot({ category: reference('c2', 'Fun'), tags: set('b', 'c') });

    expect(differenceOf(touched(before, renamed))).toBeNull();
    expect(differenceOf(touched(before, moved))?.fields).toEqual([
      { field: 'category', from: { id: 'c1', name: 'Food' }, to: { id: 'c2', name: 'Fun' } },
      { field: 'tags', added: [{ id: 'c', name: 'c' }], removed: [{ id: 'a', name: 'a' }] },
    ]);
  });

  it('says only that content changed', () => {
    const difference = differenceOf(
      touched(snapshot({ content: content('<p>a</p>') }), snapshot({ content: content('<p>b</p>') })),
    );

    expect(difference?.fields).toEqual([{ field: 'content', contentChanged: true }]);
  });

  it('is nothing for a record that never existed', () => {
    expect(differenceOf(touched(null, null))).toBeNull();
  });

  it.each([
    ['a learned merchant', HistoryRecordType.enum.merchant, {}, true],
    ['a learned rule', HistoryRecordType.enum.merchant_rule, {}, true],
    ['an opened bill', HistoryRecordType.enum.bill, {}, true],
    ["a card's account", HistoryRecordType.enum.account, { type: scalar('credit') }, true],
    ['a checking account', HistoryRecordType.enum.account, { type: scalar('checking') }, false],
    ['a transaction', HistoryRecordType.enum.transaction, {}, false],
  ])('marks %s as a detail or not', (_name, recordType, values, detail) => {
    expect(differenceOf(touched(null, snapshot(values), recordType))?.detail).toBe(detail);
  });

  it('does not call an edited bill a detail', () => {
    const difference = differenceOf(
      touched(snapshot({ status: scalar('open') }), snapshot({ status: scalar('paid') }), HistoryRecordType.enum.bill),
    );

    expect(difference?.detail).toBe(false);
  });
});

describe('worthRecording', () => {
  const learned = touched(null, snapshot({}), HistoryRecordType.enum.merchant);
  const opened = touched(null, snapshot({}), HistoryRecordType.enum.bill);

  it('drops a batch whose only differences are learned merchants', () => {
    expect(worthRecording([learned, touched(snapshot({}), snapshot({}))])).toEqual([]);
  });

  it('keeps every difference otherwise, details included, even when all of them are details', () => {
    expect(worthRecording([learned, opened]).map((change) => change.recordType)).toEqual(['merchant', 'bill']);
  });
});

describe('actionOf', () => {
  const at = new Date('2026-09-01T10:00:00.000Z');

  it('copies who called and how', () => {
    const principal = { ...OWNER_PRINCIPAL, via: 'token' as const, tokenId: 't1', callerName: 'Muse' };

    expect(actionOf(principal, 'a1', at)).toEqual({
      id: 'a1',
      at: at.toISOString(),
      via: 'token',
      credentialId: 't1',
      callerName: 'Muse',
    });
  });

  it('has no credential and no name for the owner', () => {
    expect(actionOf(OWNER_PRINCIPAL, 'a1', at)).toMatchObject({ credentialId: null, callerName: null });
  });
});

const CALLERS = [
  { via: 'token', callerName: 'Muse' },
  { via: 'session', callerName: 'muse' },
  { via: 'owner', callerName: null },
] as const;

describe('reading filters', () => {
  it('matches a caller name whatever its case, and keeps every stored spelling of it', () => {
    expect(namesMatching(CALLERS, 'MUSE')).toEqual(['Muse', 'muse']);
    expect(namesMatching(CALLERS, 'mus')).toEqual([]);
  });

  it('filters by no name at all when none matches, and not by name when none is asked', () => {
    expect(filterOf({ who: 'nobody', limit: 1 }, CALLERS).callerNames).toEqual([]);
    expect(filterOf({ limit: 1 }, CALLERS).callerNames).toBeUndefined();
  });

  it('says why a name finds nothing and what to try, on the first page only', () => {
    const unnamed = { via: 'session', callerName: null } as const;
    const [muse, ana] = [
      { via: 'token', callerName: 'Muse' },
      { via: 'session', callerName: 'ana' },
    ] as const;
    const callers = [muse, ana, unnamed];
    const hintFor = (who: string, among: Parameters<typeof emptyPageHint>[2] = callers) =>
      emptyPageHint({ who }, [], among).hint;

    expect(hintFor('nobody')).toMatch(/No caller has that name.*`callers`.*`via` `session`/);
    expect(hintFor('nobody', [muse])).toMatch(/No caller has that name.*`callers`\.$/);
    expect(hintFor('nobody', [])).toBe('The history has no changes yet.');
    expect(hintFor('muse')).toMatch(/^That caller made changes.*other filters.*them\.$/);
    expect(hintFor('ana')).toMatch(/other filters.*`via` `session`/);
    expect(emptyPageHint({ who: 'muse', via: 'session' }, [], callers).hint).toMatch(/other filters.*without `who`/);
    expect(emptyPageHint({ who: 'nobody', cursor: 'next' }, [], callers)).toEqual({});
    expect(emptyPageHint({}, [], callers)).toEqual({});
  });

  it('covers `to` whole, up to the next local midnight', () => {
    expect(boundsOf({ from: '2026-12-31', to: '2026-12-31' })).toEqual({
      since: new Date(2026, 11, 31).toISOString(),
      before: new Date(2027, 0, 1).toISOString(),
    });
    expect(boundsOf({})).toEqual({});
  });

  // West of UTC that day ends in the year 10000, which is written with a sign and sorts before every stored instant.
  it.each(['America/Sao_Paulo', 'UTC', 'Asia/Tokyo'])('never bounds 9999-12-31 below what is stored (%s)', (zone) => {
    const previous = process.env['TZ'];
    process.env['TZ'] = zone;
    try {
      const { before } = boundsOf({ to: '9999-12-31' });

      expect(before === undefined || before > '9999').toBe(true);
    } finally {
      if (previous === undefined) delete process.env['TZ'];
      else process.env['TZ'] = previous;
    }
  });

  it('keeps a year below 100 as written', () => {
    expect(boundsOf({ from: '0050-06-15' }).since?.slice(0, 7)).toBe('0050-06');
  });
});

describe('cursors', () => {
  const action = { at: '2026-12-27T10:00:00.000Z', id: 'a1' };

  it('give back the key they were made from', () => {
    expect(actionKeyOf(actionCursor(action))._unsafeUnwrap()).toEqual(action);
    expect(changeKeyOf(changeCursor('a1', { detail: true, id: 7 }), 'a1')._unsafeUnwrap()).toEqual({
      detail: true,
      id: 7,
    });
    expect(actionKeyOf(undefined)._unsafeUnwrap()).toBeNull();
    expect(changeKeyOf(undefined, 'a1')._unsafeUnwrap()).toBeNull();
  });

  it('are refused on the other kind of page, on another action, and when malformed', () => {
    const change = changeCursor('a1', { detail: false, id: 7 });
    for (const result of [
      actionKeyOf(change),
      changeKeyOf(actionCursor(action), 'a1'),
      changeKeyOf(change, 'a2'),
      actionKeyOf('garbage'),
      actionKeyOf(actionCursor({ ...action, at: 'zzz' })),
    ]) {
      expect(result._unsafeUnwrapErr()).toEqual(historyErrors.invalidCursor);
    }
  });
});

describe('callerViews', () => {
  it('leaves the name out for the owner and sorts by how they connected', () => {
    expect(callerViews(CALLERS)).toEqual([
      { via: 'owner' },
      { via: 'session', name: 'muse' },
      { via: 'token', name: 'Muse' },
    ]);
  });
});

describe('a browser entry that kept a login name shaped like an e-mail', () => {
  const stored = [
    { via: 'session', callerName: 'ana@example.com' },
    { via: 'session', callerName: 'aná@exemplo.com.br' },
    { via: 'session', callerName: null },
    { via: 'session', callerName: 'ana' },
    { via: 'session', callerName: 'ana@home' },
    { via: 'token', callerName: 'bot@example.com' },
  ] as const;

  it('lists no such name, and its callers once', () => {
    expect(callerViews([...stored])).toEqual([
      { via: 'session' },
      { via: 'session', name: 'ana' },
      { via: 'session', name: 'ana@home' },
      { via: 'token', name: 'bot@example.com' },
    ]);
  });

  it('cannot be filtered by it, while a token of that shape can', () => {
    expect(namesMatching([...stored], 'ana@example.com')).toEqual([]);
    expect(namesMatching([...stored], 'bot@example.com')).toEqual(['bot@example.com']);
  });
});

describe('actionView', () => {
  const listedIn = (locale: Locale) => ({ locale, maxReferences: MAX_LISTED_REFERENCES });
  const refs = (count: number) =>
    Array.from({ length: count }, (_, n) => ({ id: `r${n}`, name: 'Food', names: { pt: 'Alimentação' } }));
  const change: HistoryChange = {
    actionId: 'a1',
    recordType: 'tag',
    recordId: 't1',
    label: { name: 'trip' },
    change: 'deleted',
    currency: null,
    detail: false,
    fields: [{ field: 'transactions', removed: refs(MAX_LISTED_REFERENCES + 2) }],
  };
  const facts = {
    action: { id: 'a1', at: 'now', via: 'owner' as const, credentialId: null, callerName: null },
    counts: [
      { actionId: 'a1', type: 'tag' as const, change: 'deleted' as const, detail: false, count: 1 },
      { actionId: 'a1', type: 'merchant' as const, change: 'created' as const, detail: true, count: 2 },
    ],
    changes: [change],
  };

  it('leaves details out of the counts but not out of the change count', () => {
    const view = actionView(facts, listedIn('en'));

    expect(view.counts).toEqual([{ type: 'tag', change: 'deleted', count: 1 }]);
    expect(view.changeCount).toBe(3);
  });

  it('counts details when there is nothing else', () => {
    const view = actionView({ ...facts, counts: [facts.counts[1]!] }, listedIn('en'));

    expect(view.counts).toEqual([{ type: 'merchant', change: 'created', count: 2 }]);
  });

  it("cuts a set only in a list, and names references in the reader's language", () => {
    const listed = actionView(facts, listedIn('pt')).changes[0]!.fields[0] as { removed: unknown[]; more: number };
    const whole = actionView(facts, { locale: 'pt', maxReferences: null }).changes[0]!.fields[0] as {
      removed: unknown[];
    };

    expect(listed.removed).toHaveLength(MAX_LISTED_REFERENCES);
    expect(listed.more).toBe(2);
    expect(listed.removed[0]).toEqual({ id: 'r0', name: 'Alimentação' });
    expect(whole.removed).toHaveLength(MAX_LISTED_REFERENCES + 2);
    expect(whole).not.toHaveProperty('more');
  });
});

describe('a page', () => {
  it('is what fits, with a cursor only when one more was read', () => {
    const cursorOf = (last: number) => `after ${last}`;

    expect(pageOf([1, 2, 3], 2, cursorOf)).toEqual({ items: [1, 2], next: { nextCursor: 'after 2' } });
    expect(pageOf([1, 2], 2, cursorOf)).toEqual({ items: [1, 2], next: {} });
    expect(pageOf([], 2, cursorOf)).toEqual({ items: [], next: {} });
  });

  it('names the callers only when it is a first page', () => {
    expect(firstPageCallers({}, CALLERS).callers).toHaveLength(CALLERS.length);
    expect(firstPageCallers({ cursor: 'x' }, CALLERS)).toEqual({});
  });
});
