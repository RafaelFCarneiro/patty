import type { EntityApplier } from '../effects.js';
import { and, asc, count, desc, eq, exists, gt, gte, inArray, lt, lte, min, or, sql, type SQL } from 'drizzle-orm';
import * as historyAdapters from '../../../adapters/history.js';
import type {
  ActionKey,
  ChangeCount,
  ChangeKey,
  HistoryAction,
  HistoryCaller,
  HistoryExtent,
  HistoryFilter,
  StoredChange,
} from '../../../models/history.js';
import type { HistoryChangeRow } from '../../../wire/db/history.js';
import type { Db } from '../driver.js';
import { historyActions, historyChanges } from '../schema.js';
import { ownedWhere, type RepoScope } from '../queries/scope.js';

/** Read-only: rows are written by the recorder (`diplomat/db/history/`), inside the transaction they describe. */
export type HistoryRepo = {
  /** Newest first, after `key` when one is given. */
  page: (filter: HistoryFilter, key: ActionKey | null, limit: number) => Promise<HistoryAction[]>;
  /** Per action, how many of its matching changes there are of each type and kind. */
  counts: (actionIds: readonly string[], filter: HistoryFilter) => Promise<ChangeCount[]>;
  /** The first `perAction` matching changes of each action: details last, then in the order they were made. */
  leading: (actionIds: readonly string[], filter: HistoryFilter, perAction: number) => Promise<StoredChange[]>;
  /** One action's matching changes, in the order `leading` gives them, after `key` when one is given. */
  changesOf: (actionId: string, filter: HistoryFilter, key: ChangeKey | null, limit: number) => Promise<StoredChange[]>;
  /** Every distinct way in that made an action. */
  callers: () => Promise<HistoryCaller[]>;
  /** Null when there is no history. */
  extent: () => Promise<HistoryExtent | null>;
  has: (actionId: string) => Promise<boolean>;
};

const toStored = (row: HistoryChangeRow): StoredChange => ({ ...historyAdapters.dbToChange(row), id: row.id });

const matchingChanges = (userId: string, { recordType, recordId }: HistoryFilter): SQL[] => [
  eq(historyChanges.userId, userId),
  ...(recordType === undefined ? [] : [eq(historyChanges.recordType, recordType)]),
  ...(recordId === undefined ? [] : [eq(historyChanges.recordId, recordId)]),
];

const ofAction = ({ action, via, callerNames, since, before }: HistoryFilter): SQL[] => [
  ...(action === undefined ? [] : [eq(historyActions.id, action)]),
  ...(via === undefined ? [] : [eq(historyActions.via, via)]),
  ...(callerNames === undefined ? [] : [inArray(historyActions.callerName, [...callerNames])]),
  ...(since === undefined ? [] : [gte(historyActions.at, since)]),
  ...(before === undefined ? [] : [lt(historyActions.at, before)]),
];

const withMatchingChange = ({ db, userId }: RepoScope, filter: HistoryFilter): SQL[] => {
  if (filter.recordType === undefined && filter.recordId === undefined) return [];
  const match = db
    .select({ one: sql`1` })
    .from(historyChanges)
    .where(and(eq(historyChanges.actionId, historyActions.id), ...matchingChanges(userId, filter)));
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

const counts = async ({ db, userId }: RepoScope, actionIds: readonly string[], filter: HistoryFilter) =>
  db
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
  const rows = await db
    .select()
    .from(historyChanges)
    .innerJoin(ranked, eq(ranked.id, historyChanges.id))
    .where(lte(ranked.rank, perAction))
    .orderBy(asc(historyChanges.actionId), asc(historyChanges.isDetail), asc(historyChanges.id));
  return rows.map((row) => toStored(row.history_changes));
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

const callers = async ({ db, userId }: RepoScope) =>
  db
    .selectDistinct({ via: historyActions.via, callerName: historyActions.callerName })
    .from(historyActions)
    .where(ownedWhere(historyActions.userId, userId));

/** The order actions were recorded in, which their start times need not follow. */
const recordedOrder = sql`${historyActions}.rowid`;

const extent = async ({ db, userId }: RepoScope): ReturnType<HistoryRepo['extent']> => {
  const own = ownedWhere(historyActions.userId, userId);
  const lastId = db.select({ id: historyActions.id }).from(historyActions).where(own).orderBy(desc(recordedOrder));
  const [row] = await db
    .select({ count: count(), since: min(historyActions.at), lastId: sql<string | null>`(${lastId.limit(1)})` })
    .from(historyActions)
    .where(own);
  return row?.since && row.lastId ? { count: row.count, since: row.since, lastId: row.lastId } : null;
};

const has = async ({ db, userId }: RepoScope, actionId: string) => {
  const rows = await db
    .select({ id: historyActions.id })
    .from(historyActions)
    .where(ownedWhere(historyActions.userId, userId, eq(historyActions.id, actionId)));
  return rows.length > 0;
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
    has: (actionId) => has(scope, actionId),
  };
};

const onlyCleared = (): never => {
  throw new Error('history is never written or edited through an applier: it is only cleared');
};

/** Removes the person's actions up to the one named, in the order they were recorded; its changes go with them. */
export const historyClearingApplier = (userId: string): EntityApplier => ({
  insert: onlyCleared,
  update: onlyCleared,
  delete: async (tx, actionId) => {
    const own = ownedWhere(historyActions.userId, userId);
    const last = tx
      .select({ order: recordedOrder })
      .from(historyActions)
      .where(and(own, eq(historyActions.id, actionId)));
    const result = await tx.delete(historyActions).where(and(own, lte(recordedOrder, sql`(${last})`)));
    return { applied: (result.rowsAffected ?? 0) > 0 };
  },
});
