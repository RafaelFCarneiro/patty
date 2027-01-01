import type { Persistable } from '@rfc0/effect-runner';
import { err, ok, type Result } from 'neverthrow';
import * as R from 'remeda';
import { localizeCategoryName } from './category.js';
import { previousMonth } from './period.js';
import * as persistence from './persistence.js';
import { CategoryKind } from '../models/category.js';
import {
  budgetErrors,
  BUDGET_ENTITY_TAG,
  BudgetKind,
  BudgetMonthStatus,
  type Budget,
  type BudgetChange,
  type BudgetEntity,
  type BudgetError,
  type BudgetListItem,
  type BudgetUpdateFacts,
  type MonthSpan,
  type NewBudgetFacts,
  type BudgetMeasure,
  type BudgetStatusEntry,
  type BudgetStatusGroup,
  type BudgetStatusLine,
  type BudgetTarget,
  type BudgetTargetRow,
  type BudgetView,
  type BudgetViewInput,
  type BudgetTargetFields,
  type SpendCategoryKey,
} from '../models/budget.js';
import type { YearMonth } from '../models/date.js';
import type { CurrencyCode } from '../models/money.js';
import type { Locale } from '../models/locale.js';
import type { CategorySpend } from '../models/transaction.js';
import type { CurrencyAmount } from '../models/currency-rate.js';

export const hasCategory = (input: BudgetTargetFields): input is BudgetTargetFields & { category: string } =>
  input.category !== undefined;

export const hasSubCategory = (input: BudgetTargetFields): input is BudgetTargetFields & { subCategory: string } =>
  input.subCategory !== undefined;

export const hasExactlyOneTarget = (input: BudgetTargetFields): boolean => hasCategory(input) !== hasSubCategory(input);

export const isExpenseEligible = (kind: CategoryKind): boolean => kind !== CategoryKind.enum.income;

const spanOf = ({ startMonth, endMonth }: MonthSpan): MonthSpan => ({
  ...(startMonth !== undefined && { startMonth }),
  ...(endMonth !== undefined && { endMonth }),
});

const termsOf = (budget: Pick<Budget, 'id' | 'currency' | 'limit' | 'period' | 'kind'> & MonthSpan) => ({
  id: budget.id,
  currency: budget.currency,
  limit: budget.limit,
  period: budget.period,
  kind: budget.kind,
  ...spanOf(budget),
});

export const toView = (budget: Budget, target: Pick<BudgetTarget, 'category' | 'subCategory'>): BudgetView => ({
  ...termsOf(budget),
  category: target.category,
  subCategory: target.subCategory,
});

export const isSubCategoryRow = (row: BudgetTargetRow): boolean => row.nodeParentId !== null;

export const resolveTargetNames = (
  row: BudgetTargetRow,
  locale: Locale,
): { category: string; subCategory?: string } => {
  const isSubCategory = isSubCategoryRow(row);
  const nodeName = localizeCategoryName(row.nodeName, row.nodeNames, locale) ?? row.nodeName;
  return {
    category: isSubCategory
      ? (localizeCategoryName(row.parentName, row.parentNames, locale) ?? row.parentName!)
      : nodeName,
    subCategory: isSubCategory ? nodeName : undefined,
  };
};

const isNotAfter = (start: YearMonth | undefined, end: YearMonth | undefined): boolean =>
  start === undefined || end === undefined || start <= end;

const overlaps = (a: MonthSpan, b: MonthSpan): boolean =>
  isNotAfter(a.startMonth, b.endMonth) && isNotAfter(b.startMonth, a.endMonth);

const covers = (span: MonthSpan, month: YearMonth): boolean => overlaps(span, { startMonth: month, endMonth: month });

const startsBefore = ({ startMonth }: MonthSpan, month: YearMonth): boolean =>
  startMonth === undefined || startMonth < month;

const hasSameMonths = (a: MonthSpan, b: MonthSpan): boolean =>
  a.startMonth === b.startMonth && a.endMonth === b.endMonth;

