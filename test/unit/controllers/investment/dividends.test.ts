import { describe, expect, it } from 'vitest';
import { recordDividend } from '../../../../src/controllers/investment/dividends.js';
import { AccountType } from '../../../../src/models/account.js';
import { TransactionSource } from '../../../../src/models/transaction.js';
import { investmentDeps } from '../../fixtures/investment-deps.js';
import { investmentAccount, kncrAsset, nuAsset } from '../../fixtures/investment.js';

const cash = (overrides = {}) => ({
  ...investmentAccount({ id: 'acc-cash', name: 'Checking USD', type: AccountType.enum.checking }),
  version: 1,
  ...overrides,
});

const deps = () => ({
  ...investmentDeps({
    accounts: [cash(), cash({ id: 'acc-brl', name: 'Reais', currency: 'BRL' })],
    assets: [
      { ...nuAsset(), version: 0 },
      { ...kncrAsset(), version: 0 },
    ],
  }),
});

const INPUT = { cashAccount: 'Checking USD', asset: 'NU', amount: 5, date: '2026-05-01' };

describe('recordDividend', () => {
  it('refuses a cash account in another currency than the asset', async () => {
    const result = await recordDividend(deps(), { ...INPUT, cashAccount: 'Reais' }, TransactionSource.enum.mcp);
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['cash account "Reais" is in BRL but NYSE:NU is quoted in USD — cash and asset must share a currency'],
    });
  });

  it('refuses an unknown asset and an unknown cash account', async () => {
    expect(
      (await recordDividend(deps(), { ...INPUT, asset: 'ZZZ' }, TransactionSource.enum.mcp))._unsafeUnwrapErr(),
    ).toMatchObject({
      code: 'unknown_asset',
    });
    expect(
      (await recordDividend(deps(), { ...INPUT, cashAccount: 'Nope' }, TransactionSource.enum.mcp))._unsafeUnwrapErr(),
    ).toMatchObject({ code: 'unknown_account' });
  });
});
