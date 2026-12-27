import { z } from 'zod';
import { PrincipalVia } from '../../models/auth/principal.js';
import { HistoryChangeKind, HistoryRecordType } from '../../models/history.js';
import type { historyActions, historyChanges } from '../../diplomat/db/schema.js';

export type HistoryActionRow = typeof historyActions.$inferSelect;
export type HistoryChangeRow = typeof historyChanges.$inferSelect;
export type NewHistoryChangeRow = Omit<HistoryChangeRow, 'id'>;

export const HistoryCountRowSchema = z.object({
  actionId: z.string(),
  type: HistoryRecordType,
  change: HistoryChangeKind,
  detail: z.boolean(),
  count: z.number().int(),
});

export const HistoryCallerRowSchema = z.object({ via: PrincipalVia, callerName: z.string().nullable() });

/** An aggregate over no rows answers one row of nulls. */
export const HistoryExtentRowSchema = z.object({
  count: z.number().int(),
  since: z.string().nullable(),
  lastChangeId: z.number().int().nullable(),
});
