import type { EntityApplier } from '../effects.js';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  lt,
  lte,
  max,
  min,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import * as historyAdapters from '../../../adapters/history.js';
import {
  HistoryRecordType,
  type ActionKey,
  type ChangeCount,
  type ChangeKey,
  type HistoryAction,
  type HistoryCaller,
  type HistoryExtent,
  type HistoryFilter,
  type RecordFilter,
  type StoredChange,
} from '../../../models/history.js';
import type { HistoryChangeRow } from '../../../wire/db/history.js';
import type { Db } from '../driver.js';
import { historyActions, historyChanges } from '../schema.js';
import { ownedWhere, type RepoScope } from '../queries/scope.js';

export type HistoryRepo = {
  /** Newest first, after `key` when one is given. */
  page: (filter: HistoryFilter, key: ActionKey | null, limit: number) => Promise<HistoryAction[]>;
  counts: (actionIds: readonly string[], filter: HistoryFilter) => Promise<ChangeCount[]>;
  /** The first `perAction` matching changes of each action: details last, then in the order they were made. */
  leading: (actionIds: readonly string[], filter: HistoryFilter, perAction: number) => Promise<StoredChange[]>;
  /** One action's matching changes, in the order `leading` gives them, after `key` when one is given. */
  changesOf: (actionId: string, filter: HistoryFilter, key: ChangeKey | null, limit: number) => Promise<StoredChange[]>;
  callers: () => Promise<HistoryCaller[]>;
  extent: () => Promise<HistoryExtent | null>;
};

const toStored = (row: HistoryChangeRow): StoredChange => ({ ...historyAdapters.dbToChange(row), id: row.id });

/** The unary plus keeps the planner off the indexes that start with `user_id`, which would walk every change the
 *  person has: these queries already name their actions. */
const ownOfAction = (userId: string): SQL => sql`+${historyChanges.userId} = ${userId}`;

const ofRecord = ({ recordType, recordId }: HistoryFilter): SQL[] => [
  ...(recordType === undefined ? [] : [eq(historyChanges.recordType, recordType)]),
  ...(recordId === undefined ? [] : [eq(historyChanges.recordId, recordId)]),
];

const matchingChanges = (userId: string, filter: HistoryFilter): SQL[] => [ownOfAction(userId), ...ofRecord(filter)];

const ofAction = ({ action, via, callerNames, since, before }: HistoryFilter): SQL[] => [
  ...(action === undefined ? [] : [eq(historyActions.id, action)]),
  ...(via === undefined ? [] : [eq(historyActions.via, via)]),
  ...(callerNames === undefined ? [] : [inArray(historyActions.callerName, [...callerNames])]),
  ...(since === undefined ? [] : [gte(historyActions.at, since)]),
  ...(before === undefined ? [] : [lt(historyActions.at, before)]),
];

/** A record's actions are found from the record; the type is listed so that the record index is used whole. */
const actionsOfRecord = ({ db, userId }: RepoScope, { recordId, recordType }: RecordFilter): SQL => {
  const types = recordType === undefined ? HistoryRecordType.options : [recordType];
  const actionIds = db
    .select({ id: historyChanges.actionId })
    .from(historyChanges)
    .where(
      and(
        eq(historyChanges.userId, userId),
        inArray(historyChanges.recordType, types),
        eq(historyChanges.recordId, recordId),
      ),
    );
  return inArray(historyActions.id, actionIds);
};

const withMatchingChange = (scope: RepoScope, filter: HistoryFilter): SQL[] => {
  const { recordId } = filter;
  if (recordId !== undefined) return [actionsOfRecord(scope, { ...filter, recordId })];
  if (filter.recordType === undefined) return [];
  const match = scope.db
    .select({ one: sql`1` })
    .from(historyChanges)
    .where(and(eq(historyChanges.actionId, historyActions.id), ...matchingChanges(scope.userId, filter)));
  return [exists(match)];
};

const olderThan = ({ at, id }: ActionKey): SQL =>
  or(lt(historyActions.at, at), and(eq(historyActions.at, at), lt(historyActions.id, id))) as SQL;

const page = async (scope: RepoScope, filter: HistoryFilter, key: ActionKey | null, limit: number) => {
  const conditions = [...ofAction(filter), ...withMatchingChange(scope, filter), ...(key ? [olderThan(key)] : [])];
  const rows = await scope.db
    .select()
    .from(historyActions)
    .where(ownedWhere(historyActions.userId, scope.userId, and(...conditions)))
    .orderBy(desc(historyActions.at), desc(historyActions.id))
    .limit(limit);
  return rows.map(historyAdapters.dbToAction);
};

