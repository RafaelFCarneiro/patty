import {
  HistoryActionSchema,
  HistoryChangeSchema,
  type ChangeCount,
  type HistoryAction,
  type HistoryCaller,
  type HistoryChange,
  type HistoryExtent,
  type RecordedChange,
} from '../models/history.js';
import {
  HistoryCallerRowSchema,
  HistoryCountRowSchema,
  HistoryExtentRowSchema,
  type HistoryActionRow,
  type HistoryChangeRow,
  type NewHistoryChangeRow,
} from '../wire/db/history.js';

export const actionToDb = (action: HistoryAction, userId: string): HistoryActionRow => ({ ...action, userId });

export const changeToDb = (change: RecordedChange, actionId: string, userId: string): NewHistoryChangeRow => ({
  actionId,
  userId,
  recordType: change.recordType,
  recordId: change.recordId,
  label: JSON.stringify(change.label),
  change: change.change,
  currency: change.currency,
  isDetail: change.detail,
  fields: JSON.stringify(change.fields),
});

export const dbToAction = (row: HistoryActionRow): HistoryAction => HistoryActionSchema.parse(row);

export const dbToChange = (row: HistoryChangeRow): HistoryChange =>
  HistoryChangeSchema.parse({
    ...row,
    detail: row.isDetail,
    label: JSON.parse(row.label),
    fields: JSON.parse(row.fields),
  });

export const dbToCount = (row: unknown): ChangeCount => HistoryCountRowSchema.parse(row);

export const dbToCaller = (row: unknown): HistoryCaller => HistoryCallerRowSchema.parse(row);

export const dbToExtent = (row: unknown): HistoryExtent | null => {
  const { count, since, lastChangeId } = HistoryExtentRowSchema.parse(row);
  return since === null || lastChangeId === null ? null : { count, since, lastChangeId };
};
