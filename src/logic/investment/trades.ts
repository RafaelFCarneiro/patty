import { err, ok, type Result } from 'neverthrow';
import * as R from 'remeda';
import { ACCOUNT_OWNED_TYPES, AccountType, type Account } from '../../models/account.js';
import {
  InvestmentEventType,
  investmentErrors,
  type CashAccountFacts,
  type EventDraftFacts,
  type EventFacts,
  type EventPlan,
  type EventRule,
  type ResultParts,
  type RuleFacts,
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

export const buildTrade = (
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

export const buildSplit = (facts: EventDraftFacts, input: RecordSplitInput): InvestmentEvent => ({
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

export const buildKey = (event: InvestmentEvent, discriminator?: string): string =>
  idempotency.deriveKey(event, KEY_DECIMALS, discriminator);

const isNotInvestmentAccount = ({ account }: RuleFacts): boolean => account.type !== AccountType.enum.investment;

const refuseNotInvestmentAccount = ({ account }: RuleFacts): InvestmentError =>
  investmentErrors.notInvestmentAccount(account.name, account.type);

const isNoopSplit = ({ candidate }: RuleFacts): boolean =>
  candidate.type === InvestmentEventType.enum.split && candidate.ratioFrom === candidate.ratioTo;

const refuseNoopSplit = ({ asset }: RuleFacts): InvestmentError => investmentErrors.noopSplit(assetRules.label(asset));

const RULES: readonly EventRule[] = [
  [isNotInvestmentAccount, refuseNotInvestmentAccount],
  [isNoopSplit, refuseNoopSplit],
];

/** Where a cash leg or a dividend lands: an account of the caller's that holds cash, in the asset's currency. */
export const guardCash = (
  cash: CashAccountFacts,
  asset: Pick<Asset, 'symbol' | 'exchange' | 'currency'>,
): Result<void, InvestmentError> => {
  if (!ACCOUNT_OWNED_TYPES.has(cash.type)) return err(investmentErrors.cashAccountNotOwned(cash.name, cash.type));
  return cash.currency === asset.currency
    ? ok(undefined)
    : err(
        investmentErrors.cashCurrencyMismatch(
          { name: cash.name, currency: cash.currency },
          { label: assetRules.label(asset), currency: asset.currency },
        ),
      );
};

export const check = (facts: RuleFacts): Result<void, InvestmentError> => {
  const violated = R.find(RULES, ([isViolated]) => isViolated(facts));
  if (violated) return err(violated[1](facts));
  return facts.cash ? guardCash(facts.cash, facts.asset) : ok(undefined);
};

const shortfallOr = (facts: EventFacts, timeline: Timeline): Result<EventPlan, InvestmentError> =>
  timeline.shortfall
    ? err(investmentErrors.negativePosition(assetRules.label(facts.asset), timeline.shortfall))
    : ok({ event: facts.candidate, idempotencyKey: facts.idempotencyKey, created: true, timeline });

const replayed = (facts: EventFacts, recorded: InvestmentEvent): EventPlan => ({
  event: recorded,
  idempotencyKey: facts.idempotencyKey,
  created: false,
  timeline: positions.timeline(facts.events),
});

export const decide = (facts: EventFacts): Result<EventPlan, InvestmentError> =>
  check(facts).andThen(() =>
    facts.recorded
      ? ok(replayed(facts, facts.recorded))
      : shortfallOr(facts, positions.timeline([...facts.events, facts.candidate])),
  );

/** The key an edited buy, sell or split now answers to; an opening keeps the identity it is looked up by. */
export const editedKey = (event: InvestmentEvent): string | undefined =>
  investmentEvents.isOpening(event) ? undefined : buildKey(event);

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

export const buildResult = ({ plan, decimals, settlement }: ResultParts): TradeResult => ({
  event: investmentEvents.view(plan.event, settlement.account, settlement.asset, settlement.cash),
  position: summarize(plan.timeline.state, settlement.account, settlement.asset, decimals),
  created: plan.created,
});

export const buildSellResult = (parts: ResultParts): SellResult => ({
  ...buildResult(parts),
  realizedPnl: roundToDecimals(parts.plan.timeline.realized[parts.plan.event.id] ?? 0, parts.decimals),
});
