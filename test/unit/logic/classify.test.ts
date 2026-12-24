import { describe, expect, it } from 'vitest';
import { pickClassification, weightToConfidence } from '../../../src/logic/classify.js';
import { ClassificationMethod, type MerchantMatch } from '../../../src/models/transaction.js';

describe('weightToConfidence', () => {
  it('is monotonic and saturating', () => {
    expect(weightToConfidence(1)).toBeCloseTo(0.6);
    expect(weightToConfidence(3)).toBeCloseTo(0.8);
    expect(weightToConfidence(100)).toBe(0.95);
    expect(weightToConfidence(0)).toBeCloseTo(0.5);
  });
});

const edge = (merchantKey: string, overrides: Partial<MerchantMatch> = {}): MerchantMatch => ({
  merchantKey,
  categoryId: `cat-${merchantKey}`,
  categoryName: merchantKey,
  weight: 1,
  origin: ClassificationMethod.enum.rule,
  isBrand: false,
  ...overrides,
});
const learned = (merchantKey: string, overrides: Partial<MerchantMatch> = {}): MerchantMatch =>
  edge(merchantKey, { categoryId: 'cat-learned', origin: ClassificationMethod.enum.history, ...overrides });

describe('pickClassification', () => {
  it('returns none with zero confidence when no match', () => {
    expect(pickClassification('anything', [])).toEqual({ method: 'none', confidence: 0 });
  });

  it('picks the longest key over a heavier or learned shorter one, and reports the given merchant', () => {
    const out = pickClassification('uber', [
      edge('uber eats', { weight: 1 }),
      edge('uber', { weight: 9 }),
      learned('uber', { weight: 9 }),
    ]);

    expect(out).toMatchObject({ categoryId: 'cat-uber eats', method: 'rule', merchantKey: 'uber' });
  });

  it('puts a learned edge over a heavier built-in one for the same key', () => {
    const out = pickClassification('uber', [edge('uber', { weight: 3 }), learned('uber')]);

    expect(out).toMatchObject({ categoryId: 'cat-learned', method: 'history' });
    expect(out.confidence).toBeCloseTo(0.6);
  });

  it('breaks a tie between learned edges by weight', () => {
    const out = pickClassification('uber', [learned('uber'), learned('uber', { categoryId: 'cat-more', weight: 2 })]);

    expect(out.categoryId).toBe('cat-more');
  });

  it('ignores a learned one-word key that is not this merchant', () => {
    expect(pickClassification('loja de moveis', [learned('loja')])).toEqual({ method: 'none', confidence: 0 });
    expect(pickClassification('loja', [learned('loja')]).categoryId).toBe('cat-learned');
  });

  it('applies a learned key of several words to a longer name', () => {
    const out = pickClassification('padaria sol sp', [edge('padaria', { weight: 3 }), learned('padaria sol')]);

    expect(out.categoryId).toBe('cat-learned');
  });
});
