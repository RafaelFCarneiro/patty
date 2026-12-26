import { describe, expect, it } from 'vitest';
import { pickClassification, weightToConfidence } from '../../../src/logic/classify.js';
import { CategoryKind } from '../../../src/models/category.js';
import { ClassificationMethod, MovementType, type MerchantMatch } from '../../../src/models/transaction.js';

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
  categoryKind: CategoryKind.enum.expense,
  weight: 1,
  origin: ClassificationMethod.enum.rule,
  isBrand: false,
  ...overrides,
});
const learned = (merchantKey: string, overrides: Partial<MerchantMatch> = {}): MerchantMatch =>
  edge(merchantKey, { categoryId: 'cat-learned', origin: ClassificationMethod.enum.history, ...overrides });

describe('pickClassification', () => {
  it('returns none with zero confidence when no match', () => {
    expect(pickClassification(MovementType.enum.expense, 'anything', [])).toEqual({ method: 'none', confidence: 0 });
  });

  it('picks the longest key over a heavier or learned shorter one, and reports the given merchant', () => {
    const out = pickClassification(MovementType.enum.expense, 'padaria sol sp', [
      edge('padaria sol', { weight: 1 }),
      edge('padaria', { weight: 9 }),
      learned('sol sp', { weight: 9 }),
    ]);

    expect(out).toMatchObject({ categoryId: 'cat-padaria sol', method: 'rule', merchantKey: 'padaria sol sp' });
  });

  it('puts what was learned for this merchant over a longer learned key', () => {
    const out = pickClassification(MovementType.enum.expense, 'uber', [
      learned('uber trip', { categoryId: 'cat-old', weight: 9 }),
      learned('uber'),
    ]);

    expect(out).toMatchObject({ categoryId: 'cat-learned', method: 'history' });
  });

  it('puts what was learned for this merchant over a longer built-in word', () => {
    const out = pickClassification(MovementType.enum.expense, 'ifood', [edge('restaurante'), learned('ifood')]);

    expect(out).toMatchObject({ categoryId: 'cat-learned', method: 'history' });
  });

  it('gives a built-in key of this merchant no precedence over a longer one', () => {
    expect(
      pickClassification(MovementType.enum.expense, 'ifood', [edge('ifood'), edge('restaurante')]).categoryId,
    ).toBe('cat-restaurante');
  });

  it('breaks a full tie by the key, whatever the order of the matches', () => {
    const matches = [learned('loja sol', { categoryId: 'cat-sol' }), learned('loja mar', { categoryId: 'cat-mar' })];
    const picked = [matches, [...matches].reverse()].map(
      (m) => pickClassification(MovementType.enum.expense, 'loja sol mar', m).categoryId,
    );

    expect(picked).toEqual(['cat-mar', 'cat-mar']);
  });

  it('puts a learned edge over a heavier built-in one for the same key', () => {
    const out = pickClassification(MovementType.enum.expense, 'uber', [edge('uber', { weight: 3 }), learned('uber')]);

    expect(out).toMatchObject({ categoryId: 'cat-learned', method: 'history' });
    expect(out.confidence).toBeCloseTo(0.6);
  });

  it('puts the person’s own edge over a heavier built-in one for a shorter name than the merchant', () => {
    const out = pickClassification(MovementType.enum.expense, 'padaria sol sp', [
      edge('padaria sol', { weight: 3 }),
      learned('padaria sol'),
    ]);

    expect(out.categoryId).toBe('cat-learned');
  });

  it('breaks a tie between learned edges by weight', () => {
    const out = pickClassification(MovementType.enum.expense, 'uber', [
      learned('uber'),
      learned('uber', { categoryId: 'cat-more', weight: 2 }),
    ]);

    expect(out.categoryId).toBe('cat-more');
  });

  it('ignores a learned one-word key that is not this merchant', () => {
    expect(pickClassification(MovementType.enum.expense, 'loja de moveis', [learned('loja')])).toEqual({
      method: 'none',
      confidence: 0,
    });
    expect(pickClassification(MovementType.enum.expense, 'loja', [learned('loja')]).categoryId).toBe('cat-learned');
  });

  it('applies a learned key of several words to a longer name', () => {
    const out = pickClassification(MovementType.enum.expense, 'padaria sol sp', [
      edge('padaria', { weight: 3 }),
      learned('padaria sol'),
    ]);

    expect(out.categoryId).toBe('cat-learned');
  });

  const salary = learned('uber', { categoryKind: CategoryKind.enum.income });

  it('puts a category the movement can take over one learned for the merchant that it cannot', () => {
    const out = pickClassification(MovementType.enum.expense, 'uber', [salary, edge('uber', { weight: 3 })]);

    expect(out).toMatchObject({ categoryId: 'cat-uber', method: 'rule' });
  });

  it('keeps an income-only learned category on an income', () => {
    const out = pickClassification(MovementType.enum.income, 'uber', [edge('uber', { weight: 3 }), salary]);

    expect(out).toMatchObject({ categoryId: 'cat-learned', method: 'history' });
  });

  it('counts a category of both kinds as one the movement can take', () => {
    const both = edge('uber', { categoryKind: CategoryKind.enum.both });

    expect(pickClassification(MovementType.enum.expense, 'uber', [salary, both]).categoryId).toBe('cat-uber');
  });

  it('keeps the order when every match on an expense is income-only', () => {
    const builtIn = edge('uber', { categoryKind: CategoryKind.enum.income, weight: 3 });
    const out = pickClassification(MovementType.enum.expense, 'uber', [builtIn, salary]);

    expect(out).toMatchObject({ categoryId: 'cat-learned', method: 'history' });
  });

  it('gives a category of both kinds no precedence on an income', () => {
    const out = pickClassification(MovementType.enum.income, 'uber', [
      learned('uber', { categoryId: 'cat-both', categoryKind: CategoryKind.enum.both }),
      learned('uber', { categoryId: 'cat-expense', weight: 2 }),
    ]);

    expect(out.categoryId).toBe('cat-expense');
  });
});
