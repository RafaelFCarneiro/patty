import { z } from 'zod';
import { ClearHistorySchema, DEFAULT_ACTION_PAGE, ListChangesSchema } from '../../models/history.js';
import { coerceToNumber } from './coerce.js';

const limit = ListChangesSchema.shape.limit;

export const ListChangesArgsSchema = ListChangesSchema.extend({ limit: limit.optional().default(DEFAULT_ACTION_PAGE) });

export const ListChangesQuerySchema = ListChangesSchema.extend({
  limit: z.preprocess(coerceToNumber, limit).optional().default(DEFAULT_ACTION_PAGE),
});

export const ClearHistoryFormSchema = ClearHistorySchema.extend({
  upTo: z.preprocess(coerceToNumber, ClearHistorySchema.shape.upTo),
});
