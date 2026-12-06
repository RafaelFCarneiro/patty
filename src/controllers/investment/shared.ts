import * as R from 'remeda';
import type { Persistable } from '@rfc0/effect-runner';
import * as persistence from '../../logic/persistence.js';
import * as investmentEvents from '../../logic/investment/events.js';
import { ACCOUNT_ENTITY_TAG, type Account, type AccountEntity } from '../../models/account.js';
import type { Asset } from '../../models/investment/asset.js';
import type { EventRow, InvestmentEvent, InvestmentEventView } from '../../models/investment/core.js';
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
