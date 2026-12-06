import { ok, okAsync, safeTry, type ResultAsync } from 'neverthrow';
import type { FlowOutcome, PersistOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { okOr } from '../../common/result.js';
import * as persistence from '../../logic/persistence.js';
import * as trades from '../../logic/investment/trades.js';
import type { Account, AccountEntity } from '../../models/account.js';
import { notFound } from '../../models/error.js';
import type { Asset } from '../../models/investment/asset.js';
import {
  INVESTMENT_EVENT_ENTITY_TAG,
  InvestmentEventType,
  type EventPlan,
  type InvestmentEvent,
  type RecordSplitInput,
  type SellResult,
  type TradeInput,
  type TradeResult,
  type TradeType,
} from '../../models/investment/core.js';
import { Id } from '../../models/id.js';
import type { Deps } from '../deps.js';
import { resolveAccountRef, resolveAssetRef, resolveDecimals } from '../resolve.js';
import { touchAccount } from './shared.js';

type Settlement = { account: Account; asset: Asset; cash: Account | undefined; snapshot: AccountEntity };

const resolveSettlement = (
  deps: Deps,
  input: { account: string; asset: string },
  cashRef: ((account: Account) => ResultAsync<Account, AppError>) | undefined,
): ResultAsync<Settlement, AppError> =>
  safeTry(async function* () {
    const account = yield* resolveAccountRef(deps, input.account);
    const asset = yield* resolveAssetRef(deps, input.asset);
    const cash = cashRef ? yield* cashRef(account) : undefined;
    const snapshot = yield* okOr(await deps.accounts.findRawById(account.id), notFound('account', account.id, []));
    return ok({ account, asset, cash, snapshot });
  });

const cashAccountOf =
  (deps: Deps, ref: string | undefined) =>
  (account: Account): ResultAsync<Account, AppError> =>
    ref ? resolveAccountRef(deps, ref) : okAsync(account);

type Decision = { plan: EventPlan; settlement: Settlement; decimals: number };

const decide = (
  deps: Deps,
  settlement: Settlement,
  candidate: InvestmentEvent,
  discriminator: string | undefined,
): ResultAsync<Decision, AppError> =>
  safeTry(async function* () {
    const { account, asset, cash } = settlement;
    const idempotencyKey = trades.keyOf(candidate, discriminator);
    const [events, recorded, decimals] = await Promise.all([
      deps.investments.list({ accountId: account.id, assetId: asset.id }),
      deps.investments.findByIdempotencyKey(idempotencyKey),
      resolveDecimals(deps, asset.currency),
    ]);
    const plan = yield* trades.plan({
      candidate,
      idempotencyKey,
      recorded: recorded ?? undefined,
      events,
      account,
      asset,
      cash,
    });
    return ok({ plan, settlement, decimals });
  });

const settled = (outcome: PersistOutcome) => ({ id: Id.parse(outcome.read), created: outcome.applied });

const withOutcome = <T extends TradeResult>(planned: T, outcomes: PersistOutcome[]): T => {
  const { id, created } = settled(persistence.outcomeFor(INVESTMENT_EVENT_ENTITY_TAG, outcomes));
  return { ...planned, event: { ...planned.event, id }, created };
};

const outcomeOf = <T extends TradeResult>({ plan, settlement }: Decision, planned: T): FlowOutcome<T> =>
  plan.created
    ? {
        persist: [
          touchAccount(settlement.snapshot),
          persistence.insert({
            entity: INVESTMENT_EVENT_ENTITY_TAG,
            model: plan.event,
            idempotencyKey: plan.idempotencyKey,
          }),
        ],
        response: (outcomes: PersistOutcome[]) => withOutcome(planned, outcomes),
      }
    : { persist: [], response: planned };

const trade = (deps: Deps, type: TradeType, input: TradeInput): ResultAsync<Decision, AppError> =>
  safeTry(async function* () {
    const settlement = yield* resolveSettlement(deps, input, cashAccountOf(deps, input.cashAccount));
    const { account, asset } = settlement;
    const cash = settlement.cash ?? account;
    const candidate = trades.tradeEvent(type, { id: deps.newId(), account, asset, cash }, input);
    return ok(yield* decide(deps, settlement, candidate, input.discriminator));
  });

const resultParts = (decision: Decision) => ({
  plan: decision.plan,
  account: decision.settlement.account,
  asset: decision.settlement.asset,
  cash: decision.settlement.cash,
  decimals: decision.decimals,
});

export const buyAsset = (deps: Deps, input: TradeInput): ResultAsync<FlowOutcome<TradeResult>, AppError> =>
  trade(deps, InvestmentEventType.enum.buy, input).map((decision) =>
    outcomeOf(decision, trades.tradeResult(resultParts(decision))),
  );

export const sellAsset = (deps: Deps, input: TradeInput): ResultAsync<FlowOutcome<SellResult>, AppError> =>
  trade(deps, InvestmentEventType.enum.sell, input).map((decision) =>
    outcomeOf(decision, trades.sellResult(resultParts(decision))),
  );

export const recordSplit = (deps: Deps, input: RecordSplitInput): ResultAsync<FlowOutcome<TradeResult>, AppError> =>
  safeTry(async function* () {
    const settlement = yield* resolveSettlement(deps, input, undefined);
    const { account, asset } = settlement;
    const candidate = trades.splitEvent({ id: deps.newId(), account, asset }, input);
    const decision = yield* decide(deps, settlement, candidate, undefined);
    return ok(outcomeOf(decision, trades.tradeResult(resultParts(decision))));
  });
