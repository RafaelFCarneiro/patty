import * as R from 'remeda';
import {
  InvestmentEventType,
  TRADE_PRECISION_DECIMALS,
  type InvestmentEvent,
  type Position,
  type PositionState,
  type SplitsByAsset,
  type Timeline,
  type Walk,
} from '../../models/investment/core.js';
import { roundToDecimals } from '../money.js';
import * as timestamp from '../timestamp.js';
import { isSplit } from './events.js';
import { buyLeg, sellLeg } from './legs.js';
import * as ratio from './ratio.js';

const NO_POSITION: PositionState = { quantity: 0, avgCost: 0 };

const EMPTY_WALK: Walk = { state: NO_POSITION, realized: {}, shortfall: null };

const QUANTITY_EPSILON = 10 ** -(TRADE_PRECISION_DECIMALS + 1);

/** The order of events that share a date: a same-day sell sees that day's buys, a same-day buy sees the split. */
const SAME_DATE_ORDER = {
  [InvestmentEventType.enum.opening]: 0,
  [InvestmentEventType.enum.split]: 1,
  [InvestmentEventType.enum.buy]: 2,
  [InvestmentEventType.enum.sell]: 3,
} as const satisfies Record<InvestmentEventType, number>;

export const ordered = (events: readonly InvestmentEvent[]): InvestmentEvent[] =>
  R.sortBy(
    events,
    (event) => event.date,
    (event) => SAME_DATE_ORDER[event.type],
    (event) => event.id,
  );

const withoutResidue = (remaining: number, held: number, sold: number): number =>
  Math.abs(remaining) < QUANTITY_EPSILON * Math.max(Math.abs(held), Math.abs(sold)) ? 0 : remaining;

const reportedShortfall = (quantity: number): number => roundToDecimals(quantity, TRADE_PRECISION_DECIMALS) || quantity;

const bought = (state: PositionState, event: InvestmentEvent): PositionState => {
  const quantity = state.quantity + event.quantity;
  const paid = state.quantity * state.avgCost + buyLeg(event);
  return { quantity, avgCost: paid / quantity };
};

const EVENT_STEPS = {
  [InvestmentEventType.enum.opening]: (_state, event) => ({ quantity: event.quantity, avgCost: event.unitCost }),
  [InvestmentEventType.enum.buy]: bought,
  [InvestmentEventType.enum.sell]: (state, event) => ({
    quantity: withoutResidue(state.quantity - event.quantity, state.quantity, event.quantity),
    avgCost: state.avgCost,
  }),
  [InvestmentEventType.enum.split]: (state, event) => ({
    quantity: state.quantity * ratio.factor(event),
    avgCost: state.avgCost / ratio.factor(event),
  }),
} as const satisfies Record<InvestmentEventType, (state: PositionState, event: InvestmentEvent) => PositionState>;

const applyEvent = (state: PositionState, event: InvestmentEvent): PositionState =>
  EVENT_STEPS[event.type](state, event);

const realizedBy = (state: PositionState, event: InvestmentEvent): Record<string, number> =>
  event.type === InvestmentEventType.enum.sell ? { [event.id]: sellLeg(event) - event.quantity * state.avgCost } : {};

const firstShortfall = (walk: Walk, state: PositionState, event: InvestmentEvent): Walk['shortfall'] =>
  walk.shortfall ?? (state.quantity < 0 ? { date: event.date, quantity: reportedShortfall(-state.quantity) } : null);

const advance = (walk: Walk, event: InvestmentEvent): Walk => {
  const state = applyEvent(walk.state, event);
  return {
    state,
    realized: { ...walk.realized, ...realizedBy(walk.state, event) },
    shortfall: firstShortfall(walk, state, event),
  };
};

const precedesOpening = (sorted: readonly InvestmentEvent[]): Timeline['precedesOpening'] => {
  const opening = R.find(sorted, (event) => event.type === InvestmentEventType.enum.opening);
  const first = sorted[0];
  return opening && first && first !== opening
    ? { type: first.type, date: first.date, openingDate: opening.date }
    : null;
};

export const timeline = (events: readonly InvestmentEvent[]): Timeline => {
  const sorted = ordered(events);
  return { ...R.reduce(sorted, advance, EMPTY_WALK), precedesOpening: precedesOpening(sorted) };
};

export const fold = (events: readonly InvestmentEvent[]): PositionState => timeline(events).state;

const positionKeyOf = (event: InvestmentEvent): string => JSON.stringify([event.accountId, event.assetId]);

const splitKeyOf = (event: InvestmentEvent): string =>
  JSON.stringify([event.assetId, event.date, ...ratio.reduced(event)]);

const timesRecordedByOneAccount = (split: readonly InvestmentEvent[]): number =>
  Math.max(...R.values(R.countBy(split, (event) => event.accountId)));

const toPosition = (events: readonly [InvestmentEvent, ...InvestmentEvent[]]): Position => ({
  accountId: events[0].accountId,
  assetId: events[0].assetId,
  ...fold(events),
});

const isHeld = (position: Position): boolean => position.quantity > 0;

export const countsToday =
  (today: string) =>
  (event: Pick<InvestmentEvent, 'type' | 'date'>): boolean =>
    event.type === InvestmentEventType.enum.opening || event.date <= today;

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
export const quoteSplitFactor = (splits: readonly InvestmentEvent[], quoteAsOf: string): number =>
  1 / productOfFactors(splits, isSplitAfter(timestamp.utcDate(quoteAsOf)));

/** For an opening's units: splits strictly between the quote's day and the opening's date apply; later ones undo. */
export const openingSplitFactor = (
  splits: readonly InvestmentEvent[],
  quoteAsOf: string,
  openingDate: string,
): number => {
  const quoteDay = timestamp.utcDate(quoteAsOf);
  return (
    productOfFactors(splits, isSplitUndone(quoteDay, openingDate)) /
    productOfFactors(splits, isSplitBetween(quoteDay, openingDate))
  );
};

const oneAccountsRecordings = (recordings: readonly InvestmentEvent[]): InvestmentEvent[] =>
  R.take(recordings, timesRecordedByOneAccount(recordings));

export const splitsByAsset = (events: readonly InvestmentEvent[]): SplitsByAsset =>
  R.pipe(
    events,
    R.filter(isSplit),
    R.groupBy(splitKeyOf),
    R.values(),
    R.filter(R.isDefined),
    R.flatMap(oneAccountsRecordings),
    R.groupBy((event) => event.assetId),
  );

export const foldAll = (events: readonly InvestmentEvent[]): Position[] =>
  R.pipe(events, R.groupBy(positionKeyOf), R.values(), R.filter(R.isDefined), R.map(toPosition), R.filter(isHeld));
