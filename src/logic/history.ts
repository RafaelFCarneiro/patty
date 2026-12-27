import * as R from 'remeda';
import { AccountType } from '../models/account.js';
import type { Principal } from '../models/auth/principal.js';
import {
  HistoryChangeKind,
  HistoryRecordType,
  SnapshotKind,
  type HistoryAction,
  type HistoryField,
  type HistoryFieldEntry,
  type HistoryReference,
  type HistoryScalar,
  type RecordedChange,
  type RecordSnapshot,
  type SnapshotValue,
  type TouchedRecord,
} from '../models/history.js';

/** Learned on the way to something else: never a change the person made. */
const LEARNED_TYPES: readonly HistoryRecordType[] = [
  HistoryRecordType.enum.merchant,
  HistoryRecordType.enum.merchant_rule,
];

const isCardAccount = (snapshot: RecordSnapshot): boolean => {
  const type = snapshot.values.type;
  return type?.kind === SnapshotKind.enum.scalar && type.value === AccountType.enum.credit;
};

type DetailRule = (change: HistoryChangeKind, snapshot: RecordSnapshot) => boolean;

const DETAIL_RULES: Partial<Record<HistoryRecordType, DetailRule>> = {
  [HistoryRecordType.enum.merchant]: () => true,
  [HistoryRecordType.enum.merchant_rule]: () => true,
  [HistoryRecordType.enum.bill]: (change) => change === HistoryChangeKind.enum.created,
  [HistoryRecordType.enum.account]: (_change, snapshot) => isCardAccount(snapshot),
};

const scalarOf = (value: SnapshotValue | undefined): HistoryScalar | undefined =>
  value?.kind === SnapshotKind.enum.scalar ? value.value : undefined;

const referenceOf = (value: SnapshotValue | undefined): HistoryReference | undefined =>
  value?.kind === SnapshotKind.enum.reference ? value.ref : undefined;

const referencesOf = (value: SnapshotValue | undefined): HistoryReference[] =>
  value?.kind === SnapshotKind.enum.set ? value.refs : [];

const contentOf = (value: SnapshotValue | undefined): string | undefined =>
  value?.kind === SnapshotKind.enum.content ? value.content : undefined;

type EntryOf = (
  field: HistoryField,
  before: SnapshotValue | undefined,
  after: SnapshotValue | undefined,
) => HistoryFieldEntry | null;

const between = <T>(field: HistoryField, from: T | undefined, to: T | undefined) => ({
  field,
  ...(from === undefined ? {} : { from }),
  ...(to === undefined ? {} : { to }),
});

const ENTRY_OF = {
  [SnapshotKind.enum.scalar]: (field, before, after) =>
    scalarOf(before) === scalarOf(after) ? null : between(field, scalarOf(before), scalarOf(after)),
  [SnapshotKind.enum.reference]: (field, before, after) =>
    referenceOf(before)?.id === referenceOf(after)?.id ? null : between(field, referenceOf(before), referenceOf(after)),
  [SnapshotKind.enum.set]: (field, before, after) => {
    const added = R.differenceWith(referencesOf(after), referencesOf(before), (a, b) => a.id === b.id);
    const removed = R.differenceWith(referencesOf(before), referencesOf(after), (a, b) => a.id === b.id);
    if (added.length === 0 && removed.length === 0) return null;
    return { field, ...(added.length > 0 ? { added } : {}), ...(removed.length > 0 ? { removed } : {}) };
  },
  [SnapshotKind.enum.content]: (field, before, after) =>
    contentOf(before) === contentOf(after) ? null : { field, contentChanged: true },
} as const satisfies Record<SnapshotValue['kind'], EntryOf>;

const entriesBetween = (before: RecordSnapshot | null, after: RecordSnapshot | null): HistoryFieldEntry[] =>
  R.pipe(
    R.unique([...R.keys(before?.values ?? {}), ...R.keys(after?.values ?? {})]),
    R.map((field) => {
      const [from, to] = [before?.values[field], after?.values[field]];
      const present = to ?? from;
      return present ? ENTRY_OF[present.kind](field, from, to) : null;
    }),
    R.filter(R.isNonNull),
  );

const changeKindOf = (before: RecordSnapshot | null, after: RecordSnapshot | null): HistoryChangeKind => {
  if (before === null) return HistoryChangeKind.enum.created;
  return after === null ? HistoryChangeKind.enum.deleted : HistoryChangeKind.enum.edited;
};

/** The net difference of one record, or nothing: never there, or there with nothing different. */
export const differenceOf = ({ recordType, recordId, before, after }: TouchedRecord): RecordedChange | null => {
  const snapshot = after ?? before;
  if (snapshot === null) return null;
  const change = changeKindOf(before, after);
  const fields = entriesBetween(before, after);
  if (change === HistoryChangeKind.enum.edited && fields.length === 0) return null;
  return {
    recordType,
    recordId,
    label: snapshot.label,
    change,
    currency: snapshot.currency,
    detail: DETAIL_RULES[recordType]?.(change, snapshot) ?? false,
    fields,
  };
};

/** What a batch leaves in history: its differences, unless all of them are things learned on the way. */
export const worthRecording = (touched: readonly TouchedRecord[]): RecordedChange[] => {
  const changes = R.pipe(touched, R.map(differenceOf), R.filter(R.isNonNull));
  return changes.every((change) => LEARNED_TYPES.includes(change.recordType)) ? [] : changes;
};

export const actionOf = (principal: Principal, id: string, at: Date): HistoryAction => ({
  id,
  at: at.toISOString(),
  via: principal.via,
  credentialId: principal.tokenId ?? principal.sessionId ?? null,
  callerName: principal.callerName ?? null,
});
