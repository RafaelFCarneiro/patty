import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  budgetErrors,
  BudgetKind,
  BudgetPeriod,
  NO_END_MONTH,
  SINCE_ALWAYS_MONTH,
  BudgetSchema,
  BudgetViewSchema,
  CreateBudgetSchema,
  UpdateBudgetSchema,
} from '../../../src/models/budget.js';
import { InputYearMonth, PeriodSchema } from '../../../src/models/date.js';
import { CurrencyCode } from '../../../src/models/money.js';

describe('BudgetSchema', () => {
  it('accepts a valid budget', () => {
    const result = BudgetSchema.safeParse({
      id: 'budget-1',
      categoryId: 'cat-food',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
    });
    expect(result.success).toBe(true);
  });

  it('rejects a non-positive limit', () => {
    expect(
      BudgetSchema.safeParse({
        id: 'budget-1',
        categoryId: 'cat-food',
        currency: CurrencyCode.enum.BRL,
        limit: 0,
        period: BudgetPeriod.enum.monthly,
        kind: BudgetKind.enum.ongoing,
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown period', () => {
    expect(
      BudgetSchema.safeParse({
        id: 'budget-1',
        categoryId: 'cat-food',
        currency: CurrencyCode.enum.BRL,
        limit: 500,
        period: 'weekly',
      }).success,
    ).toBe(false);
  });
});

describe('BudgetViewSchema', () => {
  it('accepts a top-level category budget with no subCategory', () => {
    const result = BudgetViewSchema.safeParse({
      id: 'budget-1',
      category: 'Food',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
    });
    expect(result.success).toBe(true);
  });

  it('accepts a sub-category budget', () => {
    const result = BudgetViewSchema.safeParse({
      id: 'budget-1',
      category: 'Food',
      subCategory: 'Restaurants',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
    });
    expect(result.success).toBe(true);
  });

  it('has no categoryId field', () => {
    const parsed = BudgetViewSchema.parse({
      id: 'budget-1',
      category: 'Food',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
    });
    expect('categoryId' in parsed).toBe(false);
  });
});

describe('CreateBudgetSchema', () => {
  it('accepts a category target', () => {
    expect(
      CreateBudgetSchema.safeParse({
        category: 'Food',
        currency: CurrencyCode.enum.BRL,
        limit: 500,
        period: BudgetPeriod.enum.monthly,
      }).success,
    ).toBe(true);
  });

  it('accepts a subCategory target', () => {
    expect(
      CreateBudgetSchema.safeParse({
        subCategory: 'Restaurants',
        currency: CurrencyCode.enum.BRL,
        limit: 500,
        period: BudgetPeriod.enum.monthly,
      }).success,
    ).toBe(true);
  });

  it('rejects a non-positive limit', () => {
    const result = CreateBudgetSchema.safeParse({
      category: 'Food',
      currency: CurrencyCode.enum.BRL,
      limit: 0,
      period: BudgetPeriod.enum.monthly,
    });
    expect(result.success).toBe(false);
  });
});

describe('UpdateBudgetSchema', () => {
  it('accepts an id-only patch (no-op update)', () => {
    expect(UpdateBudgetSchema.safeParse({ id: 'budget-1' }).success).toBe(true);
  });

  it('rejects a non-positive limit', () => {
    expect(UpdateBudgetSchema.safeParse({ id: 'budget-1', limit: -5 }).success).toBe(false);
  });
});

describe('budget months', () => {
  const input = { category: 'Food', currency: CurrencyCode.enum.BRL, limit: 1, period: BudgetPeriod.enum.monthly };

  it('takes only the years a period takes as input, while a stored month may be any real month', () => {
    expect(CreateBudgetSchema.safeParse({ ...input, startMonth: '2000-01', endMonth: '2100-12' }).success).toBe(true);
    expect(CreateBudgetSchema.safeParse({ ...input, startMonth: '1999-12' }).success).toBe(false);
    expect(CreateBudgetSchema.safeParse({ ...input, startMonth: '2101-01' }).success).toBe(false);
    expect(BudgetSchema.shape.endMonth.safeParse('1999-12').success).toBe(true);
  });

  it('bounds an input month by the years of PeriodSchema, under a pattern a client can read', () => {
    const { minValue, maxValue } = PeriodSchema.shape.year;
    const accepts = (year: number) => InputYearMonth.safeParse(`${year}-01`).success;
    expect([minValue! - 1, minValue!, maxValue!, maxValue! + 1].map(accepts)).toEqual([false, true, true, false]);
    expect(z.toJSONSchema(InputYearMonth)).toHaveProperty('pattern');
  });

  it('accepts neither sentinel as a month, and both sort outside every real month', () => {
    for (const sentinel of [SINCE_ALWAYS_MONTH, NO_END_MONTH, '2026-13']) {
      expect(BudgetSchema.shape.startMonth.safeParse(sentinel).success).toBe(false);
      expect(CreateBudgetSchema.safeParse({ ...input, startMonth: sentinel }).success).toBe(false);
    }
    expect(SINCE_ALWAYS_MONTH < '0000-01').toBe(true);
    expect(NO_END_MONTH > '9999-12').toBe(true);
  });

  it('lets an update remove the end with null, not the start', () => {
    expect(UpdateBudgetSchema.safeParse({ id: 'budget-1', endMonth: null }).success).toBe(true);
    expect(UpdateBudgetSchema.safeParse({ id: 'budget-1', startMonth: null }).success).toBe(false);
  });
});

describe('budgetErrors.notExpenseCategory', () => {
  it('builds a not_expense_category error carrying the category name', () => {
    expect(budgetErrors.notExpenseCategory('Salary')).toEqual({ code: 'not_expense_category', category: 'Salary' });
  });
});

describe('budgetErrors.duplicate', () => {
  it('builds a duplicate_budget error carrying target/currency/period and the colliding budget', () => {
    expect(
      budgetErrors.duplicate(
        { category: 'Food', subCategory: 'Restaurants' },
        CurrencyCode.enum.BRL,
        BudgetPeriod.enum.monthly,
        { id: 'budget-9', startMonth: '2026-01', endMonth: '2026-06' },
      ),
    ).toEqual({
      code: 'duplicate_budget',
      category: 'Food',
      subCategory: 'Restaurants',
      currency: CurrencyCode.enum.BRL,
      period: BudgetPeriod.enum.monthly,
      id: 'budget-9',
      startMonth: '2026-01',
      endMonth: '2026-06',
    });
  });

  it('omits subCategory for a top-level-category target, and the months the colliding budget has not', () => {
    const error = budgetErrors.duplicate({ category: 'Food' }, CurrencyCode.enum.BRL, BudgetPeriod.enum.monthly, {
      id: 'budget-9',
    });
    expect(error).not.toHaveProperty('startMonth');
    expect(error).not.toHaveProperty('endMonth');
    expect(error).toEqual({
      code: 'duplicate_budget',
      category: 'Food',
      subCategory: undefined,
      currency: CurrencyCode.enum.BRL,
      period: BudgetPeriod.enum.monthly,
      id: 'budget-9',
    });
  });
});
