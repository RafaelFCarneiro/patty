import { err, ok, type Result } from 'neverthrow';
import * as R from 'remeda';
import { AccountType } from '../models/account.js';
import { PrincipalVia, type Principal } from '../models/auth/principal.js';
import type { ValidationError } from '../models/error.js';
import {
  ActionCursorSchema,
  ChangeCursorSchema,
  HistoryChangeKind,
  HistoryCursorKind,
  historyErrors,
  MAX_LISTED_REFERENCES,
  type ActionFacts,
  type DetailRule,
  type EntryOf,
  type ValueEntry,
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
  type HistoryName,
  type HistoryValue,
  type ListChanges,
  type ReadingAs,
  type ReferenceChanges,
  HistoryField,
  HistoryRecordType,
  SnapshotKind,
  type HistoryAction,
  type HistoryFieldEntry,
  type HistoryReference,
  type HistoryScalar,
  type RecordedChange,
  type RecordSnapshot,
  type SnapshotValue,
  type TouchedRecord,
} from '../models/history.js';
import type { Locale } from '../models/locale.js';
import { looksLikeEmail } from './auth/users.js';
import { localizeCategoryName } from './category.js';
import { CURSOR_VERSION, decodeCursor, encodeCursor } from '../models/page.js';

/** Learned on the way to something else: never a change the person made. */
const LEARNED_TYPES: readonly HistoryRecordType[] = [
  HistoryRecordType.enum.merchant,
  HistoryRecordType.enum.merchant_rule,
];

const isCardAccount = (snapshot: RecordSnapshot): boolean => {
  const type = snapshot.values[HistoryField.enum.type];
  return type?.kind === SnapshotKind.enum.scalar && type.value === AccountType.enum.credit;
};

const alwaysDetail: DetailRule = () => true;

