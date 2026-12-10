import type { Account, AddAccountMovement } from '../../models/account.js';
import type { Asset } from '../../models/investment/asset.js';
import {
  DIVIDEND_CATEGORY,
  DIVIDEND_DESCRIPTION_PREFIX,
  type RecordDividendInput,
} from '../../models/investment/core.js';
import * as assetRules from './asset.js';

/** A transaction that carries an asset is a dividend; it is moving when the edit names another account. */
export const movesAccount = <T extends { assetId?: string; accountId?: string }>(
  existing: T,
  target: Pick<Account, 'id'>,
): existing is T & { assetId: string } => existing.assetId !== undefined && target.id !== existing.accountId;

export const description = (asset: Pick<Asset, 'symbol' | 'exchange'>): string =>
  `${DIVIDEND_DESCRIPTION_PREFIX} ${assetRules.label(asset)}`;

export const movement = (
  input: RecordDividendInput,
  cash: Pick<Account, 'name'>,
  asset: Pick<Asset, 'symbol' | 'exchange'>,
): AddAccountMovement => ({
  account: cash.name,
  amount: input.amount,
  date: input.date,
  description: input.description ?? description(asset),
  category: DIVIDEND_CATEGORY,
  discriminator: input.discriminator,
});
