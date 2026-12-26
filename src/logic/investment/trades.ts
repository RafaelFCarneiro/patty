import type { PersistOutcome } from '@rfc0/effect-runner';
import { err, ok, type Result } from 'neverthrow';
import * as R from 'remeda';
import { AccountType, type Account } from '../../models/account.js';
import { isAccountOwnedType } from '../account.js';
import {
  InvestmentEventType,
  NO_SPLIT_FIELDS,
  NO_TRADE_FIELDS,
  TRADE_PRECISION_DECIMALS,
  investmentErrors,
  type CashAccountFacts,
  type DeletionFacts,
  type DeletionPlan,
  type EditFacts,
  type EventDraftFacts,
  type TradeDraftFacts,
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
import * as conversion from './conversion.js';
import * as investmentEvents from './events.js';
import * as idempotency from './idempotency.js';
import * as positions from './positions.js';

const SPLIT_FILLER_QUANTITY = 1;
const SPLIT_FILLER_UNIT_COST = 0;

export const build = (type: TradeType, facts: TradeDraftFacts, input: TradeInput): InvestmentEvent => ({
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
  quantity: SPLIT_FILLER_QUANTITY,
  unitCost: SPLIT_FILLER_UNIT_COST,
  ...NO_TRADE_FIELDS,
  ratioFrom: input.ratioFrom,
  ratioTo: input.ratioTo,
  note: input.note ?? null,
});

export const buildKey = (event: InvestmentEvent, discriminator?: string): string =>
  idempotency.deriveKey(event, TRADE_PRECISION_DECIMALS, discriminator);

export const isNotInvestmentAccount = ({ account }: Pick<RuleFacts, 'account'>): boolean =>
  account.type !== AccountType.enum.investment;

export const refuseNotInvestmentAccount = ({ account }: Pick<RuleFacts, 'account'>): InvestmentError =>
  investmentErrors.notInvestmentAccount(account.name, account.type);

const isNoopSplit = ({ candidate }: RuleFacts): boolean =>
  investmentEvents.isSplit(candidate) && candidate.ratioFrom === candidate.ratioTo;

const refuseNoopSplit = ({ asset }: RuleFacts): InvestmentError => investmentErrors.noopSplit(assetRules.label(asset));

const RULES: readonly EventRule[] = [
  [isNotInvestmentAccount, refuseNotInvestmentAccount],
  [isNoopSplit, refuseNoopSplit],
];

export const guardCash = (
  cash: CashAccountFacts,
  asset: Pick<Asset, 'symbol' | 'exchange' | 'currency'>,
): Result<void, InvestmentError> => {
  if (!isAccountOwnedType(cash.type)) return err(investmentErrors.cashAccountNotOwned(cash.name, cash.type));
  return cash.currency === asset.currency
    ? ok(undefined)
    : err(
        investmentErrors.cashCurrencyMismatch(
          { name: cash.name, currency: cash.currency },
          { label: assetRules.label(asset), currency: asset.currency },
        ),
      );
};

const guardRules = (facts: RuleFacts): Result<void, InvestmentError> => {
  const violated = R.find(RULES, ([isViolated]) => isViolated(facts));
  if (violated) return err(violated[1](facts));
  return facts.cash ? guardCash(facts.cash, facts.asset) : ok(undefined);
};

const planCreated = (facts: EventFacts): Result<EventPlan, InvestmentError> =>
  guardTimeline([...facts.events, facts.candidate], facts.asset).map((timeline) => ({
    event: facts.candidate,
    idempotencyKey: facts.idempotencyKey,
    created: true,
    timeline,
  }));

const replayed = (facts: EventFacts, recorded: InvestmentEvent): EventPlan => ({
  event: recorded,
  idempotencyKey: facts.idempotencyKey,
  created: false,
  timeline: positions.timeline(facts.events),
});

export const decide = (facts: EventFacts): Result<EventPlan, InvestmentError> =>
  facts.recorded ? ok(replayed(facts, facts.recorded)) : guardRules(facts).andThen(() => planCreated(facts));

export const guardTimeline = (
  events: readonly InvestmentEvent[],
  asset: Pick<Asset, 'symbol' | 'exchange'>,
): Result<Timeline, InvestmentError> => {
  const timeline = positions.timeline(events);
  const label = assetRules.label(asset);
  if (timeline.precedesOpening) return err(investmentErrors.precedesOpening(label, timeline.precedesOpening));
  return timeline.shortfall ? err(investmentErrors.negativePosition(label, timeline.shortfall)) : ok(timeline);
};

const summarize = (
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

const withEvent = (events: readonly InvestmentEvent[], event: InvestmentEvent): InvestmentEvent[] =>
  R.map(events, (stored) => (stored.id === event.id ? event : stored));

const guardOpeningDate = ({ entity, today }: EditFacts): Result<void, InvestmentError> =>
  investmentEvents.isFutureOpening(entity, today) ? err(investmentErrors.futureOpening(entity.date)) : ok(undefined);

export const decideEdit = (facts: EditFacts): Result<Timeline, InvestmentError> =>
  guardRules({ candidate: facts.entity, account: facts.snapshot, asset: facts.asset, cash: facts.cash })
    .andThen(() => guardOpeningDate(facts))
    .andThen(() => guardTimeline(withEvent(facts.events, facts.entity), facts.asset));

/** The last event on an account, whenever deleted, gives back the cash the account held before its holdings. */
export const decideDeletion = (facts: DeletionFacts): Result<DeletionPlan, InvestmentError> => {
  const remaining = R.filter(
    facts.events,
    (stored) => stored.assetId === facts.event.assetId && stored.id !== facts.event.id,
  );
  return guardTimeline(remaining, facts.asset).map(() => ({
    after: conversion.afterDeletion(facts.account, conversion.isLastEvent(facts.events, facts.event.id)),
  }));
};

export const resolveResponse = <T extends TradeResult>(planned: T, outcome: PersistOutcome): T => {
  const { id, created } = investmentEvents.persisted(outcome);
  return { ...planned, event: { ...planned.event, id }, created };
};
