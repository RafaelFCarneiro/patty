import { ok, okAsync, ResultAsync, safeTry } from 'neverthrow';
import * as R from 'remeda';
import type { FlowOutcome, Persistable, PersistOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { guard, okOr } from '../../common/result.js';
import * as persistence from '../../logic/persistence.js';
import { toIsoDate } from '../../logic/period.js';
import type { Account, AccountEntity } from '../../models/account.js';
import type { Asset } from '../../models/investment/asset.js';
import { notFound } from '../../models/error.js';
import {
  INVESTMENT_EVENT_ENTITY_TAG,
  investmentErrors,
  type DeleteInvestmentEventInput,
  type DeleteInvestmentEventResult,
  type EditFacts,
  type InvestmentEvent,
  type InvestmentEventEntity,
  type InvestmentEventView,
  type ListInvestmentEventsInput,
  type OpenPositionInput,
  type OpenPositionResult,
  type OpeningPlan,
  type UpdateInvestmentEventInput,
} from '../../models/investment/core.js';
import type { Deps } from '../deps.js';
import { resolveAccountRef, resolveAssetRef, resolveDecimals } from '../resolve.js';
import * as assetRules from '../../logic/investment/asset.js';
import * as investmentEvents from '../../logic/investment/events.js';
import * as conversion from '../../logic/investment/conversion.js';
import * as opening from '../../logic/investment/opening.js';
import * as trades from '../../logic/investment/trades.js';
import { movementsOf } from './legs.js';
import { readCashSnapshot, touchAccount, touchAccounts, viewsOf } from './shared.js';

const gatherOpening = async (deps: Deps, input: OpenPositionInput, account: AccountEntity, asset: Asset) => {
  const today = toIsoDate(deps.clock());
  const [existing, prices, decimals, accountDecimals, movements, transactions] = await Promise.all([
    deps.investments.list({ accountId: account.id, assetId: asset.id }),
    deps.assetPrices.latest(),
    resolveDecimals(deps, asset.currency),
    resolveDecimals(deps, account.currency),
    movementsOf(deps, account.id, today),
    deps.accounts.countEffectiveTransactions(account.id),
  ]);
  return {
    id: deps.newId(),
    today,
    input,
    account,
    asset,
    price: assetRules.latestPrice(prices, asset.id),
    existingOpening: R.find(existing, investmentEvents.isOpening),
    decimals,
    accountDecimals,
    activity: { transactions, movements },
  };
};

const holdingsWrite = (snapshot: AccountEntity, plan: OpeningPlan): Persistable =>
  touchAccount({ ...snapshot, initialBalance: plan.initialBalance, cashBeforeHoldings: plan.cashBeforeHoldings });

export const openPosition = (
  deps: Deps,
  input: OpenPositionInput,
): ResultAsync<FlowOutcome<OpenPositionResult>, AppError> =>
  safeTry(async function* () {
    const resolved = yield* resolveAccountRef(deps, input.account);
    const asset = yield* resolveAssetRef(deps, input.asset);
    const snapshot = yield* okOr(await deps.accounts.findRawById(resolved.id), notFound('account', resolved.id, []));
    const facts = await gatherOpening(deps, input, snapshot, asset);
    const plan = yield* opening.plan(facts);
    const event = persistence.insert({
      entity: INVESTMENT_EVENT_ENTITY_TAG,
      model: plan.event,
      idempotencyKey: plan.idempotencyKey,
    });
    const planned = opening.result(plan, snapshot, asset, facts.decimals);
    return ok(
      plan.recordedBefore
        ? { persist: [], response: planned }
        : {
            persist: [holdingsWrite(snapshot, plan), event],
            response: (outcomes: PersistOutcome[]) =>
              opening.resolveResponse(planned, persistence.outcomeFor(INVESTMENT_EVENT_ENTITY_TAG, outcomes)),
          },
    );
  });

export const listInvestmentEvents = (
  deps: Deps,
  input: ListInvestmentEventsInput,
): ResultAsync<InvestmentEventView[], AppError> =>
  safeTry(async function* () {
    const account = input.account ? yield* resolveAccountRef(deps, input.account) : undefined;
    const asset = input.asset ? yield* resolveAssetRef(deps, input.asset) : undefined;
    const events = await deps.investments.list({ accountId: account?.id, assetId: asset?.id });
    return ok(await viewsOf(deps, events));
  });

const holdingAsset = (deps: Deps, assetId: string): ResultAsync<Asset, AppError> =>
  ResultAsync.fromSafePromise(deps.assets.list()).andThen((assets) =>
    okOr(
      R.find(assets, (asset) => asset.id === assetId),
      notFound('asset', assetId, []),
    ),
  );

const withEvent = (events: readonly InvestmentEvent[], event: InvestmentEvent): InvestmentEvent[] =>
  R.map(events, (stored) => (stored.id === event.id ? event : stored));

const cashOf = (
  deps: Deps,
  patch: UpdateInvestmentEventInput,
  event: InvestmentEvent,
): ResultAsync<Account | undefined, AppError> =>
  patch.cashAccount
    ? resolveAccountRef(deps, patch.cashAccount)
    : ResultAsync.fromSafePromise(
        event.cashAccountId ? deps.accounts.findById(event.cashAccountId) : Promise.resolve(null),
      ).map((account) => account ?? undefined);

const viewOf = (deps: Deps, event: InvestmentEvent): ResultAsync<InvestmentEventView, AppError> =>
  ResultAsync.fromSafePromise(viewsOf(deps, [event])).andThen(([view]) =>
    okOr(view, investmentErrors.unknownEvent(event.id)),
  );

const cashSnapshotsOf = (
  deps: Deps,
  accountId: string,
  cashAccountIds: ReadonlyArray<string | null>,
): ResultAsync<AccountEntity[], AppError> =>
  ResultAsync.combine(R.map(R.unique(cashAccountIds), (id) => readCashSnapshot(deps, accountId, id))).map(
    R.filter(R.isNonNullish),
  );

const gatherEdit = (
  deps: Deps,
  existing: InvestmentEventEntity,
  input: UpdateInvestmentEventInput,
): ResultAsync<EditFacts, AppError> =>
  safeTry(async function* () {
    const cash = yield* cashOf(deps, input, existing);
    const entity = investmentEvents.mergePatch(existing, input, input.cashAccount ? cash : undefined);
    const snapshot = yield* okOr(
      await deps.accounts.findRawById(entity.accountId),
      notFound('account', entity.accountId, []),
    );
    const cashSnapshots = yield* cashSnapshotsOf(deps, entity.accountId, [
      existing.cashAccountId,
      entity.cashAccountId,
    ]);
    const asset = yield* holdingAsset(deps, entity.assetId);
    const events = await deps.investments.list({ accountId: entity.accountId, assetId: entity.assetId });
    return ok({ entity, snapshot, asset, events, cash, cashSnapshots });
  });

const guardEdit = (deps: Deps, facts: EditFacts, key: string | undefined): ResultAsync<void, AppError> =>
  safeTry(async function* () {
    const { entity, snapshot, asset, events, cash } = facts;
    yield* trades.check({ candidate: entity, account: snapshot, asset, cash });
    yield* trades.guardTimeline(withEvent(events, entity), asset);
    const clash = key === undefined ? null : await deps.investments.findByIdempotencyKey(key);
    yield* guard(
      clash === null || clash.id === entity.id,
      investmentErrors.duplicateEvent(entity.type, assetRules.label(asset), entity.date),
    );
    return ok(undefined);
  });

export const updateInvestmentEvent = (
  deps: Deps,
  input: UpdateInvestmentEventInput,
): ResultAsync<FlowOutcome<InvestmentEventView>, AppError> =>
  safeTry(async function* () {
    const existing = yield* okOr(await deps.investments.findById(input.id), investmentErrors.unknownEvent(input.id));
    const unstored = investmentEvents.unstoredFields(existing.type, input);
    yield* guard(unstored.length === 0, investmentErrors.fieldNotStored(existing.type, unstored));
    const facts = yield* gatherEdit(deps, existing, input);
    const { entity, snapshot, cashSnapshots } = facts;
    if (R.isDeepEqual(entity, existing)) return ok({ persist: [], response: yield* viewOf(deps, entity) });

    const key = trades.editedKey(entity);
    yield* guardEdit(deps, facts, key);
    const update = persistence.update({
      entity: INVESTMENT_EVENT_ENTITY_TAG,
      model: { ...entity, ...(key === undefined ? {} : { idempotencyKey: key }) },
    });
    return ok({
      persist: [...touchAccounts([snapshot, ...cashSnapshots]), update],
      response: yield* viewOf(deps, entity),
    });
  });

const deletionOf = (event: InvestmentEventEntity): Persistable =>
  persistence.remove({ entity: INVESTMENT_EVENT_ENTITY_TAG, id: event.id, version: event.version });

const removeEvent = (
  deps: Deps,
  event: InvestmentEventEntity,
): ResultAsync<FlowOutcome<DeleteInvestmentEventResult>, AppError> =>
  safeTry(async function* () {
    const account = yield* okOr(
      await deps.accounts.findRawById(event.accountId),
      notFound('account', event.accountId, []),
    );
    const cashSnapshots = yield* cashSnapshotsOf(deps, event.accountId, [event.cashAccountId]);
    const asset = yield* holdingAsset(deps, event.assetId);
    const onAccount = await deps.investments.list({ accountId: event.accountId });
    yield* trades.guardTimeline(
      R.filter(onAccount, (stored) => stored.assetId === event.assetId && stored.id !== event.id),
      asset,
    );
    const after = conversion.afterDeletion(account, conversion.isLastEvent(onAccount, event.id));
    const update = touchAccount({
      ...account,
      initialBalance: after.initialBalance,
      cashBeforeHoldings: after.cashBeforeHoldings,
    });
    const restoredCash = after.restored ? { account: account.name, initialBalance: after.initialBalance } : undefined;
    return ok({
      persist: [update, ...touchAccounts(cashSnapshots), deletionOf(event)],
      response: { deleted: true, restoredCash },
    });
  });

export const deleteInvestmentEvent = (
  deps: Deps,
  input: DeleteInvestmentEventInput,
): ResultAsync<FlowOutcome<DeleteInvestmentEventResult>, AppError> =>
  ResultAsync.fromSafePromise(deps.investments.findById(input.id)).andThen((existing) =>
    existing === null ? okAsync({ persist: [], response: { deleted: false } }) : removeEvent(deps, existing),
  );
