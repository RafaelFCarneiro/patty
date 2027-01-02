import { describe, expect, it } from 'vitest';
import {
  budgetedCommittedByCurrency,
  groupStatusByCategory,
  hasExactlyOneTarget,
  pickForMonth,
  planCreate,
  planUpdate,
  statusIn,
  isExpenseEligible,
  rowToView,
  rowsToListItems,
  toPersist,
  toView,
  unendedTargets,
} from '../../../src/logic/budget.js';
import * as persistence from '../../../src/logic/persistence.js';
import { CategoryKind } from '../../../src/models/category.js';
import {
  budgetErrors,
  BUDGET_ENTITY_TAG,
  BudgetKind,
  BudgetMonthStatus,
  BudgetPeriod,
  type Budget,
  type BudgetEntity,
  type BudgetViewInput,
  type CreateBudget,
  type MonthSpan,
  type UpdateBudget,
} from '../../../src/models/budget.js';
import { Locale } from '../../../src/models/locale.js';
import { CurrencyCode } from '../../../src/models/money.js';
import type { CategorySpend } from '../../../src/models/transaction.js';

describe('hasExactlyOneTarget', () => {
  it('is true when only category is given', () => {
    expect(hasExactlyOneTarget({ category: 'Food' })).toBe(true);
  });

  it('is true when only subCategory is given', () => {
    expect(hasExactlyOneTarget({ subCategory: 'Restaurants' })).toBe(true);
  });

  it('is false when neither is given', () => {
    expect(hasExactlyOneTarget({})).toBe(false);
  });

  it('is false when both are given', () => {
    expect(hasExactlyOneTarget({ category: 'Food', subCategory: 'Restaurants' })).toBe(false);
  });
});

describe('isExpenseEligible', () => {
  it('accepts an expense-kind category', () => {
    expect(isExpenseEligible(CategoryKind.enum.expense)).toBe(true);
  });

  it('accepts a both-kind category — it can carry expense transactions too', () => {
    expect(isExpenseEligible(CategoryKind.enum.both)).toBe(true);
  });

  it('rejects a pure income-kind category', () => {
    expect(isExpenseEligible(CategoryKind.enum.income)).toBe(false);
  });
});

describe('toView', () => {
  const budget: Budget = {
    id: 'budget-1',
    categoryId: 'cat-food',
    currency: CurrencyCode.enum.BRL,
    limit: 500,
    period: BudgetPeriod.enum.monthly,
    kind: BudgetKind.enum.ongoing,
  };

  it('combines the budget with a top-level category target, omitting subCategory', () => {
    expect(toView(budget, { category: 'Food' })).toEqual({
      id: 'budget-1',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
      category: 'Food',
      subCategory: undefined,
    });
  });

  it('combines the budget with a sub-category target', () => {
    expect(toView(budget, { category: 'Food', subCategory: 'Restaurants' })).toEqual({
      id: 'budget-1',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
      category: 'Food',
      subCategory: 'Restaurants',
    });
  });
});

describe('rowToView', () => {
  const viewRow = (overrides: Partial<BudgetViewInput> = {}): BudgetViewInput => ({
    id: 'budget-1',
    currency: CurrencyCode.enum.BRL,
    limit: 500,
    period: BudgetPeriod.enum.monthly,
    kind: BudgetKind.enum.ongoing,
    targetId: 'cat-food',
    nodeName: 'Food',
    nodeNames: { pt: 'Comida', es: 'Comida' },
    nodeParentId: null,
    parentName: null,
    parentNames: null,
    ...overrides,
  });

  it('shows the top-level category, localized for the given locale', () => {
    expect(rowToView(viewRow(), Locale.enum.pt)).toEqual({
      id: 'budget-1',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
      category: 'Comida',
      subCategory: undefined,
    });
  });

  it('falls back to the raw name when no translation exists for the locale', () => {
    const row = viewRow({ nodeNames: { es: 'Comida' } });
    expect(rowToView(row, Locale.enum.pt).category).toBe('Food');
  });

  it('falls back to the raw name when the node has no names at all (user-created category)', () => {
    expect(rowToView(viewRow({ nodeNames: null }), Locale.enum.pt).category).toBe('Food');
  });

  it('shows category+subCategory when node_parent_id is set, localizing the parent via parentNames', () => {
    const row = viewRow({
      nodeName: 'Restaurants',
      nodeNames: null,
      nodeParentId: 'cat-food',
      parentName: 'Food',
      parentNames: { pt: 'Comida' },
    });
    expect(rowToView(row, Locale.enum.pt)).toEqual({
      id: 'budget-1',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
      category: 'Comida',
      subCategory: 'Restaurants',
    });
  });

  it('leaves the raw name untouched for the default locale', () => {
    expect(rowToView(viewRow(), Locale.enum.en).category).toBe('Food');
  });
});

