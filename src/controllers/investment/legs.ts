import * as legs from '../../logic/investment/legs.js';
import type { MovementParts } from '../../models/account.js';
import type { Deps } from '../deps.js';

/** What moved an account's cash through `today`: its transactions and the legs of the trades that settle on it. */
export const movementsOf = async (deps: Deps, accountId: string, today: string): Promise<MovementParts> => {
  const [parts, trades] = await Promise.all([
    deps.accounts.balanceParts(accountId),
    deps.investments.tradesSettlingOn(accountId, today),
  ]);
  return { ...parts, ...legs.through(trades, today) };
};
