import * as R from 'remeda';
import type { InvestmentEvent, SplitsByAsset } from '../../models/investment/core.js';
import * as timestamp from '../timestamp.js';
import { isSplit } from './events.js';
import * as ratio from './ratio.js';

const splitKeyOf = (event: InvestmentEvent): string =>
  JSON.stringify([event.assetId, event.date, ...ratio.reduced(event)]);

const isSplitAfter =
  (quoteDay: string) =>
  (split: InvestmentEvent): boolean =>
    split.date > quoteDay;

const isSplitBetween =
  (quoteDay: string, openingDate: string) =>
  (split: InvestmentEvent): boolean =>
    split.date > quoteDay && split.date < openingDate;

const isSplitUndone =
  (quoteDay: string, openingDate: string) =>
  (split: InvestmentEvent): boolean =>
    openingDate <= split.date && split.date <= quoteDay;

const productOfFactors = (splits: readonly InvestmentEvent[], isCounted: (split: InvestmentEvent) => boolean): number =>
  R.pipe(splits, R.filter(isCounted), R.map(ratio.factor), R.product());

/** What a quote is multiplied by to price today's units: every split dated after the quote's UTC date applies. */
export const quoteFactor = (splits: readonly InvestmentEvent[], quoteAsOf: string): number =>
  1 / productOfFactors(splits, isSplitAfter(timestamp.utcDate(quoteAsOf)));

/**
 * For an opening's units: splits strictly between the quote's day and the opening's date apply;
 * splits from the opening's date through the quote's day are undone.
 */
export const openingFactor = (splits: readonly InvestmentEvent[], quoteAsOf: string, openingDate: string): number => {
  const quoteDay = timestamp.utcDate(quoteAsOf);
  return (
    productOfFactors(splits, isSplitUndone(quoteDay, openingDate)) /
    productOfFactors(splits, isSplitBetween(quoteDay, openingDate))
  );
};

const oneAccountsRecordings = (recordings: readonly InvestmentEvent[]): InvestmentEvent[] =>
  R.take(recordings, Math.max(...R.values(R.countBy(recordings, (event) => event.accountId))));

export const byAsset = (events: readonly InvestmentEvent[]): SplitsByAsset =>
  R.pipe(
    events,
    R.filter(isSplit),
    R.groupBy(splitKeyOf),
    R.values(),
    R.filter(R.isDefined),
    R.flatMap(oneAccountsRecordings),
    R.groupBy((event) => event.assetId),
  );