const DETAIL_RULES: Partial<Record<HistoryRecordType, DetailRule>> = {
  ...R.fromKeys(LEARNED_TYPES, () => alwaysDetail),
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

/** Local midnight of the day `days` after `day`: on this computer's calendar, so a day of 23 or 25 hours is whole. */
const startOfDay = (day: string, days = 0): string => {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  const at = new Date(0);
  // Not the `Date` constructor, which reads a year below 100 as one of the 1900s.
  at.setFullYear(year, month - 1, date + days);
  at.setHours(0, 0, 0, 0);
  return at.toISOString();
};

/** A year past 9999 is written with a sign, which sorts before every stored instant: there is then no upper bound. */
const upperBound = (instant: string): string | undefined => (instant.startsWith('+') ? undefined : instant);

export const namesMatching = (callers: readonly HistoryCaller[], who: string): string[] =>
  R.pipe(
    callers,
    R.map(shownName),
    R.filter(R.isNonNull),
    R.filter((name) => name.toLowerCase() === who.toLowerCase()),
    R.unique(),
  );

export const boundsOf = ({ from, to }: Pick<ListChanges, 'from' | 'to'>): Pick<HistoryFilter, 'since' | 'before'> => ({
  since: from === undefined ? undefined : startOfDay(from),
  before: to === undefined ? undefined : upperBound(startOfDay(to, 1)),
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

// A browser entry kept the username of its day, and that may be an e-mail: it stays stored and is never read out.
const shownName = ({ via, callerName }: HistoryCaller): string | null =>
  via === PrincipalVia.enum.session && callerName !== null && looksLikeEmail(callerName) ? null : callerName;

const callerView = (caller: HistoryCaller): CallerView => {
  const name = shownName(caller);
  return { via: caller.via, ...(name === null ? {} : { name }) };
};

export const callerViews = (callers: readonly HistoryCaller[]): CallerView[] =>
  R.pipe(
    callers,
    R.map(callerView),
    R.uniqueBy((caller) => JSON.stringify([caller.via, caller.name])),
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

const nameIn = ({ name, names }: HistoryName, locale: Locale): string =>
  localizeCategoryName(name, names, locale) ?? name;

const referenceView = (reference: HistoryReference, locale: Locale) => ({
  id: reference.id,
  name: nameIn(reference, locale),
});

const valueView = (value: HistoryValue, locale: Locale) =>
  typeof value === 'object' ? referenceView(value, locale) : value;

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

const isValueEntry = (entry: HistoryFieldEntry): entry is ValueEntry => 'from' in entry || 'to' in entry;

const fieldView = (entry: HistoryFieldEntry, readingAs: ReadingAs): FieldView => {
  if ('contentChanged' in entry) return entry;
  if (!isValueEntry(entry)) return setView(entry.field, entry, readingAs);
  const { field, from, to } = entry;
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
  ...(change.label.eventType === undefined ? {} : { eventType: change.label.eventType }),
  ...(change.label.asOf === undefined ? {} : { asOf: change.label.asOf }),
  change: change.change,
  ...(change.currency === null ? {} : { currency: change.currency }),
  ...(change.detail ? { detail: true as const } : {}),
  fields: change.fields.map((entry) => fieldView(entry, readingAs)),
});

export const actionView = ({ action, counts, changes }: ActionFacts, readingAs: ReadingAs): ActionView => ({
  id: action.id,
  at: action.at,
  caller: callerView(action),
  counts: countViews(counts),
  changes: changes.map((change) => changeView(change, readingAs)),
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
  const listed: ReadingAs = { locale, maxReferences: MAX_LISTED_REFERENCES };
  return actions.map((action) =>
    actionView({ action, counts: countsBy[action.id] ?? [], changes: changesBy[action.id] ?? [] }, listed),
  );
};

export const firstPageCallers = (
  { cursor }: Pick<ListChanges, 'cursor'>,
  callers: readonly HistoryCaller[],
): { callers?: CallerView[] } => (cursor === undefined ? { callers: callerViews(callers) } : {});

const UNKNOWN_NAME_HINT = 'No caller has that name: `who` takes one from `callers`.';
const NO_HISTORY_HINT = 'The history has no changes yet.';
const OTHER_FILTERS_HINT =
  'That caller made changes, but none match the other filters: widen or leave out some of them.';
const UNNAMED_BROWSER_HINT = `Newer changes made in the browser carry no name: to see them, use \`via\` \`${PrincipalVia.enum.session}\` without \`who\`.`;

const isBrowser = (caller: HistoryCaller): boolean => caller.via === PrincipalVia.enum.session;

const isNamed =
  (who: string) =>
  (caller: HistoryCaller): boolean =>
    shownName(caller)?.toLowerCase() === who.toLowerCase();

const emptyHints = (callers: readonly HistoryCaller[], who: string, via?: PrincipalVia): string[] => {
  if (callers.length === 0) return [NO_HISTORY_HINT];
  const named = callers.filter(isNamed(who));
  const hasUnnamedBrowser = callers.some((caller) => isBrowser(caller) && shownName(caller) === null);
  const mayBeBrowser = via === PrincipalVia.enum.session || named.length === 0 || named.some(isBrowser);
  return [
    named.length === 0 ? UNKNOWN_NAME_HINT : OTHER_FILTERS_HINT,
    ...(mayBeBrowser && hasUnnamedBrowser ? [UNNAMED_BROWSER_HINT] : []),
  ];
};

export const emptyPageHint = (
  { who, via, cursor }: Pick<ListChanges, 'who' | 'via' | 'cursor'>,
  items: readonly ActionView[],
  callers: readonly HistoryCaller[],
): { hint?: string } =>
  who === undefined || cursor !== undefined || items.length > 0
    ? {}
    : { hint: emptyHints(callers, who, via).join(' ') };

/** A page out of what was read with one to spare, and the cursor after it when there was one more. */
export const pageOf = <T>(found: readonly T[], limit: number, cursorOf: (last: T) => string) => {
  const items = found.slice(0, limit);
  const last = R.last(items);
  return { items, next: found.length > limit && last ? { nextCursor: cursorOf(last) } : {} };
};
