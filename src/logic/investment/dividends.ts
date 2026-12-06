import { err, ok, type Result } from 'neverthrow';
import type { Account, AddAccountMovement } from '../../models/account.js';
import type { Asset } from '../../models/investment/asset.js';
import {
  DIVIDEND_CATEGORY,
  investmentErrors,
  type InvestmentError,
  type RecordDividendInput,
} from '../../models/investment/core.js';
import * as assetRules from './asset.js';

export const description = (asset: Pick<Asset, 'symbol' | 'exchange'>): string => `Dividend ${assetRules.label(asset)}`;

/** A dividend lands in the asset's own currency: the cash account must share it. */
export const guardCurrency = (
  cash: Pick<Account, 'name' | 'currency'>,
  asset: Pick<Asset, 'symbol' | 'exchange' | 'currency'>,
): Result<void, InvestmentError> =>
  cash.currency === asset.currency
    ? ok(undefined)
    : err(
        investmentErrors.cashCurrencyMismatch(
          { name: cash.name, currency: cash.currency },
          { label: assetRules.label(asset), currency: asset.currency },
        ),
      );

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