export const statusIn = (span: MonthSpan, month: YearMonth): BudgetMonthStatus => {
  if (covers(span, month)) return BudgetMonthStatus.enum.active;
  return startsBefore(span, month) ? BudgetMonthStatus.enum.ended : BudgetMonthStatus.enum.upcoming;
};

export const pickForMonth = (rows: readonly BudgetViewInput[], month: YearMonth): BudgetViewInput[] =>
  R.pipe(
    rows,
    R.filter((row) => covers(row, month)),
    R.groupBy((row) => `${row.targetId}|${row.currency}|${row.period}`),
    R.values(),
    R.map((group) =>
      R.firstBy(
        group,
        [(row) => (row.kind === BudgetKind.enum.temporary ? 0 : 1), 'asc'],
        [(row) => row.startMonth ?? '', 'desc'],
        [(row) => (row.endMonth === undefined ? 1 : 0), 'asc'],
        [(row) => row.endMonth ?? '', 'asc'],
      ),
    ),
  );

export const toPersist = ({ checked, updated, inserted }: BudgetChange): Persistable[] => [
  ...checked.map(({ id, version }) => persistence.check({ entity: BUDGET_ENTITY_TAG, id, version })),
  ...updated.map((model) => persistence.update({ entity: BUDGET_ENTITY_TAG, model })),
  ...inserted.map((model) => persistence.insert({ entity: BUDGET_ENTITY_TAG, model })),
];

const duplicateOf = (
  { target }: Pick<BudgetUpdateFacts, 'target'>,
  { currency, period }: Budget,
  colliding: Budget,
): BudgetError => budgetErrors.duplicate(target, currency, period, colliding);

const buildBudget = ({ id, target, input, startMonth }: NewBudgetFacts): Budget => ({
  id,
  categoryId: target.id,
  currency: input.currency,
  limit: input.limit,
  period: input.period,
  kind: input.endMonth === undefined ? BudgetKind.enum.ongoing : BudgetKind.enum.temporary,
  ...spanOf({ startMonth, endMonth: input.endMonth }),
});

const planTemporary = (
  facts: NewBudgetFacts,
  budget: Budget,
  same: readonly BudgetEntity[],
): Result<BudgetChange, BudgetError> => {
  const twin = same.find((sibling) => hasSameMonths(sibling, budget));
  return twin
    ? err(duplicateOf(facts, budget, twin))
    : ok({ checked: same, updated: [], inserted: [budget], answer: budget });
};

const planOngoing = (
  facts: NewBudgetFacts,
  budget: Budget,
  same: readonly BudgetEntity[],
): Result<BudgetChange, BudgetError> => {
  const { startMonth } = facts;
  const blocking = same.find((sibling) => !startsBefore(sibling, startMonth) && overlaps(sibling, budget));
  if (blocking) return err(duplicateOf(facts, budget, blocking));
  const [running, checked] = R.partition(same, (sibling) => covers(sibling, startMonth));
  const updated = running.map((sibling) => ({ ...sibling, endMonth: previousMonth(startMonth) }));
  const twin = running.find(({ id, startMonth: start }) =>
    [...checked, ...updated].some(
      (other) => other.id !== id && hasSameMonths(other, { startMonth: start, endMonth: previousMonth(startMonth) }),
    ),
  );
  if (twin) return err(duplicateOf(facts, budget, twin));
  return ok({ checked, updated, inserted: [budget], answer: budget });
};

export const planCreate = (facts: NewBudgetFacts): Result<BudgetChange, BudgetError> => {
  const budget = buildBudget(facts);
  if (!isNotAfter(budget.startMonth, budget.endMonth)) return err(budgetErrors.endBeforeStart);
  const same = facts.siblings.filter((sibling) => sibling.kind === budget.kind);
  const plan = budget.kind === BudgetKind.enum.temporary ? planTemporary : planOngoing;
  return plan(facts, budget, same);
};