describe('rowsToListItems', () => {
  it('sorts by the localized category, not the raw repo order', () => {
    const rows: BudgetViewInput[] = [
      {
        id: 'budget-transport',
        currency: CurrencyCode.enum.BRL,
        limit: 100,
        period: BudgetPeriod.enum.monthly,
        kind: BudgetKind.enum.ongoing,
        targetId: 'cat-transport',
        nodeName: 'Transport',
        nodeNames: { pt: 'Alimentação' },
        nodeParentId: null,
        parentName: null,
        parentNames: null,
      },
      {
        id: 'budget-food',
        currency: CurrencyCode.enum.BRL,
        limit: 500,
        period: BudgetPeriod.enum.monthly,
        kind: BudgetKind.enum.ongoing,
        targetId: 'cat-food',
        nodeName: 'Food',
        nodeNames: { pt: 'Zoológico' },
        nodeParentId: null,
        parentName: null,
        parentNames: null,
      },
    ];
    // Raw-name order would be Food, Transport; pt-localized order flips it.
    expect(rowsToListItems(rows, Locale.enum.pt, '2026-07').map((v) => v.category)).toEqual([
      'Alimentação',
      'Zoológico',
    ]);
  });
});

describe('groupStatusByCategory', () => {
  // A top-level target: `targetId` matches a spend row's `categoryId` (ADR-028's rollup rule).
  const budgetRow = (overrides: Partial<BudgetViewInput> = {}): BudgetViewInput => ({
    id: 'budget-1',
    currency: CurrencyCode.enum.BRL,
    limit: 500,
    period: BudgetPeriod.enum.monthly,
    kind: BudgetKind.enum.ongoing,
    targetId: 'cat-food',
    nodeName: 'Food',
    nodeNames: null,
    nodeParentId: null,
    parentName: null,
    parentNames: null,
    ...overrides,
  });

  const spendRow = (overrides: Partial<CategorySpend> = {}): CategorySpend => ({
    currency: CurrencyCode.enum.BRL,
    categoryId: 'cat-food',
    subCategoryId: null,
    effective: 0,
    pending: 0,
    ...overrides,
  });

  describe('target matching (ADR-028 — the budgetTargetMatch rule as pure code)', () => {
    it('a top-level target rolls up every spend row sharing its categoryId, sub-category or not', () => {
      const [group] = groupStatusByCategory(
        [budgetRow()],
        [
          spendRow({ subCategoryId: null, effective: 100 }),
          spendRow({ subCategoryId: 'sub-restaurants', effective: 50 }),
        ],
        Locale.enum.en,
      );
      expect(group?.lines[0]).toMatchObject({ effective: { amount: 150 } });
    });

    it('a sub-category target matches only rows sharing its own id as subCategoryId', () => {
      const [group] = groupStatusByCategory(
        [
          budgetRow({
            targetId: 'sub-restaurants',
            nodeName: 'Restaurants',
            nodeParentId: 'cat-food',
            parentName: 'Food',
          }),
        ],
        [
          spendRow({ subCategoryId: 'sub-restaurants', effective: 50 }),
          spendRow({ subCategoryId: null, effective: 100 }), // the parent's own direct spend — excluded
        ],
        Locale.enum.en,
      );
      expect(group?.lines[0]).toMatchObject({ effective: { amount: 50 } });
    });

    it('ignores spend in a different currency than the budget', () => {
      const [group] = groupStatusByCategory(
        [budgetRow({ currency: CurrencyCode.enum.BRL })],
        [spendRow({ currency: CurrencyCode.enum.USD, effective: 999 })],
        Locale.enum.en,
      );
      expect(group?.lines[0]).toMatchObject({ effective: { amount: 0 } });
    });

    it('ignores spend under an unrelated category id', () => {
      const [group] = groupStatusByCategory(
        [budgetRow({ targetId: 'cat-food' })],
        [spendRow({ categoryId: 'cat-transport', effective: 999 })],
        Locale.enum.en,
      );
      expect(group?.lines[0]).toMatchObject({ effective: { amount: 0 } });
    });
  });

  describe('two-measure derivation (FD-020)', () => {
    it('computes remaining and pct for a single entry, effective-only (no pending)', () => {
      expect(groupStatusByCategory([budgetRow()], [spendRow({ effective: 200 })], Locale.enum.en)).toEqual([
        {
          category: 'Food',
          lines: [
            {
              id: 'budget-1',
              currency: CurrencyCode.enum.BRL,
              limit: 500,
              period: BudgetPeriod.enum.monthly,
              kind: BudgetKind.enum.ongoing,
              subCategory: undefined,
              effective: { amount: 200, pct: 0.4 },
              committed: { amount: 200, pct: 0.4 },
              pending: { amount: 0, pct: 0 },
              remaining: 300,
            },
          ],
        },
      ]);
    });

    it('mixes effective and pending: committed adds them, remaining is committed-relative', () => {
      const [group] = groupStatusByCategory(
        [budgetRow()],
        [spendRow({ effective: 150, pending: 100 })],
        Locale.enum.en,
      );
      expect(group?.lines[0]).toMatchObject({
        effective: { amount: 150, pct: 0.3 },
        committed: { amount: 250, pct: 0.5 },
        pending: { amount: 100, pct: 0.2 },
        remaining: 250,
      });
    });

    it('is over budget on committed while still under on effective — both reported, no clamp', () => {
      const [group] = groupStatusByCategory(
        [budgetRow()],
        [spendRow({ effective: 300, pending: 300 })],
        Locale.enum.en,
      );
      expect(group?.lines[0]).toMatchObject({
        effective: { amount: 300, pct: 0.6 },
        committed: { amount: 600, pct: 1.2 },
        remaining: -100,
      });
    });

    // BudgetSchema.limit is positive-only, so create_budget can never persist 0 — but this pure
    // function's own input type is a plain number, so its behavior for 0 is still its own contract.
    it('divides by a zero limit the same way for every measure — Infinity/NaN, not a guard', () => {
      const [group] = groupStatusByCategory([budgetRow({ limit: 0 })], [], Locale.enum.en);
      expect(group?.lines[0]).toMatchObject({
        effective: { amount: 0, pct: NaN },
        committed: { amount: 0, pct: NaN },
        pending: { amount: 0, pct: NaN },
        remaining: 0,
      });
    });

    it('reports over-budget as negative remaining and pct > 1, never an error', () => {
      const [group] = groupStatusByCategory([budgetRow()], [spendRow({ effective: 600 })], Locale.enum.en);
      expect(group?.lines[0]).toMatchObject({ remaining: -100, effective: { pct: 1.2 }, committed: { pct: 1.2 } });
    });

    it('reports amount: 0 for an empty month (no matching spend rows at all)', () => {
      const [group] = groupStatusByCategory([budgetRow()], [], Locale.enum.en);
      expect(group?.lines[0]).toMatchObject({
        effective: { amount: 0, pct: 0 },
        committed: { amount: 0, pct: 0 },
        remaining: 500,
      });
    });
  });

  describe('grouping/localization/sorting', () => {
    it('localizes the category name for the given locale', () => {
      const [group] = groupStatusByCategory([budgetRow({ nodeNames: { pt: 'Comida' } })], [], Locale.enum.pt);
      expect(group?.category).toBe('Comida');
    });

    it('localizes the parent category name for a sub-category budget', () => {
      const [group] = groupStatusByCategory(
        [
          budgetRow({
            id: 'budget-restaurants',
            targetId: 'sub-restaurants',
            nodeName: 'Restaurants',
            nodeParentId: 'cat-food',
            parentName: 'Food',
            parentNames: { pt: 'Comida' },
          }),
        ],
        [],
        Locale.enum.pt,
      );
      expect(group?.category).toBe('Comida');
      expect(group?.lines[0]).toMatchObject({ subCategory: 'Restaurants' });
    });

    it('falls back to the raw name when no names or no match for the locale', () => {
      const [group] = groupStatusByCategory([budgetRow({ nodeNames: { es: 'Comida' } })], [], Locale.enum.pt);
      expect(group?.category).toBe('Food');
    });

    it('groups a category budget and its sub-category budget under the same category', () => {
      const [group] = groupStatusByCategory(
        [
          budgetRow({ id: 'budget-food' }),
          budgetRow({
            id: 'budget-restaurants',
            targetId: 'sub-restaurants',
            nodeName: 'Restaurants',
            nodeParentId: 'cat-food',
            parentName: 'Food',
            limit: 100,
          }),
        ],
        [],
        Locale.enum.en,
      );
      expect(group?.category).toBe('Food');
      expect(group?.lines).toHaveLength(2);
      expect(group?.lines.map((l) => l.subCategory)).toEqual([undefined, 'Restaurants']);
    });

    it('keeps per-currency lines separate under one category group — never combined', () => {
      const [group] = groupStatusByCategory(
        [
          budgetRow({ id: 'budget-brl', currency: CurrencyCode.enum.BRL }),
          budgetRow({ id: 'budget-usd', currency: CurrencyCode.enum.USD, limit: 100 }),
        ],
        [],
        Locale.enum.en,
      );
      expect(group?.lines).toHaveLength(2);
      expect(group?.lines.map((l) => l.currency)).toEqual([CurrencyCode.enum.BRL, CurrencyCode.enum.USD]);
    });

    it('splits entries into separate groups by category', () => {
      const groups = groupStatusByCategory(
        [
          budgetRow({ nodeName: 'Food' }),
          budgetRow({ id: 'budget-2', targetId: 'cat-transport', nodeName: 'Transport' }),
        ],
        [],
        Locale.enum.en,
      );
      expect(groups.map((g) => g.category)).toEqual(['Food', 'Transport']);
    });

    it('returns an empty array for no budgets', () => {
      expect(groupStatusByCategory([], [], Locale.enum.en)).toEqual([]);
    });

    it('sorts groups by category name regardless of input order', () => {
      const groups = groupStatusByCategory(
        [
          budgetRow({ id: 'budget-transport', targetId: 'cat-transport', nodeName: 'Transport' }),
          budgetRow({ id: 'budget-food', nodeName: 'Food' }),
        ],
        [],
        Locale.enum.en,
      );
      expect(groups.map((g) => g.category)).toEqual(['Food', 'Transport']);
    });

    it("sorts a category's own line before its sub-categories', regardless of input order", () => {
      const [group] = groupStatusByCategory(
        [
          budgetRow({
            id: 'budget-restaurants',
            targetId: 'sub-restaurants',
            nodeName: 'Restaurants',
            nodeParentId: 'cat-food',
            parentName: 'Food',
            limit: 100,
          }),
          budgetRow({ id: 'budget-food' }),
        ],
        [],
        Locale.enum.en,
      );
      expect(group?.lines.map((l) => l.subCategory)).toEqual([undefined, 'Restaurants']);
    });

    it('sorts same-target lines by currency, regardless of input order', () => {
      const [group] = groupStatusByCategory(
        [
          budgetRow({ id: 'budget-usd', currency: CurrencyCode.enum.USD, limit: 100 }),
          budgetRow({ id: 'budget-brl', currency: CurrencyCode.enum.BRL }),
        ],
        [],
        Locale.enum.en,
      );
      expect(group?.lines.map((l) => l.currency)).toEqual([CurrencyCode.enum.BRL, CurrencyCode.enum.USD]);
    });
  });
});

