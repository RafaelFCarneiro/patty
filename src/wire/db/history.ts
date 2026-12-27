import { z } from 'zod';
import type { historyActions, historyChanges } from '../../diplomat/db/schema.js';

export type HistoryActionRow = typeof historyActions.$inferSelect;
export type HistoryChangeRow = typeof historyChanges.$inferSelect;
export type NewHistoryChangeRow = Omit<HistoryChangeRow, 'id'>;

/** An aggregate over no rows answers one row of nulls. */
export const HistoryExtentRowSchema = z.object({
  count: z.number().int(),
  since: z.string().nullable(),
  lastChangeId: z.number().int().nullable(),
});
