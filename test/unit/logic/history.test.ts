import { describe, expect, it } from 'vitest';
import { actionOf, differenceOf, worthRecording } from '../../../src/logic/history.js';
import { OWNER_PRINCIPAL } from '../../../src/models/auth/principal.js';
import {
  HistoryRecordType,
  SnapshotKind,
  type RecordSnapshot,
  type SnapshotValues,
  type TouchedRecord,
} from '../../../src/models/history.js';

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
