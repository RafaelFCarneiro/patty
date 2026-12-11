import * as R from 'remeda';
import {
  InvestmentEventType,
  TRADE_PRECISION_DECIMALS,
  type InvestmentEvent,
  type Position,
  type PositionState,
  type Timeline,
  type Walk,
  type BoundStep,
} from '../../models/investment/core.js';
import { roundToDecimals } from '../money.js';
import * as legs from './legs.js';
import * as ratio from './ratio.js';

const NO_POSITION: PositionState = { quantity: 0, avgCost: 0 };

const EMPTY_WALK: Walk = { state: NO_POSITION, realized: {}, shortfall: null, errorBound: 0 };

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

const withRoundingStep = (bound: number, ...magnitudes: number[]): number =>
  bound + Number.EPSILON * Math.max(...R.map(magnitudes, Math.abs));

const boundAfterTrade: BoundStep = (bound, before, event, raw) =>
  withRoundingStep(bound, before.quantity, event.quantity, raw.quantity);

const BOUND_AFTER = {
  [InvestmentEventType.enum.opening]: (_bound, _before, _event, raw) => withRoundingStep(0, raw.quantity),
  [InvestmentEventType.enum.buy]: boundAfterTrade,
  [InvestmentEventType.enum.sell]: boundAfterTrade,
  [InvestmentEventType.enum.split]: (bound, _before, event, raw) =>
    withRoundingStep(bound * ratio.factor(event), raw.quantity),
} as const satisfies Record<InvestmentEventType, BoundStep>;

const withoutResidue = (raw: PositionState, bound: number): PositionState =>
  Math.abs(raw.quantity) <= bound ? { ...raw, quantity: 0 } : raw;

const EVENT_STEPS = {
  [InvestmentEventType.enum.opening]: (_state, event) => ({ quantity: event.quantity, avgCost: event.unitCost }),
  [InvestmentEventType.enum.buy]: bought,
  [InvestmentEventType.enum.sell]: (state, event) => ({
    quantity: state.quantity - event.quantity,
    avgCost: state.avgCost,
  }),
  [InvestmentEventType.enum.split]: (state, event) => ({
    quantity: state.quantity * ratio.factor(event),
    avgCost: state.avgCost / ratio.factor(event),
  }),
} as const satisfies Record<InvestmentEventType, (state: PositionState, event: InvestmentEvent) => PositionState>;

const realizedBy = (state: PositionState, event: InvestmentEvent): Record<string, number> =>
  event.type === InvestmentEventType.enum.sell ? { [event.id]: legs.sell(event) - event.quantity * state.avgCost } : {};

const firstShortfall = (walk: Walk, state: PositionState, event: InvestmentEvent): Walk['shortfall'] =>
  walk.shortfall ?? (state.quantity < 0 ? { date: event.date, quantity: reportedShortfall(-state.quantity) } : null);

const advance = (walk: Walk, event: InvestmentEvent): Walk => {
  const raw = EVENT_STEPS[event.type](walk.state, event);
  const bound = BOUND_AFTER[event.type](walk.errorBound, walk.state, event, raw);
  const state = withoutResidue(raw, bound);
  return {
    state,
    realized: { ...walk.realized, ...realizedBy(walk.state, event) },
    shortfall: firstShortfall(walk, state, event),
    errorBound: state.quantity === 0 ? 0 : bound,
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
