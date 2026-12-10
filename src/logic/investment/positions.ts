import * as R from 'remeda';
import {
  InvestmentEventType,
  TRADE_PRECISION_DECIMALS,
  type InvestmentEvent,
  type Position,
  type PositionState,
  type Timeline,
  type Walk,
} from '../../models/investment/core.js';
import { roundToDecimals } from '../money.js';
import * as timestamp from '../timestamp.js';
import { buyLeg, sellLeg } from './legs.js';

const NO_POSITION: PositionState = { quantity: 0, avgCost: 0 };

const EMPTY_WALK: Walk = { state: NO_POSITION, realized: {}, shortfall: null };

const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;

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

const withoutResidue = (quantity: number): number => (Math.abs(quantity) < QUANTITY_EPSILON ? 0 : quantity);

const splitFactor = (event: InvestmentEvent): number => (event.ratioTo ?? 1) / (event.ratioFrom ?? 1);

const bought = (state: PositionState, event: InvestmentEvent): PositionState => {
  const quantity = state.quantity + event.quantity;
  const paid = state.quantity * state.avgCost + buyLeg(event);
  return { quantity, avgCost: paid / quantity };
};

const EVENT_STEPS = {
  [InvestmentEventType.enum.opening]: (_state, event) => ({ quantity: event.quantity, avgCost: event.unitCost }),
  [InvestmentEventType.enum.buy]: bought,
  [InvestmentEventType.enum.sell]: (state, event) => ({
    quantity: withoutResidue(state.quantity - event.quantity),
    avgCost: state.avgCost,
  }),
  [InvestmentEventType.enum.split]: (state, event) => ({
    quantity: state.quantity * splitFactor(event),
    avgCost: state.avgCost / splitFactor(event),
  }),
} as const satisfies Record<InvestmentEventType, (state: PositionState, event: InvestmentEvent) => PositionState>;

const applyEvent = (state: PositionState, event: InvestmentEvent): PositionState =>
  EVENT_STEPS[event.type](state, event);

const realizedBy = (state: PositionState, event: InvestmentEvent): Record<string, number> =>
  event.type === InvestmentEventType.enum.sell ? { [event.id]: sellLeg(event) - event.quantity * state.avgCost } : {};

const firstShortfall = (walk: Walk, state: PositionState, event: InvestmentEvent): Walk['shortfall'] =>
  walk.shortfall ??
  (state.quantity < 0
    ? { date: event.date, quantity: roundToDecimals(-state.quantity, TRADE_PRECISION_DECIMALS) }
    : null);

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

const quoteDate = (asOf: string): string => timestamp.parse(asOf).toISOString().slice(0, ISO_DATE_LENGTH);

/** What a quote taken before a position's splits must be multiplied by to price today's units: each split that counts
 *  today and is dated after the quote's UTC date scales it by ratioFrom/ratioTo. */
export const positionKeyOf = (item: { accountId: string; assetId: string }): string =>
  JSON.stringify([item.accountId, item.assetId]);

export const quoteSplitFactor = (splits: readonly InvestmentEvent[], today: string, quoteAsOf: string): number =>
  R.pipe(
    splits,
    R.filter(countsToday(today)),
    R.filter((event) => event.type === InvestmentEventType.enum.split && event.date > quoteDate(quoteAsOf)),
    R.reduce((factor, split) => factor * ((split.ratioFrom ?? 1) / (split.ratioTo ?? 1)), 1),
  );

export const foldAll = (events: readonly InvestmentEvent[]): Position[] =>
  R.pipe(
    events,
    R.groupBy((event: InvestmentEvent) => positionKeyOf(event)),
    R.values(),
    R.filter(R.isDefined),
    R.map(toPosition),
    R.filter(isHeld),
  );
