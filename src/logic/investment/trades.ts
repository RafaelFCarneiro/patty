import { err, ok, type Result } from 'neverthrow';
import * as R from 'remeda';
import { ACCOUNT_OWNED_TYPES, AccountType, type Account } from '../../models/account.js';
import {
  InvestmentEventType,
  investmentErrors,
  type EventDraftFacts,
  type EventFacts,
  type EventPlan,
  type EventRule,
  type InvestmentError,
  type InvestmentEvent,
  type PositionState,
  type PositionSummary,
  type RecordSplitInput,
  type SellResult,
  type TradeInput,
  type TradeResult,
  type TradeType,
  type Timeline,
} from '../../models/investment/core.js';
import type { Asset } from '../../models/investment/asset.js';
import { roundToDecimals } from '../money.js';
import * as assetRules from './asset.js';
import * as investmentEvents from './events.js';
import * as idempotency from './idempotency.js';
import * as positions from './positions.js';

/** Trades and splits are keyed at a precision finer than any currency: a quote can carry more than 2 decimals. */
export const KEY_DECIMALS = 8;

/** A split has no quantity or cost; these fill the columns every event carries. */
const SPLIT_QUANTITY = 1;
const SPLIT_UNIT_COST = 0;

const NO_TRADE_FIELDS = { fees: null, cashAccountId: null } as const;
const NO_SPLIT_FIELDS = { ratioFrom: null, ratioTo: null } as const;

export const tradeEvent = (
  type: TradeType,
  facts: EventDraftFacts & { cash: Pick<Account, 'id'> },
  input: TradeInput,
): InvestmentEvent => ({
  id: facts.id,
  accountId: facts.account.id,
  assetId: facts.asset.id,
  type,
  date: input.date,
  quantity: input.quantity,
  unitCost: input.price,
  fees: input.fees ?? 0,
  cashAccountId: facts.cash.id,
  ...NO_SPLIT_FIELDS,
  note: input.note ?? null,
});

export const splitEvent = (facts: EventDraftFacts, input: RecordSplitInput): InvestmentEvent => ({
  id: facts.id,
  accountId: facts.account.id,
  assetId: facts.asset.id,
  type: InvestmentEventType.enum.split,
  date: input.date,
  quantity: SPLIT_QUANTITY,
  unitCost: SPLIT_UNIT_COST,
  ...NO_TRADE_FIELDS,
  ratioFrom: input.ratioFrom,
  ratioTo: input.ratioTo,
  note: input.note ?? null,
});

export const keyOf = (event: InvestmentEvent, discriminator?: string): string =>
  idempotency.deriveKey(event, KEY_DECIMALS, discriminator);

const isNotInvestmentAccount = ({ account }: EventFacts): boolean => account.type !== AccountType.enum.investment;

const refuseNotInvestmentAccount = ({ account }: EventFacts): InvestmentError =>
  investmentErrors.notInvestmentAccount(account.name, account.type);

const cashIsNotOwned = ({ cash }: EventFacts): boolean => cash !== undefined && !ACCOUNT_OWNED_TYPES.has(cash.type);

const refuseCashNotOwned = ({ cash }: EventFacts): InvestmentError =>
  investmentErrors.cashAccountNotOwned(cash?.name ?? '', cash?.type ?? '');

const cashCurrencyDiffers = ({ cash, asset }: EventFacts): boolean =>
  cash !== undefined && cash.currency !== asset.currency;

const refuseCashCurrency = ({ cash, asset }: EventFacts): InvestmentError =>
  investmentErrors.cashCurrencyMismatch(
    { name: cash?.name ?? '', currency: cash?.currency ?? '' },
    { label: assetRules.label(asset), currency: asset.currency },
  );

const isNoopSplit = ({ candidate }: EventFacts): boolean =>
  candidate.type === InvestmentEventType.enum.split && candidate.ratioFrom === candidate.ratioTo;

const refuseNoopSplit = ({ asset }: EventFacts): InvestmentError => investmentErrors.noopSplit(assetRules.label(asset));

const RULES: readonly EventRule[] = [
  [isNotInvestmentAccount, refuseNotInvestmentAccount],
  [cashIsNotOwned, refuseCashNotOwned],
  [cashCurrencyDiffers, refuseCashCurrency],
  [isNoopSplit, refuseNoopSplit],
];

/** The rules every buy, sell and split obeys, new or edited: its account, its cash account and its ratio. */
export const check = (facts: EventFacts): Result<void, InvestmentError> => {
  const violated = R.find(RULES, ([isViolated]) => isViolated(facts));
  return violated ? err(violated[1](facts)) : ok(undefined);
};

const planned = (facts: EventFacts): Result<EventPlan, InvestmentError> => {
  const timeline = positions.timeline([...facts.events, facts.candidate]);
  return timeline.shortfall
    ? err(investmentErrors.negativePosition(assetRules.label(facts.asset), timeline.shortfall))
    : ok({ event: facts.candidate, idempotencyKey: facts.idempotencyKey, created: true, timeline });
};

const replayed = (facts: EventFacts, recorded: InvestmentEvent): EventPlan => ({
  event: recorded,
  idempotencyKey: facts.idempotencyKey,
  created: false,
  timeline: positions.timeline(facts.events),
});

/** Decide a new buy, sell or split: the account and the cash must fit, a replay answers as recorded, and the
 *  position must never go short at any date. */
export const plan = (facts: EventFacts): Result<EventPlan, InvestmentError> =>
  check(facts).andThen(() => (facts.recorded ? ok(replayed(facts, facts.recorded)) : planned(facts)));

/** An event that changes (edited or removed) must leave the position whole at every date. */
export const guardTimeline = (
  events: readonly InvestmentEvent[],
  asset: Pick<Asset, 'symbol' | 'exchange'>,
): Result<Timeline, InvestmentError> => {
  const timeline = positions.timeline(events);
  return timeline.shortfall
    ? err(investmentErrors.negativePosition(assetRules.label(asset), timeline.shortfall))
    : ok(timeline);
};

export const summarize = (
  state: PositionState,
  account: Pick<Account, 'name'>,
  asset: Pick<Asset, 'symbol' | 'exchange'>,
  decimals: number,
): PositionSummary => ({
  account: account.name,
  asset: assetRules.label(asset),
  quantity: state.quantity,
  avgCost: state.avgCost,
  costBasis: roundToDecimals(state.quantity * state.avgCost, decimals),
});

type ResultParts = {
  plan: EventPlan;
  account: Pick<Account, 'name'>;
  asset: Pick<Asset, 'symbol' | 'exchange'>;
  cash?: Pick<Account, 'name'>;
  decimals: number;
};

export const tradeResult = ({ plan: decided, account, asset, cash, decimals }: ResultParts): TradeResult => ({
  event: investmentEvents.view(decided.event, account, asset, cash),
  position: summarize(decided.timeline.state, account, asset, decimals),
  created: decided.created,
});

export const sellResult = (parts: ResultParts): SellResult => ({
  ...tradeResult(parts),
  realizedPnl: roundToDecimals(parts.plan.timeline.realized[parts.plan.event.id] ?? 0, parts.decimals),
});
