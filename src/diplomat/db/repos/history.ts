import { asc, desc } from 'drizzle-orm';
import * as historyAdapters from '../../../adapters/history.js';
import type { HistoryAction, HistoryChange } from '../../../models/history.js';
import type { Db } from '../driver.js';
import { historyActions, historyChanges } from '../schema.js';
import { ownedWhere, type RepoScope } from '../queries/scope.js';

/** Read-only: rows are written by the recorder (`diplomat/db/history/`), inside the transaction they describe. */
export type HistoryRepo = {
  /** Newest first. */
  actions: () => Promise<HistoryAction[]>;
  /** In the order the changes were made. */
  changes: () => Promise<HistoryChange[]>;
};

const actions = async ({ db, userId }: RepoScope): ReturnType<HistoryRepo['actions']> => {
  const rows = await db
    .select()
    .from(historyActions)
    .where(ownedWhere(historyActions.userId, userId))
    .orderBy(desc(historyActions.at), desc(historyActions.id));
  return rows.map(historyAdapters.dbToAction);
};

const changes = async ({ db, userId }: RepoScope): ReturnType<HistoryRepo['changes']> => {
  const rows = await db
    .select()
    .from(historyChanges)
    .where(ownedWhere(historyChanges.userId, userId))
    .orderBy(asc(historyChanges.id));
  return rows.map(historyAdapters.dbToChange);
};

export const historyRepo = (db: Db, userId: string): HistoryRepo => {
  const scope: RepoScope = { db, userId };
  return {
    actions: () => actions(scope),
    changes: () => changes(scope),
  };
};