describe('budgetedCommittedByCurrency', () => {
  const budgetRow = (overrides: Partial<BudgetViewInput> = {}): BudgetViewInput => ({
    id: 'budget-1',
    currency: CurrencyCode.enum.BRL,
    limit: 500,
    period: BudgetPeriod.enum.monthly,
    kind: BudgetKind.enum.ongoing,
    targetId: 'cat-food',
    nodeName: 'Food',
    nodeNames: null,
    nodeParentId: null,
    parentName: null,
    parentNames: null,
    ...overrides,
  });

  const spendRow = (overrides: Partial<CategorySpend> = {}): CategorySpend => ({
    currency: CurrencyCode.enum.BRL,
    categoryId: 'cat-food',
    subCategoryId: null,
    effective: 0,
    pending: 0,
    ...overrides,
  });

  it('sums effective + pending for a matched row', () => {
    const result = budgetedCommittedByCurrency([budgetRow()], [spendRow({ effective: 150, pending: 50 })]);
    expect(result).toEqual([{ currency: CurrencyCode.enum.BRL, amount: 200 }]);
  });

  it('excludes spend under a category with no budget at all', () => {
    const result = budgetedCommittedByCurrency(
      [budgetRow({ targetId: 'cat-food' })],
      [spendRow({ categoryId: 'cat-transport', effective: 999 })],
    );
    expect(result).toEqual([]);
  });

  it('excludes spend in a currency the budget does not cover', () => {
    const result = budgetedCommittedByCurrency(
      [budgetRow({ currency: CurrencyCode.enum.BRL })],
      [spendRow({ currency: CurrencyCode.enum.USD, effective: 999 })],
    );
    expect(result).toEqual([]);
  });

  it('groups distinct currencies separately, never combined', () => {
    const result = budgetedCommittedByCurrency(
      [
        budgetRow({ id: 'budget-brl', currency: CurrencyCode.enum.BRL }),
        budgetRow({ id: 'budget-usd', currency: CurrencyCode.enum.USD, targetId: 'cat-transport' }),
      ],
      [
        spendRow({ currency: CurrencyCode.enum.BRL, categoryId: 'cat-food', effective: 100 }),
        spendRow({ currency: CurrencyCode.enum.USD, categoryId: 'cat-transport', effective: 40 }),
      ],
    );
    expect(result).toEqual(
      expect.arrayContaining([
        { currency: CurrencyCode.enum.BRL, amount: 100 },
        { currency: CurrencyCode.enum.USD, amount: 40 },
      ]),
    );
  });

  it('counts a spend row matched by both a sub-category budget and its rolled-up parent budget once, not twice', () => {
    const result = budgetedCommittedByCurrency(
      [
        budgetRow({ id: 'budget-food', targetId: 'cat-food' }),
        budgetRow({
          id: 'budget-restaurants',
          targetId: 'sub-restaurants',
          nodeName: 'Restaurants',
          nodeParentId: 'cat-food',
          parentName: 'Food',
        }),
      ],
      [spendRow({ categoryId: 'cat-food', subCategoryId: 'sub-restaurants', effective: 100 })],
    );
    // Both budget lines' own `committed.amount` would separately report 100 (the rollup rule), but
    // the underlying spend row is a single 100 — the grand total must not double it to 200.
    expect(result).toEqual([{ currency: CurrencyCode.enum.BRL, amount: 100 }]);
  });

  it('returns an empty array when there is no spend', () => {
    expect(budgetedCommittedByCurrency([budgetRow()], [])).toEqual([]);
  });
});

