import type { historyActions, historyChanges } from '../../diplomat/db/schema.js';

export type HistoryActionRow = typeof historyActions.$inferSelect;
export type HistoryChangeRow = typeof historyChanges.$inferSelect;
export type NewHistoryChangeRow = Omit<HistoryChangeRow, 'id'>;
