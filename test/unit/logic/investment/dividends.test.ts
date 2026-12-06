import { describe, expect, it } from 'vitest';
import * as dividends from '../../../../src/logic/investment/dividends.js';
import { investmentAccount, kncrAsset, nuAsset } from '../../fixtures/investment.js';

describe('dividends', () => {
  it('describes a dividend by its asset label unless the caller words it', () => {
    expect(dividends.description(kncrAsset())).toBe('Dividend B3:KNCR11');
    const input = { cashAccount: 'Cash', asset: 'NU', amount: 5, date: '2026-05-01' };
    expect(dividends.movement(input, investmentAccount({ name: 'Cash' }), nuAsset())).toEqual({
      account: 'Cash',
      amount: 5,
      date: '2026-05-01',
      description: 'Dividend NYSE:NU',
      category: 'Investments',
      discriminator: undefined,
    });
    expect(
      dividends.movement({ ...input, description: 'Special', discriminator: 'q2' }, investmentAccount(), nuAsset()),
    ).toMatchObject({
      description: 'Special',
      discriminator: 'q2',
    });
  });

  it('refuses a cash account in another currency than the asset', () => {
    expect(dividends.guardCurrency(investmentAccount(), nuAsset()).isOk()).toBe(true);
    expect(
      dividends.guardCurrency(investmentAccount({ name: 'Reais', currency: 'BRL' }), nuAsset())._unsafeUnwrapErr(),
    ).toEqual({
      code: 'validation',
      issues: ['cash account "Reais" is in BRL but NYSE:NU is quoted in USD — cash and asset must share a currency'],
    });
  });
});