const { ongoing, temporary } = BudgetKind.enum;

type Span = { kind?: BudgetKind; startMonth?: string; endMonth?: string };

const dated = (id: string, limit: number, span: Span = {}): BudgetViewInput => ({
  id,
  currency: CurrencyCode.enum.BRL,
  limit,
  period: BudgetPeriod.enum.monthly,
  kind: ongoing,
  targetId: 'cat-food',
  nodeName: 'Food',
  nodeNames: null,
  nodeParentId: null,
  parentName: null,
  parentNames: null,
  ...span,
});

const limitsIn = (rows: BudgetViewInput[], month: string) => pickForMonth(rows, month).map((row) => row.limit);

describe('pickForMonth', () => {
  const open = dated('open', 1500, { startMonth: '2026-01' });
  const december = dated('dec', 3000, { kind: temporary, startMonth: '2026-12', endMonth: '2026-12' });

  it('picks nothing for a month no budget covers', () => {
    expect(limitsIn([open, december], '2025-12')).toEqual([]);
  });

  it('picks the one budget that covers a month, its end month included', () => {
    expect(limitsIn([dated('a', 10, { endMonth: '2026-06' })], '2026-06')).toEqual([10]);
    expect(limitsIn([dated('a', 10, { endMonth: '2026-06' })], '2026-07')).toEqual([]);
    expect(limitsIn([open], '2026-01')).toEqual([1500]);
  });

  it('prefers a temporary budget to an ongoing one, even one that started later', () => {
    const later = dated('later', 1800, { startMonth: '2026-12' });
    expect(limitsIn([open, later, december], '2026-12')).toEqual([3000]);
    expect(limitsIn([open, december], '2027-01')).toEqual([1500]);
  });

  it('between two temporary ones prefers the latest start, then the earliest end', () => {
    const season = dated('season', 2000, { kind: temporary, startMonth: '2026-11', endMonth: '2027-02' });
    const short = dated('short', 2500, { kind: temporary, startMonth: '2026-12', endMonth: '2027-01' });
    expect(limitsIn([season, december], '2026-12')).toEqual([3000]);
    expect(limitsIn([december, season], '2026-11')).toEqual([2000]);
    expect(limitsIn([short, december], '2026-12')).toEqual([3000]);
    expect(limitsIn([december, short], '2027-01')).toEqual([2500]);
  });

  it('puts a budget with no end after one that ends, at the same start', () => {
    const ending = dated('ending', 5, { startMonth: '2026-01', endMonth: '2026-03' });
    expect(limitsIn([open, ending], '2026-02')).toEqual([5]);
    expect(limitsIn([ending, open], '2026-02')).toEqual([5]);
  });

  it('picks one per target and currency', () => {
    const usd = { ...open, id: 'usd', currency: CurrencyCode.enum.USD, limit: 7 };
    const sub = { ...open, id: 'sub', targetId: 'sub-x', limit: 9 };
    expect(limitsIn([open, usd, sub, december], '2026-12').sort((x, y) => x - y)).toEqual([7, 9, 3000]);
  });
});

