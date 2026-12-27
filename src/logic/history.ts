import { err, ok, type Result } from 'neverthrow';
import * as R from 'remeda';
import { AccountType } from '../models/account.js';
import type { Principal } from '../models/auth/principal.js';
import type { ValidationError } from '../models/error.js';
import {
  ActionCursorSchema,
  ChangeCursorSchema,
  HistoryChangeKind,
  HistoryCursorKind,
  historyErrors,
  MAX_LISTED_REFERENCES,
  type ActionFacts,
  type ActionKey,
  type ActionView,
  type CallerView,
  type ChangeCount,
  type ChangeKey,
  type ChangeView,
  type CountView,
  type FieldView,
  type HistoryCaller,
  type HistoryChange,
  type HistoryFilter,
  type HistoryValue,
  type ListChanges,
  type ReadingAs,
  type ReferenceChanges,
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
import type { Locale } from '../models/locale.js';
import { CURSOR_VERSION, decodeCursor, encodeCursor } from '../models/page.js';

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

/** Local midnight of the day `days` after `day`, on this computer's calendar: a day of 23 or 25 hours included. */
const startOfDay = (day: string, days = 0): string => {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  return new Date(year, month - 1, date + days).toISOString();
};

/** The stored names that are `who`, whatever their case. */
export const namesMatching = (callers: readonly HistoryCaller[], who: string): string[] =>
  R.pipe(
    callers,
    R.map((caller) => caller.callerName),
    R.filter(R.isNonNull),
    R.filter((name) => name.toLocaleLowerCase() === who.toLocaleLowerCase()),
    R.unique(),
  );

/** `from` and `to` are both included: everything before the day after `to`. */
export const boundsOf = ({ from, to }: Pick<ListChanges, 'from' | 'to'>): Pick<HistoryFilter, 'since' | 'before'> => ({
  since: from === undefined ? undefined : startOfDay(from),
  before: to === undefined ? undefined : startOfDay(to, 1),
});

export const filterOf = (input: ListChanges, callers: readonly HistoryCaller[]): HistoryFilter => ({
  action: input.action,
  via: input.via,
  callerNames: input.who === undefined ? undefined : namesMatching(callers, input.who),
  ...boundsOf(input),
  recordType: input.type,
  recordId: input.record,
});

export const actionKeyOf = (cursor: string | undefined): Result<ActionKey | null, ValidationError> => {
  if (cursor === undefined) return ok(null);
  const decoded = decodeCursor(ActionCursorSchema, cursor);
  return decoded ? ok({ at: decoded.at, id: decoded.id }) : err(historyErrors.invalidCursor);
};

export const changeKeyOf = (cursor: string | undefined, action: string): Result<ChangeKey | null, ValidationError> => {
  if (cursor === undefined) return ok(null);
  const decoded = decodeCursor(ChangeCursorSchema, cursor);
  return decoded?.action === action ? ok({ detail: decoded.detail, id: decoded.id }) : err(historyErrors.invalidCursor);
};

export const actionCursor = ({ at, id }: ActionKey): string =>
  encodeCursor({ v: CURSOR_VERSION, kind: HistoryCursorKind.enum.actions, at, id });

export const changeCursor = (action: string, { detail, id }: ChangeKey): string =>
  encodeCursor({ v: CURSOR_VERSION, kind: HistoryCursorKind.enum.changes, action, detail, id });

const callerView = ({ via, callerName }: HistoryCaller): CallerView => ({
  via,
  ...(callerName === null ? {} : { name: callerName }),
});

export const callerViews = (callers: readonly HistoryCaller[]): CallerView[] =>
  R.pipe(
    callers,
    R.map(callerView),
    R.sortBy(
      (caller) => caller.via,
      (caller) => caller.name ?? '',
    ),
  );

const countViews = (counts: readonly ChangeCount[]): CountView[] => {
  const shown = counts.filter((count) => !count.detail);
  return R.pipe(
    shown.length > 0 ? shown : counts,
    R.groupBy((count) => JSON.stringify([count.type, count.change])),
    R.values(),
    R.map((group) => ({ type: group[0].type, change: group[0].change, count: R.sumBy(group, (count) => count.count) })),
    R.sortBy(
      (count) => HistoryRecordType.options.indexOf(count.type),
      (count) => HistoryChangeKind.options.indexOf(count.change),
    ),
  );
};

const nameIn = ({ name, names }: { name: string; names?: Record<string, string> }, locale: Locale): string =>
  names?.[locale] ?? name;

const referenceView = (reference: HistoryReference, locale: Locale) => ({
  id: reference.id,
  name: nameIn(reference, locale),
});

const valueView = (value: HistoryValue, locale: Locale) =>
  typeof value === 'object' ? referenceView(value, locale) : value;

/** One side of a set as read, and how many of it were left out. */
const cut = (side: keyof ReferenceChanges, changes: ReferenceChanges, { locale, maxReferences }: ReadingAs) => {
  const references = changes[side];
  if (!references) return { listed: {}, more: 0 };
  const listed = references.slice(0, maxReferences ?? references.length);
  return {
    listed: { [side]: listed.map((reference) => referenceView(reference, locale)) },
    more: references.length - listed.length,
  };
};

const setView = (field: HistoryField, changes: ReferenceChanges, readingAs: ReadingAs): FieldView => {
  const [added, removed] = [cut('added', changes, readingAs), cut('removed', changes, readingAs)];
  const more = added.more + removed.more;
  return { field, ...added.listed, ...removed.listed, ...(more > 0 ? { more } : {}) };
};

const fieldView = (entry: HistoryFieldEntry, readingAs: ReadingAs): FieldView => {
  if ('contentChanged' in entry) return entry;
  if ('added' in entry || 'removed' in entry) return setView(entry.field, entry, readingAs);
  const { field, from, to } = entry as { field: HistoryField; from?: HistoryValue; to?: HistoryValue };
  return between(
    field,
    from === undefined ? undefined : valueView(from, readingAs.locale),
    to === undefined ? undefined : valueView(to, readingAs.locale),
  );
};

const changeView = (change: HistoryChange, readingAs: ReadingAs): ChangeView => ({
  type: change.recordType,
  id: change.recordId,
  label: nameIn(change.label, readingAs.locale),
  change: change.change,
  ...(change.currency === null ? {} : { currency: change.currency }),
  ...(change.detail ? { detail: true as const } : {}),
  fields: change.fields.map((entry) => fieldView(entry, readingAs)),
});

/** One action as it is read. In a list its sets of references are cut; read on its own, they are whole. */
export const actionView = ({ action, counts, changes }: ActionFacts, locale: Locale, listed: boolean): ActionView => ({
  id: action.id,
  at: action.at,
  caller: callerView(action),
  counts: countViews(counts),
  changes: changes.map((change) =>
    changeView(change, { locale, maxReferences: listed ? MAX_LISTED_REFERENCES : null }),
  ),
  changeCount: R.sumBy(counts, (count) => count.count),
});

export const actionViews = (
  actions: readonly HistoryAction[],
  counts: readonly ChangeCount[],
  changes: readonly HistoryChange[],
  locale: Locale,
): ActionView[] => {
  const countsBy = R.groupBy(counts, (count) => count.actionId);
  const changesBy = R.groupBy(changes, (change) => change.actionId);
  return actions.map((action) =>
    actionView({ action, counts: countsBy[action.id] ?? [], changes: changesBy[action.id] ?? [] }, locale, true),
  );
};
