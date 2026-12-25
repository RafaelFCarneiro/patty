import { PersistOp } from '@rfc0/effect-runner';
import { describe, expect, it } from 'vitest';
import { addAccountIncome } from '../../../../src/controllers/account/transaction.js';
import type { Deps } from '../../../../src/controllers/deps.js';
import { recordDividend } from '../../../../src/controllers/investment/dividends.js';
import { ASSET_ENTITY_TAG } from '../../../../src/models/investment/asset.js';
import { DIVIDEND_CATEGORY, investmentErrors } from '../../../../src/models/investment/core.js';
import { TRANSACTION_ENTITY_TAG, TransactionSource } from '../../../../src/models/transaction.js';
import { AccountType } from '../../../../src/models/account.js';
import { investmentDeps } from '../../fixtures/investment-deps.js';
import { investmentAccount, kncrAsset, nuAsset } from '../../fixtures/investment.js';

const cash = (overrides = {}) => ({
  ...investmentAccount({ id: 'acc-cash', name: 'Checking USD', type: AccountType.enum.checking }),
  version: 1,
  ...overrides,
});

const INVESTMENTS_CATEGORY = { id: 'cat-investments', name: DIVIDEND_CATEGORY, kind: 'income', names: null };

const NU_VERSION = 3;

const deps = () => {
  const base = investmentDeps({
    accounts: [cash(), cash({ id: 'acc-brl', name: 'Reais', currency: 'BRL' })],
    assets: [
      { ...nuAsset(), version: NU_VERSION },
      { ...kncrAsset(), version: 0 },
      { ...nuAsset({ id: 'asset-two', symbol: 'TWO' }), version: 0 },
    ],
  });
  return {
    ...base,
    categories: { list: async () => [INVESTMENTS_CATEGORY] } as unknown as Deps['categories'],
    merchants: { matchCandidates: async () => [] } as unknown as Deps['merchants'],
    tags: { list: async () => [] } as unknown as Deps['tags'],
  };
};

const insertedTransaction = async (input: typeof INPUT) => {
  const outcome = (await recordDividend(deps(), input, TransactionSource.enum.mcp))._unsafeUnwrap();
  const inserted = outcome.persist.find((p) => p.entity === TRANSACTION_ENTITY_TAG);
  return inserted as unknown as {
    idempotencyKey: string;
    model: { description: string; type: string; refs: { assetId?: string; accountId?: string; categoryId?: string } };
  };
};

const INPUT = { cashAccount: 'Checking USD', asset: 'NU', amount: 5, date: '2026-05-01' };

describe('recordDividend', () => {
  it('inserts one income on the cash account, linked to its asset, in the Investments category', async () => {
    const inserted = await insertedTransaction(INPUT);
    expect(inserted.model).toMatchObject({
      description: 'Dividend NYSE:NU',
      type: 'income',
      refs: { assetId: nuAsset().id, accountId: 'acc-cash', categoryId: 'cat-investments' },
    });
  });

  it('checks the version of the asset it read before writing anything', async () => {
    const outcome = (await recordDividend(deps(), INPUT, TransactionSource.enum.mcp))._unsafeUnwrap();
    expect(outcome.persist[0]).toEqual({
      op: PersistOp.enum.check,
      entity: ASSET_ENTITY_TAG,
      id: nuAsset().id,
      version: NU_VERSION,
    });
  });

  it('keys two assets paying the same amount the same day apart', async () => {
    const nu = await insertedTransaction(INPUT);
    const other = await insertedTransaction({ ...INPUT, asset: 'TWO' });
    expect(nu.idempotencyKey).not.toBe(other.idempotencyKey);
  });

  it('keeps an income with no asset on the key it always had: the asset only adds to the identity', async () => {
    const income = { description: 'Dividend NYSE:NU', amount: 5, date: '2026-05-01', account: 'Checking USD' };
    const keyOf = async (asset?: { id: string }) => {
      const link = asset && { asset, account: cash() };
      const flow = await addAccountIncome(deps(), income, TransactionSource.enum.mcp, link);
      return (
        flow._unsafeUnwrap().persist.find((p) => p.entity === TRANSACTION_ENTITY_TAG) as unknown as {
          idempotencyKey: string;
        }
      ).idempotencyKey;
    };
    expect(await keyOf()).toBe(await keyOf());
    expect(await keyOf({ id: 'asset-one' })).not.toBe(await keyOf());
    expect(await keyOf({ id: 'asset-one' })).not.toBe(await keyOf({ id: 'asset-two' }));
  });

  it('refuses a cash account in another currency than the asset', async () => {
    const result = await recordDividend(deps(), { ...INPUT, cashAccount: 'Reais' }, TransactionSource.enum.mcp);
    expect(result._unsafeUnwrapErr()).toEqual({
      code: 'validation',
      issues: ['cash account "Reais" is in BRL but NYSE:NU is quoted in USD — cash and asset must share a currency'],
    });
  });

  it('refuses a credit account as the cash account, like a trade does', async () => {
    const card = cash({ id: 'acc-card', name: 'Card: Visa', type: AccountType.enum.credit });
    const base = deps();
    const withCard = { ...base, accounts: investmentDeps({ accounts: [cash(), card] }).accounts };
    const result = await recordDividend(withCard, { ...INPUT, cashAccount: 'Card: Visa' }, TransactionSource.enum.mcp);
    expect(result._unsafeUnwrapErr()).toEqual(
      investmentErrors.cashAccountNotOwned('Card: Visa', AccountType.enum.credit),
    );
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

  it('funds the cash account it validated, even if the name is reassigned between reads', async () => {
    let lists = 0;
    const base = deps();
    const renamed = {
      ...base,
      accounts: {
        ...base.accounts,
        list: async () => {
          lists += 1;
          return [lists === 1 ? cash({ name: 'Cash' }) : cash({ id: 'acc-brl', name: 'Cash', currency: 'BRL' })];
        },
      } as Deps['accounts'],
    };

    const outcome = (
      await recordDividend(renamed, { ...INPUT, cashAccount: 'Cash' }, TransactionSource.enum.mcp)
    )._unsafeUnwrap();

    const inserted = outcome.persist.find((p) => p.entity === TRANSACTION_ENTITY_TAG) as unknown as {
      model: { refs: { accountId: string }; currency: string };
    };
    expect(inserted.model.refs.accountId).toBe('acc-cash');
    expect(inserted.model.currency).toBe('USD');
    expect(lists).toBe(1);
  });
});
