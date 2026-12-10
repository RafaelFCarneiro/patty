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

  describe('isMovedDividend', () => {
    const dividend = { assetId: 'asset-nu', accountId: 'acc-1' };

    it('is false for a transaction without an asset', () => {
      expect(dividends.isMovedDividend({ accountId: 'acc-1' }, { id: 'acc-2' })).toBe(false);
    });

    it('is false when the dividend stays on its account', () => {
      expect(dividends.isMovedDividend(dividend, { id: 'acc-1' })).toBe(false);
    });

    it('is true when a dividend goes to another account', () => {
      expect(dividends.isMovedDividend(dividend, { id: 'acc-2' })).toBe(true);
    });
  });
});
