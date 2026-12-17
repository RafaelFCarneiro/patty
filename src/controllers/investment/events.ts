import { ok, okAsync, Result, ResultAsync, safeTry } from 'neverthrow';
import * as R from 'remeda';
import type { FlowOutcome, Persistable, PersistOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { guard, okOr } from '../../common/result.js';
import * as persistence from '../../logic/persistence.js';
import { toIsoDate } from '../../logic/period.js';
import type { Account, AccountEntity } from '../../models/account.js';
import { notFound } from '../../models/error.js';
import type { Asset } from '../../models/investment/asset.js';
import {
  INVESTMENT_EVENT_ENTITY_TAG,
  investmentErrors,
  type DeleteInvestmentEventInput,
  type DeleteInvestmentEventResult,
  type EditGather,
  type InvestmentEventDeletionPreview,
  type InvestmentEventEntity,
  type InvestmentEventView,
  type ListInvestmentEventsInput,
  type OpenPositionInput,
  type OpenPositionResult,
  type OpeningPlan,
  type UpdateInvestmentEventInput,
} from '../../models/investment/core.js';
import { DeleteTarget } from '../../models/deletion.js';
import { previewOrDelete, removalOf, type Deletion } from '../deletion.js';
import type { Deps } from '../deps.js';
import { resolveAccountRef, resolveAssetRef, resolveDecimals } from '../resolve.js';
import * as assetRules from '../../logic/investment/asset.js';
import * as investmentEvents from '../../logic/investment/events.js';
import * as opening from '../../logic/investment/opening.js';
import * as trades from '../../logic/investment/trades.js';
import * as legs from '../../logic/investment/legs.js';
import { movementsOf } from '../account/account.js';

const gatherOpening = async (deps: Deps, input: OpenPositionInput, account: AccountEntity, asset: Asset) => {
  const today = toIsoDate(deps.clock());
  const [assetEvents, prices, decimals, accountDecimals, settlement, transactions] = await Promise.all([
    deps.investments.list({ assetId: asset.id }),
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
    assetEvents,
    decimals,
    accountDecimals,
    activity: { transactions, movements: settlement.movements },
  };
};

const holdingsWrite = (snapshot: AccountEntity, plan: OpeningPlan): Persistable[] =>
  investmentEvents.accountWrites([
    { ...snapshot, initialBalance: plan.initialBalance, cashBeforeHoldings: plan.cashBeforeHoldings },
  ]);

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
        ? { persist: investmentEvents.replayChecks(snapshot), response: planned }
        : {
            persist: [...holdingsWrite(snapshot, plan), event],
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
    const [accounts, assets] = await Promise.all([deps.accounts.list(), deps.assets.list()]);
    return ok(investmentEvents.views(events, accounts, assets));
  });

const patchedCash = (deps: Deps, patch: UpdateInvestmentEventInput): ResultAsync<Account | undefined, AppError> =>
  patch.cashAccount ? resolveAccountRef(deps, patch.cashAccount) : okAsync(undefined);

const cashSnapshotsOf = (
  deps: Deps,
  accountId: string,
  cashAccountIds: ReadonlyArray<string | null>,
): ResultAsync<AccountEntity[], AppError> =>
  safeTry(async function* () {
    const ids = legs.cashAccountIds(accountId, cashAccountIds);
    const lookups = await Promise.all(
      R.map(ids, async (id) => okOr(await deps.accounts.findRawById(id), notFound('account', id, []))),
    );
    return Result.combine(lookups);
  });

const gatherEdit = (
  deps: Deps,
  existing: InvestmentEventEntity,
  input: UpdateInvestmentEventInput,
): ResultAsync<EditGather, AppError> =>
  safeTry(async function* () {
    const entity = investmentEvents.mergePatch(existing, input, yield* patchedCash(deps, input));
    const snapshot = yield* okOr(
      await deps.accounts.findRawById(entity.accountId),
      notFound('account', entity.accountId, []),
    );
    const cashSnapshots = yield* cashSnapshotsOf(deps, entity.accountId, [
      existing.cashAccountId,
      entity.cashAccountId,
    ]);
    const asset = yield* okOr(await deps.assets.findById(entity.assetId), notFound('asset', entity.assetId, []));
    const events = await deps.investments.list({ accountId: entity.accountId, assetId: entity.assetId });
    const cash = R.find([snapshot, ...cashSnapshots], (account) => account.id === entity.cashAccountId);
    const [accounts, assets] = await Promise.all([deps.accounts.list(), deps.assets.list()]);
    return ok({ facts: { entity, snapshot, asset, events, cash }, cashSnapshots, accounts, assets });
  });

export const updateInvestmentEvent = (
  deps: Deps,
  input: UpdateInvestmentEventInput,
): ResultAsync<FlowOutcome<InvestmentEventView>, AppError> =>
  safeTry(async function* () {
    const existing = yield* okOr(await deps.investments.findById(input.id), investmentErrors.unknownEvent(input.id));
    const unstored = investmentEvents.unstoredFields(existing.type, input);
    yield* guard(unstored.length === 0, investmentErrors.fieldNotStored(existing.type, unstored));
    const { facts, cashSnapshots, accounts, assets } = yield* gatherEdit(deps, existing, input);
    const { entity, snapshot } = facts;
    const response = yield* okOr(
      investmentEvents.views([entity], accounts, assets)[0],
      investmentErrors.unknownEvent(entity.id),
    );
    if (R.isDeepEqual(entity, existing)) return ok({ persist: [], response });

    yield* trades.decideEdit(facts);
    const update = persistence.update({ entity: INVESTMENT_EVENT_ENTITY_TAG, model: entity });
    return ok({ persist: [...investmentEvents.accountWrites([snapshot, ...cashSnapshots]), update], response });
  });

type InvestmentEventDeletion = Deletion<InvestmentEventDeletionPreview, DeleteInvestmentEventResult>;

const deletionOf = (event: InvestmentEventEntity): Persistable =>
  persistence.remove({ entity: INVESTMENT_EVENT_ENTITY_TAG, id: event.id, version: event.version });

const removeExisting = (
  deps: Deps,
  event: InvestmentEventEntity,
  confirmation: string | undefined,
): ResultAsync<FlowOutcome<InvestmentEventDeletion>, AppError> =>
  safeTry(async function* () {
    const account = yield* okOr(
      await deps.accounts.findRawById(event.accountId),
      notFound('account', event.accountId, []),
    );
    const cashSnapshots = yield* cashSnapshotsOf(deps, event.accountId, [event.cashAccountId]);
    const asset = yield* okOr(await deps.assets.findById(event.assetId), notFound('asset', event.assetId, []));
    const onAccount = await deps.investments.list({ accountId: event.accountId });
    const { after } = yield* trades.decideDeletion({ event, account, events: onAccount, asset });
    const update = investmentEvents.accountWrites([
      { ...account, initialBalance: after.initialBalance, cashBeforeHoldings: after.cashBeforeHoldings },
      ...cashSnapshots,
    ]);
    const restoredCash = after.restored ? { account: account.name, initialBalance: after.initialBalance } : undefined;
    const cash = R.find([account, ...cashSnapshots], (candidate) => candidate.id === event.cashAccountId);
    const deletion = yield* previewOrDelete(deps, {
      subject: { target: DeleteTarget.enum.investment_event, id: event.id, version: event.version },
      entity: INVESTMENT_EVENT_ENTITY_TAG,
      confirmation,
      wouldDelete: { event: investmentEvents.view(event, account, asset, cash), restoredCash },
      remove: () => removalOf({ persist: [...update, deletionOf(event)], response: { deleted: true, restoredCash } }),
    });
    return ok(deletion);
  });

export const deleteInvestmentEvent = (
  deps: Deps,
  input: DeleteInvestmentEventInput,
): ResultAsync<FlowOutcome<InvestmentEventDeletion>, AppError> =>
  ResultAsync.fromSafePromise(deps.investments.findById(input.id)).andThen((existing) =>
    existing === null
      ? okAsync({ persist: [], response: { deleted: false } })
      : removeExisting(deps, existing, input.confirmation),
  );
