import * as legs from '../../logic/investment/legs.js';
import { latestDate } from '../../logic/period.js';
import type { MovementParts } from '../../models/account.js';
import type { Deps } from '../deps.js';

/** What moved an account's cash through `today` (its transactions and the legs of the trades that settle on it),
 *  and the net the legs dated after `today` and through `until` will still move. */
export const movementsOf = async (
  deps: Deps,
  accountId: string,
  today: string,
  until: string = today,
): Promise<{ movements: MovementParts; legsAhead: number }> => {
  const horizon = latestDate(today, until);
  const [parts, trades] = await Promise.all([
    deps.accounts.balanceParts(accountId),
    deps.investments.tradesSettlingOn(accountId, horizon),
  ]);
  return { movements: { ...parts, ...legs.through(trades, today) }, legsAhead: legs.ahead(trades, today, horizon) };
};
