import * as R from 'remeda';
import { okAsync, ResultAsync } from 'neverthrow';
import type { Persistable } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { okOr } from '../../common/result.js';
import * as persistence from '../../logic/persistence.js';
import * as investmentEvents from '../../logic/investment/events.js';
import { ACCOUNT_ENTITY_TAG, type Account, type AccountEntity } from '../../models/account.js';
import { notFound } from '../../models/error.js';
import type { Asset } from '../../models/investment/asset.js';
import type { CashAccountFacts, EventRow, InvestmentEvent, InvestmentEventView } from '../../models/investment/core.js';
import * as trades from '../../logic/investment/trades.js';
import type { Deps } from '../deps.js';

/** Every investment event write also writes its account: two writes on one account conflict and the later retries. */
export const touchAccount = (snapshot: AccountEntity): Persistable =>
  persistence.update({ entity: ACCOUNT_ENTITY_TAG, model: snapshot });

const isDisplayable = (row: EventRow): row is { event: InvestmentEvent; account: Account; asset: Asset } =>
  row.account !== undefined && row.asset !== undefined;

export const viewsOf = async (deps: Deps, events: readonly InvestmentEvent[]): Promise<InvestmentEventView[]> => {
  const [accounts, assets] = await Promise.all([deps.accounts.list(), deps.assets.list()]);
  const accountById = R.indexBy(accounts, (account) => account.id);
  const assetById = R.indexBy(assets, (asset) => asset.id);
  return R.pipe(
    events,
    R.map((event) => ({ event, account: accountById[event.accountId], asset: assetById[event.assetId] })),
    R.filter(isDisplayable),
    R.map((row) =>
      investmentEvents.view(
        row.event,
        row.account,
        row.asset,
        row.event.cashAccountId === null ? undefined : accountById[row.event.cashAccountId],
      ),
    ),
  );
};

export const loadAccountSnapshot = (deps: Deps, accountId: string): ResultAsync<AccountEntity, AppError> =>
  ResultAsync.fromSafePromise(deps.accounts.findRawById(accountId)).andThen((snapshot) =>
    okOr(snapshot, notFound('account', accountId, [])),
  );

/** The stored snapshot of a cash account other than the investment account, read for the version the write guards. */
export const readCashSnapshot = (
  deps: Deps,
  investmentAccountId: string,
  cashAccountId: string | null | undefined,
): ResultAsync<AccountEntity | undefined, AppError> =>
  cashAccountId === null || cashAccountId === undefined || cashAccountId === investmentAccountId
    ? okAsync(undefined)
    : loadAccountSnapshot(deps, cashAccountId);

/** The accounts a trade's cash legs settle on change balance with it, so each is written. */
export const touchAccounts = (snapshots: ReadonlyArray<AccountEntity | undefined>): Persistable[] =>
  R.pipe(
    snapshots,
    R.filter(R.isNonNullish),
    R.uniqueBy((snapshot) => snapshot.id),
    R.map(touchAccount),
  );

export const guardDividendCash = (deps: Deps, cash: CashAccountFacts, assetId: string): ResultAsync<void, AppError> =>
  ResultAsync.fromSafePromise(deps.assets.findById(assetId))
    .andThen((asset) => okOr(asset, notFound('asset', assetId, [])))
    .andThen((asset) => trades.guardCash(cash, asset));
