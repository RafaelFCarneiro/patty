import { z } from 'zod';
import type { ValidationError } from './error.js';

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export type IsoDate = z.infer<typeof IsoDate>;

export const RangeFrom = IsoDate.optional().describe('Start date (inclusive, YYYY-MM-DD) — alternative to month/year');
export const RangeTo = IsoDate.optional().describe('End date (exclusive, YYYY-MM-DD) — alternative to month/year');

export const PeriodSchema = z.object({
  month: z.number().int().min(1).max(12).describe('Month (1–12)'),
  year: z.number().int().min(2000).max(2100).describe('Calendar year'),
});
export type Period = z.infer<typeof PeriodSchema>;

export const FilterMonth = PeriodSchema.shape.month
  .describe('Filter by month (1-12), with year — alternative to from/to')
  .optional();
export const FilterYear = PeriodSchema.shape.year
  .describe('Filter by year, with month — alternative to from/to')
  .optional();

export type DateRange = { from: string; to: string };
export type NullableDateRange = { from: string | null; to: string | null };
export type PeriodInput = { month?: number | null; year?: number | null; from?: IsoDate | null; to?: IsoDate | null };

export const periodErrors = {
  partialPeriod: {
    code: 'validation',
    issues: ['provide month and year together, or drop both and use from/to'],
  } satisfies ValidationError,
  exclusivePeriodRange: {
    code: 'validation',
    issues: ['provide month/year OR from/to, not both'],
  } satisfies ValidationError,
};