describe('statusIn', () => {
  it.each([
    ['2026-02', BudgetMonthStatus.enum.upcoming],
    ['2026-03', BudgetMonthStatus.enum.active],
    ['2026-04', BudgetMonthStatus.enum.active],
    ['2026-05', BudgetMonthStatus.enum.ended],
  ])('reads a March to April budget in %s as %s', (month, status) => {
    expect(statusIn({ startMonth: '2026-03', endMonth: '2026-04' }, month)).toBe(status);
  });
});

const stored = (id: string, span: Span & { limit?: number } = {}): BudgetEntity => ({
  id,
  categoryId: 'cat-food',
  currency: CurrencyCode.enum.BRL,
  limit: 1500,
  period: BudgetPeriod.enum.monthly,
  kind: ongoing,
  version: 1,
  ...span,
});

const target = { id: 'cat-food', category: 'Food' };
const duplicateWith = (colliding: BudgetEntity) =>
  budgetErrors.duplicate(target, CurrencyCode.enum.BRL, BudgetPeriod.enum.monthly, colliding);

const create = (siblings: BudgetEntity[], input: Partial<CreateBudget> = {}, startMonth = '2026-04') =>
  planCreate({
    id: 'new',
    target,
    startMonth: input.startMonth ?? startMonth,
    siblings,
    input: { currency: CurrencyCode.enum.BRL, limit: 1800, period: BudgetPeriod.enum.monthly, ...input },
  });

