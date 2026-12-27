import { isNonNullish } from 'remeda';
import type { DateRange, NullableDateRange, Period, PeriodInput, YearMonth } from '../models/date.js';

const pad = (n: number): string => String(n).padStart(2, '0');

export const periodRange = ({ month, year }: Period): DateRange => {
  const from = `${year}-${pad(month)}-01`;
  const to = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`;
  return { from, to };
};

export const toIsoDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const YEAR_MONTH_LENGTH = 'YYYY-MM'.length;

export const yearMonthOf = ({ month, year }: Period): YearMonth => `${year}-${pad(month)}`;

/** The month a `YYYY-MM-DD` date is in. */
export const monthOfDate = (date: string): YearMonth => date.slice(0, YEAR_MONTH_LENGTH);

/** The month `d` falls in on this computer, never UTC. */
export const toYearMonth = (d: Date): YearMonth => monthOfDate(toIsoDate(d));

export const previousMonth = (yearMonth: YearMonth): YearMonth => {
  const [year = 0, month = 0] = yearMonth.split('-').map(Number);
  return month === 1 ? yearMonthOf({ month: 12, year: year - 1 }) : yearMonthOf({ month: month - 1, year });
};

/** `date` (`YYYY-MM-DD`) moved by `days`, calendar arithmetic with no time zone in it. */
export const addDays = (date: string, days: number): string => {
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
};

export const hasPeriod = (input: PeriodInput): boolean => isNonNullish(input.month) && isNonNullish(input.year);

export const hasDateRange = (input: PeriodInput): boolean => isNonNullish(input.from) || isNonNullish(input.to);

export const assertHasPeriodOrRange = (input: PeriodInput): boolean => hasPeriod(input) || hasDateRange(input);

export const isMonthYearPaired = (input: PeriodInput): boolean =>
  isNonNullish(input.month) === isNonNullish(input.year);

export const assertExclusivePeriodOrRange = (input: PeriodInput): boolean => !(hasPeriod(input) && hasDateRange(input));

export const baselineRange = (period: Period, baselineMonths: number): DateRange => {
  const { from: to } = periodRange(period);
  const monthIndex = period.year * 12 + (period.month - 1) - baselineMonths;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex - year * 12 + 1;
  return { from: `${year}-${pad(month)}-01`, to };
};

export const daysBetween = (a: string, b: string): number => {
  const [ay, am, ad] = a.split('-').map(Number) as [number, number, number];
  const [by, bm, bd] = b.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
};

export const lookbackFrom = (today: string, lookbackMonths: number): string => {
  const [year, month] = today.split('-').map(Number) as [number, number];
  const monthIndex = year * 12 + (month - 1) - lookbackMonths;
  const fromYear = Math.floor(monthIndex / 12);
  const fromMonth = monthIndex - fromYear * 12 + 1;
  return `${fromYear}-${pad(fromMonth)}-01`;
};

export const periodBounds = (input: PeriodInput): NullableDateRange =>
  hasPeriod(input) ? periodRange({ month: input.month!, year: input.year! }) : { from: null, to: null };

export const resolveDateRange = (input: PeriodInput): NullableDateRange => {
  const range = hasPeriod(input) ? periodRange({ month: input.month!, year: input.year! }) : null;
  return {
    from: range?.from ?? input.from ?? null,
    to: range?.to ?? input.to ?? null,
  };
};

export const latestDate = (a: string, b: string): string => (a > b ? a : b);
