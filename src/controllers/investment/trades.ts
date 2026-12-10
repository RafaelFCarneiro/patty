import { ok, safeTry, type ResultAsync } from 'neverthrow';
import { okOr } from '../../common/result.js';
import { notFound } from '../../models/error.js';
import type { FlowOutcome, PersistOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import * as persistence from '../../logic/persistence.js';
import * as investmentEvents from '../../logic/investment/events.js';
import * as legs from '../../logic/investment/legs.js';
import * as trades from '../../logic/investment/trades.js';
import {
  INVESTMENT_EVENT_ENTITY_TAG,
  InvestmentEventType,
  type DecidedSettlement,
  type Decision,
  type PositionRef,
  type InvestmentEvent,
  type RecordSplitInput,
  type SellResult,
  type TradeInput,
  type TradeResult,
  type TradeSettlement,
  type Settlement,
  type TradeType,
} from '../../models/investment/core.js';
import type { Deps } from '../deps.js';
import { resolveAccountRef, resolveAssetRef, resolveDecimals } from '../resolve.js';

const resolveSettlement = (deps: Deps, input: PositionRef): ResultAsync<Settlement, AppError> =>
  safeTry(async function* () {
    const ref = yield* resolveAccountRef(deps, input.account);
    const asset = yield* resolveAssetRef(deps, input.asset);
    const account = yield* okOr(await deps.accounts.findRawById(ref.id), notFound('account', ref.id, []));
    return ok({ account, asset });
  });

const resolveTradeSettlement = (deps: Deps, input: TradeInput): ResultAsync<TradeSettlement, AppError> =>
  safeTry(async function* () {
    const { account, asset } = yield* resolveSettlement(deps, input);
    const cashRef = input.cashAccount ? yield* resolveAccountRef(deps, input.cashAccount) : undefined;
    const [cashId] = legs.cashAccountIds(account.id, [cashRef?.id]);
    const cash = cashId
      ? yield* okOr(await deps.accounts.findRawById(cashId), notFound('account', cashId, []))
      : account;
    return ok({ account, asset, cash });
  });

/** A replay shows the settlement the stored event has, which the request may not have named. */
const settledAs = (
  deps: Deps,
  settlement: DecidedSettlement,
  event: InvestmentEvent,
): ResultAsync<DecidedSettlement, AppError> =>
  safeTry(async function* () {
    if (event.cashAccountId === (settlement.cash?.id ?? null)) return ok(settlement);
    if (event.cashAccountId === null) return ok({ ...settlement, cash: undefined });
    const cash = yield* okOr(
      await deps.accounts.findRawById(event.cashAccountId),
      notFound('account', event.cashAccountId, []),
    );
    return ok({ ...settlement, cash });
  });

const gatherAndDecide = (
  deps: Deps,
  settlement: DecidedSettlement,
  candidate: InvestmentEvent,
  discriminator: string | undefined,
): ResultAsync<Decision, AppError> =>
  safeTry(async function* () {
    const { account, asset, cash } = settlement;
    const idempotencyKey = trades.buildKey(candidate, discriminator);
    const [events, recorded, decimals] = await Promise.all([
      deps.investments.list({ accountId: account.id, assetId: asset.id }),
      deps.investments.findByIdempotencyKey(idempotencyKey),
      resolveDecimals(deps, asset.currency),
    ]);
    const plan = yield* trades.decide({
      candidate,
      idempotencyKey,
      recorded: recorded ?? undefined,
      events,
      account,
      asset,
      cash,
    });
    return ok({ plan, decimals, settlement: yield* settledAs(deps, settlement, plan.event) });
  });

const outcomeOf = <T extends TradeResult>({ plan, settlement }: Decision, planned: T): FlowOutcome<T> =>
  plan.created
    ? {
        persist: [
          ...investmentEvents.accountWrites([settlement.account, settlement.cash]),
          persistence.insert({
            entity: INVESTMENT_EVENT_ENTITY_TAG,
            model: plan.event,
            idempotencyKey: plan.idempotencyKey,
          }),
        ],
        response: (outcomes: PersistOutcome[]) =>
          trades.resolveResponse(planned, persistence.outcomeFor(INVESTMENT_EVENT_ENTITY_TAG, outcomes)),
      }
    : { persist: investmentEvents.replayChecks(settlement.account), response: planned };

const trade = (deps: Deps, type: TradeType, input: TradeInput): ResultAsync<Decision, AppError> =>
  safeTry(async function* () {
    const settlement = yield* resolveTradeSettlement(deps, input);
    const { account, asset, cash } = settlement;
    const candidate = trades.buildTrade(type, { id: deps.newId(), account, asset, cash }, input);
    return ok(yield* gatherAndDecide(deps, settlement, candidate, input.discriminator));
  });

export const buyAsset = (deps: Deps, input: TradeInput): ResultAsync<FlowOutcome<TradeResult>, AppError> =>
  trade(deps, InvestmentEventType.enum.buy, input).map((decision) => outcomeOf(decision, trades.buildResult(decision)));

export const sellAsset = (deps: Deps, input: TradeInput): ResultAsync<FlowOutcome<SellResult>, AppError> =>
  trade(deps, InvestmentEventType.enum.sell, input).map((decision) =>
    outcomeOf(decision, trades.buildSellResult(decision)),
  );

export const recordSplit = (deps: Deps, input: RecordSplitInput): ResultAsync<FlowOutcome<TradeResult>, AppError> =>
  safeTry(async function* () {
    const settlement = yield* resolveSettlement(deps, input);
    const { account, asset } = settlement;
    const candidate = trades.buildSplit({ id: deps.newId(), account, asset }, input);
    const decision = yield* gatherAndDecide(deps, settlement, candidate, undefined);
    return ok(outcomeOf(decision, trades.buildResult(decision)));
  });