describe('planCreate', () => {
  it('ends every running ongoing budget the month before and leaves an ended one checked only', () => {
    const running = stored('running', { startMonth: '2026-01' });
    const other = stored('other', {});
    const ended = stored('ended', { startMonth: '2025-01', endMonth: '2025-06' });

    const change = create([running, other, ended])._unsafeUnwrap();

    expect(change.updated).toEqual([
      { ...running, endMonth: '2026-03' },
      { ...other, endMonth: '2026-03' },
    ]);
    expect(change.checked).toEqual([ended]);
    expect(change.answer).toMatchObject({ id: 'new', kind: ongoing, startMonth: '2026-04' });
    expect(change.answer).not.toHaveProperty('endMonth');
  });

  it.each(['2026-04', '2026-09'])('refuses an ongoing one over one that starts in %s', (startMonth) => {
    const later = stored('later', { startMonth });
    expect(create([later])._unsafeUnwrapErr()).toEqual(duplicateWith(later));
  });

  it.each(['2026-05', '2026-07'])('refuses one from %s that would leave two others the same months', (startMonth) => {
    const open = stored('open', { startMonth: '2026-03' });
    const ending = stored('ending', { startMonth: '2026-03', endMonth: '2026-06' });
    expect(create([open, ending], { startMonth })._unsafeUnwrapErr()).toEqual(duplicateWith(open));
  });

  it('refuses a temporary one only for exactly the same months, and never ends anything', () => {
    const running = stored('running', {});
    const december = stored('dec', { kind: temporary, startMonth: '2026-12', endMonth: '2026-12' });
    const months = { startMonth: '2026-12', endMonth: '2026-12' };

    expect(create([running, december], months)._unsafeUnwrapErr()).toEqual(duplicateWith(december));
    const wider = create([running, december], { startMonth: '2026-11', endMonth: '2026-12' })._unsafeUnwrap();
    expect(wider).toMatchObject({ updated: [], checked: [december], answer: { kind: temporary } });
  });

  it('refuses an end before the start', () => {
    expect(create([], { endMonth: '2026-03' })._unsafeUnwrapErr()).toEqual(budgetErrors.endBeforeStart);
  });
});

const update = (
  existing: BudgetEntity,
  input: Omit<UpdateBudget, 'id'>,
  siblings: BudgetEntity[] = [],
  fromMonth = '2026-04',
) =>
  planUpdate({
    existing,
    input: { id: existing.id, ...input },
    target,
    fromMonth: input.fromMonth ?? fromMonth,
    newId: 'new',
    siblings: [existing, ...siblings],
  });