const applyTerms = ({ existing, input }: BudgetUpdateFacts): BudgetEntity => ({
  ...R.omit(existing, ['startMonth', 'endMonth']),
  period: input.period ?? existing.period,
  ...spanOf({
    startMonth: input.startMonth ?? existing.startMonth,
    endMonth: input.endMonth === null ? undefined : (input.endMonth ?? existing.endMonth),
  }),
});

const restatesLimit = ({ existing, input }: BudgetUpdateFacts, moved: BudgetEntity): boolean =>
  input.limit === existing.limit && input.fromMonth === undefined && !hasSameMonths(moved, existing);

const refusalOf = (facts: BudgetUpdateFacts, moved: BudgetEntity): BudgetError | undefined => {
  const { input, fromMonth } = facts;
  const { kind, startMonth, endMonth } = moved;
  if (kind === BudgetKind.enum.temporary && endMonth === undefined) return budgetErrors.temporaryNeedsEnd;
  if (!isNotAfter(startMonth, endMonth)) return budgetErrors.endBeforeStart;
  if (input.limit === undefined) {
    return input.fromMonth === undefined ? undefined : budgetErrors.fromMonthWithoutLimit;
  }
  if (restatesLimit(facts, moved)) return undefined;
  return endMonth !== undefined && fromMonth > endMonth ? budgetErrors.endsBefore(endMonth) : undefined;
};

const applyLimit = (
  { existing, input, fromMonth, newId }: BudgetUpdateFacts,
  moved: BudgetEntity,
): Pick<BudgetChange, 'updated' | 'inserted' | 'answer'> => {
  const limit = input.limit ?? existing.limit;
  if (limit === existing.limit || !startsBefore(moved, fromMonth)) {
    const changed = { ...moved, limit };
    return { updated: R.isDeepEqual(changed, existing) ? [] : [changed], inserted: [], answer: changed };
  }
  const later = { ...R.omit(moved, ['version']), id: newId, limit, startMonth: fromMonth };
  return { updated: [{ ...moved, endMonth: previousMonth(fromMonth) }], inserted: [later], answer: later };
};

const startsWithin = (span: MonthSpan, { startMonth }: MonthSpan): boolean =>
  startMonth === undefined || !startsBefore(span, startMonth);

const endsWithin = ({ endMonth }: MonthSpan, limits: MonthSpan): boolean =>
  limits.endMonth === undefined || (endMonth !== undefined && endMonth <= limits.endMonth);

const addsSharedMonths = (row: MonthSpan, existing: MonthSpan, sibling: MonthSpan): boolean => {
  const startsShared = startsWithin(row, existing) || startsWithin(sibling, existing);
  const endsShared = endsWithin(row, existing) || endsWithin(sibling, existing);
  return overlaps(row, sibling) && !(startsShared && endsShared);
};

const swapsPriority = (row: Budget, existing: Budget, sibling: Budget): boolean =>
  row.id === existing.id &&
  row.startMonth === existing.startMonth &&
  sibling.startMonth === existing.startMonth &&
  endsWithin(row, sibling) !== endsWithin(existing, sibling);

const collides = (row: Budget, existing: Budget, sibling: Budget): boolean =>
  hasSameMonths(row, sibling) ||
  swapsPriority(row, existing, sibling) ||
  (row.kind === BudgetKind.enum.ongoing && addsSharedMonths(row, existing, sibling));

export const planUpdate = (facts: BudgetUpdateFacts): Result<BudgetChange, BudgetError> => {
  const moved = applyTerms(facts);
  const refusal = refusalOf(facts, moved);
  if (refusal) return err(refusal);
  const change = applyLimit(facts, moved);
  const rows = [...change.updated, ...change.inserted];
  if (rows.length === 0) return ok({ ...change, checked: [] });
  const { existing } = facts;
  const others = facts.siblings.filter((sibling) => sibling.id !== existing.id && sibling.kind === existing.kind);
  const colliding = others.find((sibling) => rows.some((row) => collides(row, existing, sibling)));
  if (colliding) return err(duplicateOf(facts, existing, colliding));
  return ok({ ...change, checked: others });
};

export const rowToView = (row: BudgetViewInput, locale: Locale): BudgetView => ({
  ...termsOf(row),
  ...resolveTargetNames(row, locale),
});

