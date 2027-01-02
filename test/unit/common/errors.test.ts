import { describe, expect, it } from 'vitest';
import { ConfirmationErrorCode, confirmationError, DeleteTarget } from '../../../src/models/deletion.js';
import { formatAppError, httpStatus, type AppError } from '../../../src/common/errors.js';
import { ConflictErrorOut, NotFoundErrorOut, ValidationErrorOut } from '../../../src/wire/out/errors.js';

const WIRE_SCHEMA_BY_STATUS: Record<
  number,
  typeof NotFoundErrorOut | typeof ConflictErrorOut | typeof ValidationErrorOut
> = {
  404: NotFoundErrorOut,
  409: ConflictErrorOut,
  422: ValidationErrorOut,
};

const REPRESENTATIVE_ERRORS: Array<{ error: AppError; expectedStatus: number; expectedSubstring: string }> = [
  {
    error: { code: 'unknown_account', query: 'Nubank', candidates: ['Itaú'] },
    expectedStatus: 404,
    expectedSubstring: 'unknown_account',
  },
  {
    error: { code: 'ambiguous_account', query: 'Nu', candidates: ['Nubank', 'NuInvest'] },
    expectedStatus: 409,
    expectedSubstring: 'ambiguous_account',
  },
  {
    error: { code: 'unknown_category', query: 'Foo', candidates: [] },
    expectedStatus: 404,
    expectedSubstring: 'unknown_category',
  },
  {
    error: { code: 'ambiguous_category', query: 'Fo', candidates: ['Food', 'Footwear'] },
    expectedStatus: 409,
    expectedSubstring: 'ambiguous_category',
  },
  {
    error: { code: 'unknown_sub_category', query: 'Bar', candidates: [] },
    expectedStatus: 404,
    expectedSubstring: 'unknown_sub_category',
  },
  {
    error: { code: 'ambiguous_sub_category', query: 'Ba', candidates: ['Bar', 'Bakery'] },
    expectedStatus: 409,
    expectedSubstring: 'ambiguous_sub_category',
  },
  {
    error: { code: 'unknown_card', query: 'Visa', candidates: [] },
    expectedStatus: 404,
    expectedSubstring: 'unknown_card',
  },
  {
    error: { code: 'ambiguous_card', query: 'Nu', candidates: ['Nubank', 'NuGold'] },
    expectedStatus: 409,
    expectedSubstring: 'ambiguous_card',
  },
  {
    error: { code: 'duplicate_name', entity: 'account', name: 'Nubank' },
    expectedStatus: 409,
    expectedSubstring: 'duplicate_name',
  },
  {
    error: { code: 'duplicate_name', entity: 'category', name: 'Food' },
    expectedStatus: 409,
    expectedSubstring: 'duplicate_name',
  },
  {
    error: { code: 'duplicate_name', entity: 'sub_category', name: 'Fast Food' },
    expectedStatus: 409,
    expectedSubstring: 'duplicate_name',
  },
  {
    error: { code: 'duplicate_name', entity: 'credit_card', name: 'Visa' },
    expectedStatus: 409,
    expectedSubstring: 'duplicate_name',
  },
  {
    error: { code: 'duplicate_name', entity: 'tag', name: 'travel' },
    expectedStatus: 409,
    expectedSubstring: 'duplicate_name',
  },
  { error: { code: 'unknown_transaction', id: 'tx-1' }, expectedStatus: 404, expectedSubstring: 'unknown_transaction' },
  {
    error: { code: 'unknown_bill', card: 'Nubank', month: 6, year: 2026 },
    expectedStatus: 404,
    expectedSubstring: 'unknown_bill',
  },
  {
    error: { code: 'unknown_dashboard', query: 'overview', candidates: [] },
    expectedStatus: 404,
    expectedSubstring: 'unknown_dashboard',
  },
  {
    error: {
      code: 'category_kind_mismatch',
      transactionType: 'income',
      categoryName: 'Food',
      categoryKind: 'expense',
      hint: 'Food is expense-only',
    },
    expectedStatus: 422,
    expectedSubstring: 'category_kind_mismatch',
  },
  {
    error: {
      code: 'in_use',
      entity: 'category',
      name: 'Food',
      references: { transactions: 3, recurring: 1, subCategories: 2, budgets: 0 },
    },
    expectedStatus: 409,
    expectedSubstring: 'in_use',
  },
  {
    error: {
      code: 'in_use',
      entity: 'sub_category',
      name: 'Fast Food',
      references: { transactions: 1, recurring: 0, subCategories: 0, budgets: 0 },
    },
    expectedStatus: 409,
    expectedSubstring: 'in_use',
  },
  {
    error: {
      code: 'in_use',
      entity: 'account',
      name: 'Nubank',
      references: { transactions: 5, recurring: 2, cards: 1, investmentEvents: 0 },
    },
    expectedStatus: 409,
    expectedSubstring: 'in_use',
  },
  {
    error: { code: 'unknown_asset', query: 'ZZZ', candidates: ['NYSE:NU'] },
    expectedStatus: 404,
    expectedSubstring: 'NYSE:NU',
  },
  {
    error: { code: 'ambiguous_asset', query: 'NU', candidates: ['NYSE:NU', 'B3:NU'] },
    expectedStatus: 409,
    expectedSubstring: 'B3:NU',
  },
  {
    error: { code: 'unknown_investment_event', query: 'event-1', candidates: [] },
    expectedStatus: 404,
    expectedSubstring: 'event-1',
  },
  { error: { code: 'validation', issues: ['bad input'] }, expectedStatus: 422, expectedSubstring: 'validation' },
  ...ConfirmationErrorCode.options.map((code) => ({
    error: confirmationError(code, DeleteTarget.enum.tag),
    expectedStatus: code === ConfirmationErrorCode.enum.record_changed ? 409 : 422,
    expectedSubstring: confirmationError(code, DeleteTarget.enum.tag).message,
  })),
];