describe('planUpdate', () => {
  const running = stored('a', { startMonth: '2026-01' });

  it('ends the budget the month before and carries a new one of the same kind to the old end', () => {
    const season = stored('a', { kind: temporary, startMonth: '2026-01', endMonth: '2026-06' });
    const change = update(season, { limit: 1800 })._unsafeUnwrap();
    expect(change.updated).toEqual([{ ...season, endMonth: '2026-03' }]);
    expect(change.inserted).toEqual([expect.objectContaining({ id: 'new', limit: 1800, kind: temporary })]);
    expect(change.answer).toMatchObject({ startMonth: '2026-04', endMonth: '2026-06' });
  });

  it.each(['2026-04', '2026-05'])('changes a budget starting in %s in place', (startMonth) => {
    const change = update(stored('a', { startMonth }), { limit: 1800 })._unsafeUnwrap();
    expect(change.updated).toEqual([stored('a', { startMonth, limit: 1800 })]);
    expect(change.inserted).toEqual([]);
  });

  it('never splits for the limit it already has, and writes nothing when nothing changes', () => {
    const change = update(running, { limit: 1500 })._unsafeUnwrap();
    expect(change).toMatchObject({ updated: [], inserted: [], checked: [], answer: running });
  });

  it('applies new months first, then the new limit', () => {
    const change = update(stored('a'), { startMonth: '2026-02', limit: 1800 })._unsafeUnwrap();
    expect(change.updated).toEqual([stored('a', { startMonth: '2026-02', endMonth: '2026-03' })]);
    expect(change.inserted).toEqual([expect.objectContaining({ startMonth: '2026-04', limit: 1800 })]);
  });

  it('removes the end of an ongoing budget with null', () => {
    const change = update(stored('a', { endMonth: '2026-06' }), { endMonth: null })._unsafeUnwrap();
    expect(change.updated).toEqual([stored('a')]);
    expect(change.updated[0]).not.toHaveProperty('endMonth');
  });

  it.each([
    ['fromMonth without a limit', running, { fromMonth: '2026-05' }, budgetErrors.fromMonthWithoutLimit],
    ['an end before the start', running, { endMonth: '2025-12' }, budgetErrors.endBeforeStart],
    [
      'removing a temporary budget’s end',
      stored('a', { kind: temporary, startMonth: '2026-01', endMonth: '2026-06' }),
      { endMonth: null },
      budgetErrors.temporaryNeedsEnd,
    ],
    [
      'a limit from after the end',
      stored('a', { endMonth: '2026-02' }),
      { limit: 1800 },
      budgetErrors.endsBefore('2026-02'),
    ],
    [
      'a limit from after the end given with it',
      running,
      { limit: 1800, endMonth: '2026-04', fromMonth: '2026-05' },
      budgetErrors.endsBefore('2026-04'),
    ],
  ])('refuses %s', (_case, existing, input, error) => {
    expect(update(existing, input)._unsafeUnwrapErr()).toEqual(error);
  });

  it('ends a budget in a past month when its own limit is given along', () => {
    const change = update(running, { endMonth: '2026-02', limit: 1500 })._unsafeUnwrap();
    expect(change).toMatchObject({ updated: [{ ...running, endMonth: '2026-02' }], inserted: [] });
  });

  it.each<Omit<UpdateBudget, 'id'>>([
    { limit: 1500 },
    { limit: 1500, fromMonth: '2026-05' },
    { limit: 1500, fromMonth: '2026-05', endMonth: '2026-03' },
  ])('refuses %o on an ended budget, where it would not apply', (input) => {
    const ended = stored('a', { startMonth: '2026-01', endMonth: '2026-02' });
    const error = budgetErrors.endsBefore(input.endMonth ?? '2026-02');
    expect(update(ended, input)._unsafeUnwrapErr()).toEqual(error);
  });

  it('removes the end of an ongoing budget past a temporary one, which is no sibling of it', () => {
    const ending = stored('a', { startMonth: '2026-01', endMonth: '2026-06' });
    const december = stored('b', { kind: temporary, startMonth: '2026-12', endMonth: '2026-12' });
    const change = update(ending, { endMonth: null }, [december])._unsafeUnwrap();
    expect(change.answer).not.toHaveProperty('endMonth');
  });

  it('lets two temporary budgets overlap while their months differ', () => {
    const first = stored('a', { kind: temporary, startMonth: '2026-01', endMonth: '2026-02' });
    const second = stored('b', { kind: temporary, startMonth: '2026-05', endMonth: '2026-06' });
    expect(update(first, { endMonth: '2026-05' }, [second]).isOk()).toBe(true);
  });

  it('refuses months that reach into another ongoing budget, and ends none', () => {
    const next = stored('b', { startMonth: '2026-07' });
    const first = stored('a', { startMonth: '2026-01', endMonth: '2026-06' });
    expect(update(first, { endMonth: null }, [next])._unsafeUnwrapErr()).toEqual(duplicateWith(next));
    expect(update(first, { endMonth: '2026-07' }, [next])._unsafeUnwrapErr()).toEqual(duplicateWith(next));
    expect(update(first, { startMonth: '2025-01' }, [next])._unsafeUnwrap().checked).toEqual([next]);
  });

  it('still raises one of two ongoing budgets that already overlap', () => {
    const other = stored('b', { startMonth: '2026-03' });
    expect(update(running, { limit: 1800 }, [other])._unsafeUnwrap().inserted).toHaveLength(1);
  });

  it.each<[string, MonthSpan, MonthSpan, Omit<UpdateBudget, 'id'>]>([
    ['a later end', { startMonth: '2026-01', endMonth: '2026-06' }, { startMonth: '2026-03' }, { endMonth: '2026-12' }],
    ['no end', { startMonth: '2026-01', endMonth: '2026-06' }, { startMonth: '2026-03' }, { endMonth: null }],
    ['an earlier start', { startMonth: '2026-04' }, { endMonth: '2026-06' }, { startMonth: '2026-02' }],
  ])('refuses %s that adds months shared with an ongoing budget it already overlaps', (_what, months, other, input) => {
    const overlapped = stored('b', other);
    expect(update(stored('a', months), input, [overlapped])._unsafeUnwrapErr()).toEqual(duplicateWith(overlapped));
  });

  it.each<[string, Omit<UpdateBudget, 'id'>]>([
    ['ends it earlier', { endMonth: '2026-04' }],
    ['starts it earlier, where the other does not apply', { startMonth: '2025-10' }],
    ['raises it', { limit: 1800 }],
  ])('accepts an update that %s while it overlaps another ongoing budget', (_what, input) => {
    const first = stored('a', { startMonth: '2026-01', endMonth: '2026-06' });
    expect(update(first, input, [stored('b', { startMonth: '2026-03' })]).isOk()).toBe(true);
  });

  it('refuses a split that would take the exact months of another budget', () => {
    const season = stored('a', { kind: temporary, startMonth: '2026-01', endMonth: '2026-06' });
    const later = stored('b', { kind: temporary, startMonth: '2026-04', endMonth: '2026-06' });
    const earlier = stored('c', { kind: temporary, startMonth: '2026-01', endMonth: '2026-03' });
    expect(update(season, { limit: 1800 }, [later])._unsafeUnwrapErr()).toEqual(duplicateWith(later));
    expect(update(season, { limit: 1800 }, [earlier])._unsafeUnwrapErr()).toEqual(duplicateWith(earlier));
    const twin = stored('d', { startMonth: '2026-04' });
    expect(update(running, { limit: 1800 }, [twin])._unsafeUnwrapErr()).toEqual(duplicateWith(twin));
  });

  it.each<[string, MonthSpan & { kind: BudgetKind }, MonthSpan, Omit<UpdateBudget, 'id'>]>([
    ['raise', { kind: temporary, endMonth: '2026-06' }, { endMonth: '2026-05' }, { limit: 1800 }],
    ['earlier end', { kind: temporary, endMonth: '2026-06' }, { endMonth: '2026-05' }, { endMonth: '2026-03' }],
    ['later end', { kind: temporary, endMonth: '2026-03' }, { endMonth: '2026-05' }, { endMonth: '2026-06' }],
    ['raise of one with no end', { kind: ongoing }, { endMonth: '2026-06' }, { limit: 1800 }],
  ])('refuses a %s that changes which of two budgets starting together applies', (_what, months, other, input) => {
    const together = stored('b', { kind: months.kind, startMonth: '2026-01', ...other });
    const existing = stored('a', { startMonth: '2026-01', ...months });
    expect(update(existing, input, [together])._unsafeUnwrapErr()).toEqual(duplicateWith(together));
  });

  it.each<[string, string, string]>([
    ['the one that applies already', '2026-05', '2026-06'],
    ['one whose past part still ends later', '2026-06', '2026-02'],
  ])('raises %s of two temporary budgets starting together', (_what, endMonth, otherEnd) => {
    const season = stored('a', { kind: temporary, startMonth: '2026-01', endMonth });
    const together = stored('b', { kind: temporary, startMonth: '2026-01', endMonth: otherEnd });
    expect(update(season, { limit: 1800 }, [together])._unsafeUnwrap().inserted).toHaveLength(1);
  });

  it('refuses a temporary budget moved onto another’s months', () => {
    const december = stored('a', { kind: temporary, startMonth: '2026-12', endMonth: '2026-12' });
    const january = stored('b', { kind: temporary, startMonth: '2027-01', endMonth: '2027-01' });
    const moved = update(december, { startMonth: '2027-01', endMonth: '2027-01' }, [january]);
    expect(moved._unsafeUnwrapErr()).toEqual(duplicateWith(january));
  });
});

