import { errAsync, ok, safeTry, type ResultAsync } from 'neverthrow';
import * as R from 'remeda';
import type { AppError } from '../common/errors.js';
import { guard, okOr } from '../common/result.js';
import { localizeCategoryName } from '../logic/category.js';
import {
  budgetedCommittedByCurrency,
  pickForMonth,
  groupStatusByCategory,
  hasCategory,
  hasExactlyOneTarget,
  hasSubCategory,
  isExpenseEligible,
  planCreate,
  planUpdate,
  rowsToListItems,
  toView,
} from '../logic/budget.js';
import { consolidateInCurrency } from '../logic/currency-rate.js';
import { decimalsLookup } from '../logic/money.js';
import { periodRange, toYearMonth, yearMonthOf } from '../logic/period.js';
import * as persistence from '../logic/persistence.js';
import type { Period } from '../models/date.js';
import { DeleteTarget } from '../models/deletion.js';
import { previewOrDelete } from './deletion.js';
import {
  budgetErrors,
  BUDGET_ENTITY_TAG,
  type BudgetChange,
  type BudgetListItem,
  type BudgetTarget,
  type BudgetView,
  type CreateBudget,
  type UpdateBudget,
  type BudgetDeletion,
  type DeleteBudgetInput,
} from '../models/budget.js';
import { notFound } from '../models/error.js';
import type { Locale } from '../models/locale.js';
import type { CurrencyCode } from '../models/money.js';
import type { FlowOutcome, Persistable } from '@rfc0/effect-runner';
import type { BudgetStatusOut } from '../wire/out/budgets.js';
import type { Deps } from './deps.js';
import { resolveCategoryRef, resolveSubCategoryRef } from './resolve.js';

const resolveBudgetTarget = (
  deps: Deps,
  input: { category?: string; subCategory?: string },
): ResultAsync<BudgetTarget, AppError> =>
  R.conditional(
    input,
    [
      hasSubCategory,
      (i) =>
        resolveSubCategoryRef(deps, i.subCategory).map((sub) => ({
          id: sub.id,
          category: sub.parentName,
          subCategory: sub.name,
          kind: sub.kind,
        })),
    ],
    [
      hasCategory,
      (i) => resolveCategoryRef(deps, i.category).map((cat) => ({ id: cat.id, category: cat.name, kind: cat.kind })),
    ],
    () => errAsync<BudgetTarget, AppError>(budgetErrors.targetRequired),
  );

const describeCategoryTarget = (
  deps: Deps,
  categoryId: string,
  locale: Locale,
): ResultAsync<Pick<BudgetTarget, 'category' | 'subCategory'>, AppError> =>
  safeTry(async function* () {
    const categories = await deps.categories.list();
    const category = R.find(categories, (c) => c.id === categoryId);
    if (category) return ok({ category: localizeCategoryName(category.name, category.names, locale) ?? category.name });

    const subCategories = await deps.subCategories.list();
    const subCategory = yield* okOr(
      R.find(subCategories, (s) => s.id === categoryId),
      notFound('category', categoryId, []),
    );
    return ok({ category: subCategory.parentName, subCategory: subCategory.name });
  });

const toPersist = ({ checked, updated, inserted }: BudgetChange): Persistable[] => [
  ...checked.map(({ id, version }) => persistence.check({ entity: BUDGET_ENTITY_TAG, id, version })),
  ...updated.map((model) => persistence.update({ entity: BUDGET_ENTITY_TAG, model })),
  ...inserted.map((model) => persistence.insert({ entity: BUDGET_ENTITY_TAG, model })),
];

export const createBudget = (deps: Deps, input: CreateBudget): ResultAsync<FlowOutcome<BudgetView>, AppError> =>
  safeTry(async function* () {
    yield* guard(hasExactlyOneTarget(input), budgetErrors.targetRequired);
    const target = yield* resolveBudgetTarget(deps, input);
    yield* guard(
      isExpenseEligible(target.kind),
      budgetErrors.notExpenseCategory(target.subCategory ?? target.category),
    );

    const change = yield* planCreate({
      id: deps.newId(),
      categoryId: target.id,
      input,
      target,
      startMonth: input.startMonth ?? toYearMonth(deps.clock()),
      siblings: await deps.budgets.listByTarget(target.id, input.currency, input.period),
    });
    return ok({ persist: toPersist(change), response: toView(change.answer, target) });
  });

export const updateBudget = (deps: Deps, input: UpdateBudget): ResultAsync<FlowOutcome<BudgetView>, AppError> =>
  safeTry(async function* () {
    const existing = yield* okOr(await deps.budgets.findById(input.id), notFound('budget', input.id, []));
    const target = yield* describeCategoryTarget(deps, existing.categoryId, await deps.locale());
    const { categoryId, currency } = existing;
    const change = yield* planUpdate({
      existing,
      input,
      target,
      fromMonth: input.fromMonth ?? toYearMonth(deps.clock()),
      newId: deps.newId(),
      siblings: await deps.budgets.listByTarget(categoryId, currency, input.period ?? existing.period),
    });
    return ok({ persist: toPersist(change), response: toView(change.answer, target) });
  });

export const deleteBudget = (
  deps: Deps,
  input: DeleteBudgetInput,
): ResultAsync<FlowOutcome<BudgetDeletion>, AppError> =>
  safeTry(async function* () {
    const existing = await deps.budgets.findById(input.id);
    if (!existing) return ok({ persist: [], response: { deleted: false } });

    const target = yield* describeCategoryTarget(deps, existing.categoryId, await deps.locale());
    const deletion = yield* previewOrDelete(deps, {
      subject: { target: DeleteTarget.enum.budget, id: existing.id, version: existing.version },
      entity: BUDGET_ENTITY_TAG,
      confirmation: input.confirmation,
      wouldDelete: toView(existing, target),
      removal: {
        persist: [persistence.remove({ entity: BUDGET_ENTITY_TAG, id: existing.id, version: existing.version })],
        response: { deleted: true },
      },
    });
    return ok(deletion);
  });

export const listBudgets = async (deps: Deps): Promise<BudgetListItem[]> =>
  R.pipe(await Promise.all([deps.budgets.list(), deps.locale()] as const), ([rows, locale]) =>
    rowsToListItems(rows, locale, toYearMonth(deps.clock())),
  );

export const getBudgetStatus = async (
  deps: Deps,
  periodInput: Period,
  displayCurrency?: CurrencyCode,
): Promise<BudgetStatusOut> => {
  const period: Period = { month: periodInput.month, year: periodInput.year };
  const { from, to } = periodRange(period);
  const [rows, spend, locale] = await Promise.all([
    deps.budgets.list(),
    deps.transactions.spendByCategory(from, to),
    deps.locale(),
  ] as const);
  const budgets = pickForMonth(rows, yearMonthOf(period));
  const categories = groupStatusByCategory(budgets, spend, locale);
  if (!displayCurrency) return { period, categories };

  const [rates, currencies] = await Promise.all([deps.currencyRates.list(), deps.currencies.list()]);
  const decimalsFor = decimalsLookup(currencies);
  const amounts = budgetedCommittedByCurrency(budgets, spend);
  const converted = consolidateInCurrency(
    amounts,
    displayCurrency,
    rates,
    deps.clock(),
    deps.rateStaleness,
    decimalsFor(displayCurrency),
  );
  return { period, categories, converted: { displayCurrency, ...converted } };
};