const counts = async ({ db, userId }: RepoScope, actionIds: readonly string[], filter: HistoryFilter) => {
  const rows = await db
    .select({
      actionId: historyChanges.actionId,
      type: historyChanges.recordType,
      change: historyChanges.change,
      detail: historyChanges.isDetail,
      count: count(),
    })
    .from(historyChanges)
    .where(and(inArray(historyChanges.actionId, [...actionIds]), ...matchingChanges(userId, filter)))
    .groupBy(historyChanges.actionId, historyChanges.recordType, historyChanges.change, historyChanges.isDetail);
  return rows.map(historyAdapters.dbToCount);
};

const leading = async (
  { db, userId }: RepoScope,
  actionIds: readonly string[],
  filter: HistoryFilter,
  perAction: number,
) => {
  const rank = sql<number>`row_number() over (partition by ${historyChanges.actionId}
    order by ${historyChanges.isDetail}, ${historyChanges.id})`.as('rank');
  const ranked = db
    .select({ id: historyChanges.id, rank })
    .from(historyChanges)
    .where(and(inArray(historyChanges.actionId, [...actionIds]), ...matchingChanges(userId, filter)))
    .as('ranked');
  const first = db.select({ id: ranked.id }).from(ranked).where(lte(ranked.rank, perAction));
  const rows = await db
    .select()
    .from(historyChanges)
    .where(and(inArray(historyChanges.id, first), ownOfAction(userId)))
    .orderBy(asc(historyChanges.actionId), asc(historyChanges.isDetail), asc(historyChanges.id));
  return rows.map(toStored);
};

const laterThan = ({ detail, id }: ChangeKey): SQL =>
  or(gt(historyChanges.isDetail, detail), and(eq(historyChanges.isDetail, detail), gt(historyChanges.id, id))) as SQL;

const changesOf = async (
  { db, userId }: RepoScope,
  actionId: string,
  filter: HistoryFilter,
  key: ChangeKey | null,
  limit: number,
) => {
  const rows = await db
    .select()
    .from(historyChanges)
    .where(
      and(eq(historyChanges.actionId, actionId), ...matchingChanges(userId, filter), ...(key ? [laterThan(key)] : [])),
    )
    .orderBy(asc(historyChanges.isDetail), asc(historyChanges.id))
    .limit(limit);
  return rows.map(toStored);
};

const callers = async ({ db, userId }: RepoScope) => {
  const rows = await db
    .selectDistinct({ via: historyActions.via, callerName: historyActions.callerName })
    .from(historyActions)
    .where(ownedWhere(historyActions.userId, userId));
  return rows.map(historyAdapters.dbToCaller);
};

/** One statement, so the three describe the same moment. An action always has a change: the recorder saves them in
 *  one transaction, and clearing removes an action left with none. */
const extent = async ({ db, userId }: RepoScope) => {
  const lastChange = db
    .select({ id: max(historyChanges.id) })
    .from(historyChanges)
    .where(eq(historyChanges.userId, userId));
  const [row] = await db
    .select({ count: count(), since: min(historyActions.at), lastChangeId: sql<unknown>`(${lastChange})` })
    .from(historyActions)
    .where(ownedWhere(historyActions.userId, userId));
  return historyAdapters.dbToExtent(row);
};

export const historyRepo = (db: Db, userId: string): HistoryRepo => {
  const scope: RepoScope = { db, userId };
  return {
    page: (filter, key, limit) => page(scope, filter, key, limit),
    counts: (actionIds, filter) => counts(scope, actionIds, filter),
    leading: (actionIds, filter, perAction) => leading(scope, actionIds, filter, perAction),
    changesOf: (actionId, filter, key, limit) => changesOf(scope, actionId, filter, key, limit),
    callers: () => callers(scope),
    extent: () => extent(scope),
  };
};

const onlyCleared = (): never => {
  throw new Error('history is never written or edited through an applier: it is only cleared');
};

/** Removes the person's changes up to the one numbered, then their actions left with none. The number is never given
 *  out twice, so what was recorded after it was counted stays, whichever action it belongs to. */
export const historyClearingApplier = (userId: string): EntityApplier => ({
  insert: onlyCleared,
  update: onlyCleared,
  delete: async (tx, upTo) => {
    await tx.delete(historyChanges).where(and(eq(historyChanges.userId, userId), lte(historyChanges.id, Number(upTo))));
    const kept = tx
      .select({ one: sql`1` })
      .from(historyChanges)
      .where(eq(historyChanges.actionId, historyActions.id));
    await tx.delete(historyActions).where(ownedWhere(historyActions.userId, userId, notExists(kept)));
    // Nothing left to remove is not a conflict: the engine would answer a repeated submit with one.
    return { applied: true };
  },
});
