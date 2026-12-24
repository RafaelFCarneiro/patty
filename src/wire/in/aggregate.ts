import { z } from 'zod';
import { AggregateMetric, AggregateSort, AggregateSpendingSchema } from '../../models/aggregate.js';
import { coerceToArray, coerceToNumber } from './coerce.js';

export const AggregateSpendingInputSchema = AggregateSpendingSchema.extend({
  metric: AggregateSpendingSchema.shape.metric.default(AggregateMetric.enum.sum),
  sort: AggregateSpendingSchema.shape.sort.default(AggregateSort.enum.desc),
  limit: z.preprocess(coerceToNumber, AggregateSpendingSchema.shape.limit.default(50)),
  month: z.preprocess(coerceToNumber, AggregateSpendingSchema.shape.month),
  year: z.preprocess(coerceToNumber, AggregateSpendingSchema.shape.year),
  tags: z.preprocess(coerceToArray, AggregateSpendingSchema.shape.tags).optional(),
});
export type AggregateSpendingInput = z.infer<typeof AggregateSpendingInputSchema>;