describe('formatAppError / httpStatus exhaustiveness', () => {
  it.each(REPRESENTATIVE_ERRORS)(
    '$error.code ($error.entity) → status $expectedStatus',
    ({ error, expectedStatus, expectedSubstring }) => {
      expect(httpStatus(error)).toBe(expectedStatus);
      expect(formatAppError(error)).toContain(expectedSubstring);
    },
  );

  it.each([
    [{ startMonth: '2026-01', endMonth: '2026-06' }, 'from 2026-01, to 2026-06'],
    [{}, 'since always, no end'],
  ])('formatAppError names the budget a duplicate_budget collides with: %o', (months, words) => {
    const err: AppError = {
      code: 'duplicate_budget',
      category: 'Food',
      currency: 'BRL',
      period: 'monthly',
      id: 'budget-9',
      ...months,
    };
    expect(formatAppError(err)).toBe(`duplicate_budget: Food (BRL, monthly): budget budget-9, ${words}`);
  });

  it('formatAppError names both reference counts of an in_use asset', () => {
    const err: AppError = {
      code: 'in_use',
      entity: 'asset',
      name: 'NYSE:NU',
      references: { investmentEvents: 2, dividends: 1 },
    };
    expect(formatAppError(err)).toBe('in_use: asset "NYSE:NU" (investmentEvents: 2, dividends: 1)');
  });

  it('formatAppError produces the same output shape for in_use account (cards field)', () => {
    const err: AppError = {
      code: 'in_use',
      entity: 'account',
      name: 'X',
      references: { transactions: 1, recurring: 2, cards: 3, investmentEvents: 4 },
    };
    expect(formatAppError(err)).toBe(
      'in_use: account "X" (transactions: 1, recurring: 2, cards: 3, investmentEvents: 4)',
    );
  });

  it('formatAppError produces the same output shape for in_use category (subCategories field)', () => {
    const err: AppError = {
      code: 'in_use',
      entity: 'category',
      name: 'Y',
      references: { transactions: 4, recurring: 0, subCategories: 1, budgets: 0 },
    };
    expect(formatAppError(err)).toBe('in_use: category "Y" (transactions: 4, recurring: 0, subCategories: 1)');
  });

  it('formatAppError for unknown_bill matches the original format', () => {
    const err: AppError = { code: 'unknown_bill', card: 'Nubank', month: 6, year: 2026 };
    expect(formatAppError(err)).toBe('unknown_bill: Nubank 2026-06');
  });
});

// Regression test for the two error-shape gaps a PR review caught: wire/out/errors.ts's
// 404/409/422 envelopes must accept every AppError shape httpStatus() actually buckets under
// that status, not just the most common one per bucket (unknown_transaction/unknown_bill and
// category_kind_mismatch each have their own shape, distinct from the generic
// NotFound<E>/ValidationError shapes). Reuses the same representative-error table above so a
// new AppError code that isn't reflected in wire/out/errors.ts fails here immediately.
describe('wire/out/errors.ts documents every AppError shape at its real httpStatus', () => {
  it.each(REPRESENTATIVE_ERRORS)(
    '$error.code ($error.entity) matches its status-$expectedStatus wire schema',
    ({ error, expectedStatus }) => {
      const schema = WIRE_SCHEMA_BY_STATUS[httpStatus(error)];
      expect(httpStatus(error)).toBe(expectedStatus);
      expect(schema).toBeDefined();
      expect(schema!.safeParse({ error }).success).toBe(true);
    },
  );
});
