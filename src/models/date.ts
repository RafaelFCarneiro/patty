import { z } from 'zod';
import type { ValidationError } from './error.js';

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export type IsoDate = z.infer<typeof IsoDate>;

export const RangeFrom = IsoDate.optional().describe('Start date (inclusive, YYYY-MM-DD) — alternative to month/year');
export const RangeTo = IsoDate.optional().describe('End date (exclusive, YYYY-MM-DD) — alternative to month/year');

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

export const PeriodSchema = z.object({
  month: z.number().int().min(1).max(12).describe('Month (1–12)'),
  year: z.number().int().min(MIN_YEAR).max(MAX_YEAR).describe('Calendar year'),
});
export type Period = z.infer<typeof PeriodSchema>;

const YEAR_MONTH_FORMAT = 'expected YYYY-MM';

const MONTH_PATTERN = '(0[1-9]|1[0-2])';

/** A real month of any year, as stored: the month before the first accepted one is still a month. */
export const YearMonth = z.string().regex(new RegExp(`^\\d{4}-${MONTH_PATTERN}$`), YEAR_MONTH_FORMAT);
export type YearMonth = z.infer<typeof YearMonth>;

export const InputYearMonth = z
  .string()
  .regex(new RegExp(`^(${MIN_YEAR / 100}\\d{2}|${MAX_YEAR})-${MONTH_PATTERN}$`), YEAR_MONTH_FORMAT);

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
