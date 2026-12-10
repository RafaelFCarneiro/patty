import type { PersistOutcome } from '@rfc0/effect-runner';
import { err, ok, type Result } from 'neverthrow';
import * as R from 'remeda';
import type { Account } from '../../models/account.js';
import {
  InvestmentEventType,
  TRADE_PRECISION_DECIMALS,
  investmentErrors,
  investmentWarnings,
  NO_SPLIT_FIELDS,
  NO_TRADE_FIELDS,
  type CostQuote,
  type CostResolution,
  type InvestmentError,
  type InvestmentEvent,
  type OpeningFacts,
  type OpeningPlan,
  type OpenPositionResult,
  type OpeningRule,
} from '../../models/investment/core.js';
import type { Asset, AssetPrice } from '../../models/investment/asset.js';
import { roundToDecimals } from '../money.js';
import * as assetRules from './asset.js';
import * as investmentEvents from './events.js';
import * as conversion from './conversion.js';
import * as idempotency from './idempotency.js';
import * as splits from './splits.js';
import * as trades from './trades.js';

const positionEvents = ({ account, assetEvents }: OpeningFacts): InvestmentEvent[] =>
  R.filter(assetEvents, (event) => event.accountId === account.id);

const existingOpeningOf = (facts: OpeningFacts): InvestmentEvent | undefined =>
  R.find(positionEvents(facts), investmentEvents.isOpening);

const refuseOpeningExists = ({ account, asset }: OpeningFacts): InvestmentError =>
  investmentErrors.openingExists(account.name, assetRules.label(asset));

const givenCost = ({ input }: OpeningFacts): CostResolution | undefined =>
  input.avgCost === undefined ? undefined : { unitCost: input.avgCost, warnings: [] };

const openingDateOf = ({ input, today }: OpeningFacts): string => input.date ?? today;

const adjustForSplits = (facts: OpeningFacts, quote: AssetPrice): CostQuote => {
  const factor = splits.openingFactor(
    splits.byAsset(facts.assetEvents)[facts.asset.id] ?? [],
    quote.asOf,
    openingDateOf(facts),
  );
  return { price: quote.price * factor, asOf: quote.asOf, splitAdjusted: factor !== 1 };
};

export const costQuote = (facts: OpeningFacts): CostQuote | undefined =>
  facts.price && adjustForSplits(facts, facts.price);

const roundedForDisplay = (quote: CostQuote): CostQuote => ({
  ...quote,
  price: roundToDecimals(quote.price, TRADE_PRECISION_DECIMALS),
});

const costFromLatestPrice = (facts: OpeningFacts): CostResolution | undefined => {
  const quote = costQuote(facts);
  return (
    quote && {
      unitCost: quote.price,
      warnings: [investmentWarnings.costFromPrice(assetRules.label(facts.asset), roundedForDisplay(quote))],
    }
  );
};

const resolveUnitCost = (facts: OpeningFacts): Result<CostResolution, InvestmentError> => {
  const resolution = givenCost(facts) ?? costFromLatestPrice(facts);
  return resolution ? ok(resolution) : err(investmentErrors.noPriceNoCost(assetRules.label(facts.asset)));
};

const openingEvent = (facts: OpeningFacts, unitCost: number): InvestmentEvent => ({
  id: facts.id,
  accountId: facts.account.id,
  assetId: facts.asset.id,
  type: InvestmentEventType.enum.opening,
  date: openingDateOf(facts),
  quantity: facts.input.quantity,
  unitCost,
  ...NO_TRADE_FIELDS,
  ...NO_SPLIT_FIELDS,
  note: facts.input.note ?? null,
});

const isRecordedAgain = (facts: OpeningFacts): boolean => {
  const cost = givenCost(facts) ?? costFromLatestPrice(facts);
  const existing = existingOpeningOf(facts);
  return (
    existing !== undefined &&
    cost !== undefined &&
    idempotency.deriveKey(openingEvent(facts, cost.unitCost), facts.decimals) ===
      idempotency.deriveKey(existing, facts.decimals)
  );
};

const conflictsWithExistingOpening = (facts: OpeningFacts): boolean =>
  existingOpeningOf(facts) !== undefined && !isRecordedAgain(facts);

const RULES: readonly OpeningRule[] = [
  [trades.isNotInvestmentAccount, trades.refuseNotInvestmentAccount],
  [conflictsWithExistingOpening, refuseOpeningExists],
];

const existingActivity = ({ activity, accountDecimals }: OpeningFacts): OpeningPlan['existingActivity'] => ({
  transactions: activity.transactions,
  net: roundToDecimals(conversion.netMovement(activity.movements), accountDecimals),
});

const activityWarnings = (facts: OpeningFacts): string[] =>
  facts.activity.transactions > 0
    ? [investmentWarnings.existingActivity(facts.activity.transactions, existingActivity(facts).net)]
    : [];

const buildOpeningPlan = (facts: OpeningFacts, { unitCost, warnings }: CostResolution): OpeningPlan => {
  const event = openingEvent(facts, unitCost);
  return {
    event,
    idempotencyKey: idempotency.deriveKey(event, facts.decimals),
    ...conversion.afterOpening(
      facts.account,
      facts.input.remainingCash ?? 0,
      facts.activity.movements,
      facts.accountDecimals,
    ),
    warnings: [...warnings, ...activityWarnings(facts)],
    existingActivity: existingActivity(facts),
    recordedBefore: existingOpeningOf(facts) ?? null,
  };
};

const guardPosition = (facts: OpeningFacts, plan: OpeningPlan): Result<OpeningPlan, InvestmentError> =>
  existingOpeningOf(facts)
    ? ok(plan)
    : trades.guardTimeline([...positionEvents(facts), plan.event], facts.asset).map(() => plan);

export const plan = (facts: OpeningFacts): Result<OpeningPlan, InvestmentError> => {
  const violated = R.find(RULES, ([isViolated]) => isViolated(facts));
  return violated
    ? err(violated[1](facts))
    : resolveUnitCost(facts)
        .map((resolution) => buildOpeningPlan(facts, resolution))
        .andThen((planned) => guardPosition(facts, planned));
};

export const result = (
  plan: OpeningPlan,
  account: Pick<Account, 'name'>,
  asset: Asset,
  decimals: number,
): OpenPositionResult => {
  const effective = plan.recordedBefore ?? plan.event;
  return {
    ...investmentEvents.view(effective, account, asset),
    costBasis: roundToDecimals(effective.quantity * effective.unitCost, decimals),
    warnings: plan.warnings,
    created: plan.recordedBefore === null,
    existingActivity: plan.existingActivity,
  };
};

export const resolveResponse = (planned: OpenPositionResult, outcome: PersistOutcome): OpenPositionResult => ({
  ...planned,
  ...investmentEvents.persisted(outcome),
});