export const rowsToListItems = (
  rows: readonly BudgetViewInput[],
  locale: Locale,
  thisMonth: YearMonth,
): BudgetListItem[] =>
  R.pipe(
    rows,
    R.map((row) => ({ ...rowToView(row, locale), status: statusIn(row, thisMonth) })),
    R.sortBy(
      [(v) => v.category, 'asc'],
      [(v) => v.subCategory ?? '', 'asc'],
      [(v) => v.currency, 'asc'],
      [(v) => v.startMonth ?? '', 'asc'],
    ),
  );

export const unendedTargets = (
  rows: readonly BudgetViewInput[],
  thisMonth: YearMonth,
  locale: Locale,
): Array<{ category: string; currency: CurrencyCode }> =>
  R.pipe(
    rows,
    R.filter((row) => statusIn(row, thisMonth) !== BudgetMonthStatus.enum.ended),
    R.map((row) => ({ category: resolveTargetNames(row, locale).category, currency: row.currency })),
  );

export const matchesTarget = (spend: SpendCategoryKey, isSubCategory: boolean, targetId: string): boolean =>
  isSubCategory ? spend.subCategoryId === targetId : spend.categoryId === targetId;

const sumMatchedSpend = (
  spend: readonly CategorySpend[],
  row: BudgetViewInput,
): { effective: number; pending: number } => {
  const isSubCategory = isSubCategoryRow(row);
  const matched = R.filter(spend, (s) => s.currency === row.currency && matchesTarget(s, isSubCategory, row.targetId));
  return { effective: R.sumBy(matched, (s) => s.effective), pending: R.sumBy(matched, (s) => s.pending) };
};

const rowToStatusEntry = (row: BudgetViewInput, spend: readonly CategorySpend[], locale: Locale): BudgetStatusEntry => {
  const matched = sumMatchedSpend(spend, row);
  return {
    ...termsOf(row),
    spentEffective: matched.effective,
    spentPending: matched.pending,
    ...resolveTargetNames(row, locale),
  };
};

const toMeasure = (amount: number, limit: number): BudgetMeasure => ({ amount, pct: amount / limit });

const toStatusLine = (entry: BudgetStatusEntry): BudgetStatusLine => {
  const committedAmount = entry.spentEffective + entry.spentPending;
  return {
    ...termsOf(entry),
    subCategory: entry.subCategory,
    effective: toMeasure(entry.spentEffective, entry.limit),
    committed: toMeasure(committedAmount, entry.limit),
    pending: toMeasure(entry.spentPending, entry.limit),
    remaining: entry.limit - committedAmount,
  };
};

export const budgetedCommittedByCurrency = (
  budgets: readonly BudgetViewInput[],
  spend: readonly CategorySpend[],
): CurrencyAmount[] =>
  R.pipe(
    spend,
    R.filter((s) =>
      budgets.some((b) => b.currency === s.currency && matchesTarget(s, isSubCategoryRow(b), b.targetId)),
    ),
    R.groupBy((s) => s.currency),
    R.entries(),
    R.map(([currency, rows]): CurrencyAmount => ({
      currency: currency as CurrencyCode,
      amount: R.sumBy(rows, (s) => s.effective + s.pending),
    })),
  );

export const groupStatusByCategory = (
  budgets: readonly BudgetViewInput[],
  spend: readonly CategorySpend[],
  locale: Locale,
): BudgetStatusGroup[] =>
  R.pipe(
    budgets,
    R.map((row) => rowToStatusEntry(row, spend, locale)),
    R.groupBy((e) => e.category),
    R.entries(),
    R.map(([category, categoryEntries]): BudgetStatusGroup => {
      const lines: BudgetStatusLine[] = R.map(categoryEntries, toStatusLine);
      return {
        category,
        lines: R.sortBy(lines, [(l) => l.subCategory ?? '', 'asc'], [(l) => l.currency, 'asc']),
      };
    }),
    R.sortBy((group) => group.category),
  );