describe('unendedTargets', () => {
  it('keeps the budgets applying now or later, drops the ended ones, and names the top-level category', () => {
    const active = dated('active', 1, { startMonth: '2026-01' });
    const upcoming = { ...dated('upcoming', 1, { startMonth: '2027-01' }), currency: CurrencyCode.enum.USD };
    const ended = { ...dated('ended', 1, { endMonth: '2026-03' }), nodeName: 'Gone' };
    const sub = {
      ...dated('sub', 1),
      nodeName: 'Restaurants',
      nodeParentId: 'cat-food',
      parentName: 'Food',
      parentNames: { pt: 'Comida' },
    };

    expect(unendedTargets([active, upcoming, ended, sub], '2026-04', Locale.enum.pt)).toEqual([
      { category: 'Food', currency: CurrencyCode.enum.BRL },
      { category: 'Food', currency: CurrencyCode.enum.USD },
      { category: 'Comida', currency: CurrencyCode.enum.BRL },
    ]);
  });
});

describe('toPersist', () => {
  it('lays out the version checks, then the updates, then the inserts', () => {
    const change = update(stored('a', { startMonth: '2026-01' }), { limit: 1800 }, [
      stored('b', { startMonth: '2025-01', endMonth: '2025-06' }),
    ])._unsafeUnwrap();

    expect(toPersist(change)).toEqual([
      persistence.check({ entity: BUDGET_ENTITY_TAG, id: 'b', version: 1 }),
      persistence.update({ entity: BUDGET_ENTITY_TAG, model: change.updated[0]! }),
      persistence.insert({ entity: BUDGET_ENTITY_TAG, model: change.inserted[0]! }),
    ]);
  });
});
