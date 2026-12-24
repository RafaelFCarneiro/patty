import { describe, expect, it } from 'vitest';
import {
  BRAND_KEYS,
  BUILT_IN_KEYS,
  DEFAULT_MERCHANT_RULES,
} from '../../../../../src/diplomat/db/seed/merchant-rules.js';
import { normalizeMerchant } from '../../../../../src/logic/merchant.js';

describe('built-in merchant rules', () => {
  it('authors every key normalized, as matching and the brand list compare them', () => {
    const keys = DEFAULT_MERCHANT_RULES.map(({ key }) => key);

    expect(keys.map(normalizeMerchant)).toEqual(keys);
    expect([...BRAND_KEYS].filter((key) => !keys.includes(key))).toEqual([]);
    expect([...BUILT_IN_KEYS]).toEqual([...new Set(keys)]);
  });
});
