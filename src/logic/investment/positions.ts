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
import * as legs from './legs.js';
import * as ratio from './ratio.js';

const NO_POSITION: PositionState = { quantity: 0, avgCost: 0 };

const EMPTY_WALK: Walk = { state: NO_POSITION, realized: {}, shortfall: null, error: 0 };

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

const reportedShortfall = (quantity: number): number => {
  const rounded = roundToDecimals(quantity, TRADE_PRECISION_DECIMALS);
  return rounded === 0 ? quantity : rounded;
};

const bought = (state: PositionState, event: InvestmentEvent): PositionState => {
  const quantity = state.quantity + event.quantity;
  const paid = state.quantity * state.avgCost + legs.buy(event);
  return { quantity, avgCost: paid / quantity };
};

const grown = (error: number, ...magnitudes: number[]): number =>
  error + Number.EPSILON * Math.max(...R.map(magnitudes, Math.abs));

const errorAfter = (error: number, before: PositionState, event: InvestmentEvent, after: PositionState): number =>
  ERROR_AFTER[event.type](error, before, event, after);

const ERROR_AFTER = {
  [InvestmentEventType.enum.opening]: (_error, _before, _event, after) => grown(0, after.quantity),
  [InvestmentEventType.enum.buy]: (error, before, event, after) =>
    grown(error, before.quantity, event.quantity, after.quantity),
  [InvestmentEventType.enum.sell]: (error, before, event, after) =>
    grown(error, before.quantity, event.quantity, after.quantity),
  [InvestmentEventType.enum.split]: (error, _before, event, after) =>
    grown(error * ratio.factor(event), after.quantity),
} as const satisfies Record<
  InvestmentEventType,
  (error: number, before: PositionState, event: InvestmentEvent, after: PositionState) => number
>;

const withoutResidue = (remaining: PositionState, bound: number): PositionState =>
  Math.abs(remaining.quantity) <= bound ? { ...remaining, quantity: 0 } : remaining;

const remainingAfter = (state: PositionState, event: InvestmentEvent): PositionState => ({
  quantity: state.quantity - event.quantity,
  avgCost: state.avgCost,
});

const sold = (state: PositionState, event: InvestmentEvent, error: number): PositionState =>
  withoutResidue(remainingAfter(state, event), errorAfter(error, state, event, remainingAfter(state, event)));

const EVENT_STEPS = {
  [InvestmentEventType.enum.opening]: (_state, event) => ({ quantity: event.quantity, avgCost: event.unitCost }),
  [InvestmentEventType.enum.buy]: bought,
  [InvestmentEventType.enum.sell]: sold,
  [InvestmentEventType.enum.split]: (state, event) => ({
    quantity: state.quantity * ratio.factor(event),
    avgCost: state.avgCost / ratio.factor(event),
  }),
} as const satisfies Record<
  InvestmentEventType,
  (state: PositionState, event: InvestmentEvent, error: number) => PositionState
>;

const applyEvent = (state: PositionState, event: InvestmentEvent, error: number): PositionState =>
  EVENT_STEPS[event.type](state, event, error);

const realizedBy = (state: PositionState, event: InvestmentEvent): Record<string, number> =>
  event.type === InvestmentEventType.enum.sell ? { [event.id]: legs.sell(event) - event.quantity * state.avgCost } : {};

const firstShortfall = (walk: Walk, state: PositionState, event: InvestmentEvent): Walk['shortfall'] =>
  walk.shortfall ?? (state.quantity < 0 ? { date: event.date, quantity: reportedShortfall(-state.quantity) } : null);

const advance = (walk: Walk, event: InvestmentEvent): Walk => {
  const state = applyEvent(walk.state, event, walk.error);
  return {
    state,
    realized: { ...walk.realized, ...realizedBy(walk.state, event) },
    shortfall: firstShortfall(walk, state, event),
    error: state.quantity === 0 ? 0 : errorAfter(walk.error, walk.state, event, state),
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
  const { state, realized, shortfall } = R.reduce(sorted, advance, EMPTY_WALK);
  return { state, realized, shortfall, precedesOpening: precedesOpening(sorted) };
};

export const fold = (events: readonly InvestmentEvent[]): PositionState => timeline(events).state;

const keyOf = (event: InvestmentEvent): string => JSON.stringify([event.accountId, event.assetId]);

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

export const foldAll = (events: readonly InvestmentEvent[]): Position[] =>
  R.pipe(events, R.groupBy(keyOf), R.values(), R.filter(R.isDefined), R.map(toPosition), R.filter(isHeld));
