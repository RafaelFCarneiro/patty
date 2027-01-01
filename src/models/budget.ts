import { z } from 'zod';
import { ConfirmationValue, type Deletion } from './deletion.js';
import { SUB_CATEGORY_DESCRIPTION, type CategoryKind } from './category.js';
import { Id } from './id.js';
import { CurrencyCode } from './money.js';
import { InputYearMonth, YearMonth } from './date.js';
import { withPersistenceMeta } from '@rfc0/effect-runner';
import { validationWithRemedy, type NotFound, type ValidationError } from './error.js';
import { Remedy } from './remedy.js';

export const BudgetPeriod = z.enum(['monthly']);
export type BudgetPeriod = z.infer<typeof BudgetPeriod>;

export const BudgetKind = z.enum(['ongoing', 'temporary']);
export type BudgetKind = z.infer<typeof BudgetKind>;

// What the NOT NULL month columns hold for "since always" and "no end": neither is a month, and they sort before and
// after every month. Models, answers and pages leave the field out instead.
export const SINCE_ALWAYS_MONTH = '0000-00';
export const NO_END_MONTH = '9999-99';

export const BudgetMonthStatus = z.enum(['upcoming', 'active', 'ended']);
export type BudgetMonthStatus = z.infer<typeof BudgetMonthStatus>;

// Entity tag for this aggregate's `Persistable`s.
export const BUDGET_ENTITY_TAG = 'budget';

/** `limit` is this module's own vocabulary for the `limit_amount` column — `adapters/budgets.ts`
 *  maps the rename. */
export const BudgetSchema = z.object({
  id: Id.describe('Unique budget identifier'),
  categoryId: Id.describe("The budgeted node's id — a top-level category or sub-category (categories.id)"),
  currency: CurrencyCode.describe(
    'Currency this limit is denominated in; spend is measured same-currency only (no implicit conversion)',
  ),
  limit: z.number().positive().describe('Spending limit for the period, full units of currency'),
  period: BudgetPeriod.describe('How often the limit applies; monthly is the only period for now'),
  kind: BudgetKind.describe('temporary: created with an end month; wins over ongoing in a month both cover'),
  startMonth: YearMonth.optional().describe('First month it applies (YYYY-MM); absent: since always'),
  endMonth: YearMonth.optional().describe('Last month it applies (YYYY-MM); absent: no end'),
});
export type Budget = z.infer<typeof BudgetSchema>;

// `Budget` plus the optimistic-concurrency `version` token. Never sent over the wire.
export const BudgetEntitySchema = withPersistenceMeta(BudgetSchema);
export type BudgetEntity = z.infer<typeof BudgetEntitySchema>;

/** Read projection actually returned to callers — `category`/`subCategory` display names instead
 *  of the internal `categoryId` FK, mirroring `RecurringRuleView` (models/recurring.ts). */
export const BudgetViewSchema = BudgetSchema.omit({ categoryId: true }).extend({
  category: z.string().min(1).describe("Top-level category name — the sub-category's parent, when set"),
  subCategory: z
    .string()
    .min(1)
    .optional()
    .describe('Sub-category name, present only when this budget targets a sub-category rather than its parent'),
});
export type BudgetView = z.infer<typeof BudgetViewSchema>;

export const BudgetListItemSchema = BudgetViewSchema.extend({
  status: BudgetMonthStatus.describe('Whether it applies this month, later or no longer'),
});
export type BudgetListItem = z.infer<typeof BudgetListItemSchema>;

/** A resolved budgeted node — enough to guard eligibility and build a `BudgetView`; never persisted itself. */
export type BudgetTarget = { id: string; category: string; subCategory?: string; kind: CategoryKind };

/** The budgeted node's raw name material, unresolved to a display string, plus its own id
 *  (`targetId`, == the owning budget's `categoryId`) for `logic/budget.ts` to match against spend
 *  itself (ADR-028). */
export type BudgetTargetRow = {
  targetId: string;
  nodeName: string;
  nodeNames: Record<string, string> | null;
  nodeParentId: string | null;
  parentName: string | null;
  parentNames: Record<string, string> | null;
};

export type BudgetViewInput = Pick<
  Budget,
  'id' | 'currency' | 'limit' | 'period' | 'kind' | 'startMonth' | 'endMonth'
> &
  BudgetTargetRow;

export type MonthSpan = Pick<Budget, 'startMonth' | 'endMonth'>;

export type NewBudgetFacts = {
  id: string;
  input: CreateBudget;
  target: Pick<BudgetTarget, 'id' | 'category' | 'subCategory'>;
  startMonth: YearMonth;
  siblings: readonly BudgetEntity[];
};

export type BudgetUpdateFacts = {
  existing: BudgetEntity;
  input: UpdateBudget;
  target: Pick<BudgetTarget, 'category' | 'subCategory'>;
  fromMonth: YearMonth;
  newId: string;
  siblings: readonly BudgetEntity[];
};

export type BudgetChange = {
  checked: readonly BudgetEntity[];
  updated: readonly BudgetEntity[];
  inserted: readonly Budget[];
  answer: Budget;
};

// `.describe()` is domain information. Defaults split by intent: integrity defaults live here
// (`period` is required — a real value the domain always needs); quality-of-life convenience
// defaults live at the wire boundary (`wire/in/budgets.ts` defaults `period` to `monthly`),
// mirroring `models/category.ts`'s `CreateCategorySchema`/`wire/in/categories.ts` split.
export const CreateBudgetSchema = z.object({
  category: z
    .string()
    .min(1)
    .optional()
    .describe('Category name or id to budget — provide exactly one of category/subCategory'),
  subCategory: z
    .string()
    .min(1)
    .optional()
    .describe(`${SUB_CATEGORY_DESCRIPTION} — provide exactly one of category/subCategory`),
  currency: CurrencyCode.describe('Currency this limit is denominated in and measured against'),
  limit: z.number().positive().describe('Spending limit for the period, full units of currency'),
  period: BudgetPeriod.describe('How often the limit applies'),
  startMonth: InputYearMonth.optional().describe('First month, YYYY-MM (default: this month)'),
  endMonth: InputYearMonth.optional().describe('Last month, YYYY-MM; omit for no end'),
});
export type CreateBudget = z.infer<typeof CreateBudgetSchema>;

export const UpdateBudgetSchema = z.object({
  id: Id.describe('Budget id, from create_budget or list_budgets'),
  limit: z.number().positive().optional().describe('New spending limit'),
  fromMonth: InputYearMonth.optional().describe('Month the new limit starts, YYYY-MM (default: this month)'),
  period: BudgetPeriod.optional().describe('New period'),
  startMonth: InputYearMonth.optional().describe('New first month, YYYY-MM'),
  endMonth: InputYearMonth.nullable()
    .optional()
    .describe('New last month, YYYY-MM; null removes the end (ongoing only)'),
});
export type UpdateBudget = z.infer<typeof UpdateBudgetSchema>;

/** The flat, ungrouped shape a budget row correlates to once matched against its own spend —
 *  `groupStatusByCategory` reshapes it into the grouped-by-category response. */
export const BudgetStatusEntrySchema = BudgetViewSchema.extend({
  spentEffective: z
    .number()
    .describe('Sum of effective (cleared), expense-only, same-currency spend against this target in the period'),
  spentPending: z
    .number()
    .describe('Sum of pending (not yet cleared), expense-only, same-currency spend against this target in the period'),
});
export type BudgetStatusEntry = z.infer<typeof BudgetStatusEntrySchema>;

/** One measure's reading against a budget's limit. Over-budget is reported as-is — `pct` is never
 *  clamped or flagged as an error. */
export const BudgetMeasureSchema = z.object({
  amount: z.number().describe("This measure's spend amount"),
  pct: z.number().describe('amount / limit; exceeds 1 when over budget'),
});
export type BudgetMeasure = z.infer<typeof BudgetMeasureSchema>;

/** One budget's status within its category group — `category` is lifted to the group itself
 *  (`BudgetStatusGroupSchema`), so a line only needs `subCategory` to distinguish a sub-category's
 *  own line from its parent category's. `remaining` stays a single top-level number, reported
 *  against `committed` (the planning-relevant headroom) rather than per-measure. */
export const BudgetStatusLineSchema = BudgetStatusEntrySchema.omit({
  category: true,
  spentEffective: true,
  spentPending: true,
}).extend({
  effective: BudgetMeasureSchema.describe('Cleared spend (status = effective) against the limit'),
  committed: BudgetMeasureSchema.describe(
    'Cleared + pending spend (status IN (effective, pending)) against the limit — the earmark-aware measure',
  ),
  pending: BudgetMeasureSchema.describe('committed - effective, surfaced for convenience'),
  remaining: z.number().describe('limit - committed.amount; negative when over budget'),
});
export type BudgetStatusLine = z.infer<typeof BudgetStatusLineSchema>;

/** One coherent unit per category (Feature Design 015's "no cross-currency total" decision): every
 *  budget targeting this category or one of its sub-categories, as per-currency/per-target lines —
 *  never summed across currencies or across category/sub-category. */
export const BudgetStatusGroupSchema = z.object({
  category: z.string().min(1).describe('Top-level category name'),
  lines: z
    .array(BudgetStatusLineSchema)
    .min(1)
    .describe("This category's own budget (if any) and/or each of its sub-categories' own budgets"),
});
export type BudgetStatusGroup = z.infer<typeof BudgetStatusGroupSchema>;

export type BudgetError =
  | NotFound<'budget'>
  | ValidationError
  | { code: 'not_expense_category'; category: string }
  | ({
      code: 'duplicate_budget';
      category: string;
      subCategory?: string;
      currency: CurrencyCode;
      period: BudgetPeriod;
    } & Pick<Budget, 'id' | 'startMonth' | 'endMonth'>);

const validation = (issue: string): BudgetError => ({ code: 'validation', issues: [issue] });

export const budgetErrors = {
  targetRequired: validation('exactly one of category or subCategory is required'),
  endBeforeStart: validation('endMonth must not be before startMonth'),
  fromMonthWithoutLimit: validation('fromMonth says when a new limit starts: give the limit too'),
  temporaryNeedsEnd: validationWithRemedy(
    'a budget created with an end month keeps one: for a limit with no end, create a budget without endMonth',
    Remedy.enum.create_budget,
  ),
  endsBefore: (endMonth: YearMonth): BudgetError =>
    validation(
      `this budget ends in ${endMonth}, so a new limit cannot start after it; another budget may cover the later months`,
    ),
  notExpenseCategory: (category: string): BudgetError => ({ code: 'not_expense_category', category }),
  duplicate: (
    target: { category: string; subCategory?: string },
    currency: CurrencyCode,
    period: BudgetPeriod,
    { id, startMonth, endMonth }: Pick<Budget, 'id' | 'startMonth' | 'endMonth'>,
  ): BudgetError => ({
    code: 'duplicate_budget',
    category: target.category,
    subCategory: target.subCategory,
    currency,
    period,
    id,
    ...(startMonth !== undefined && { startMonth }),
    ...(endMonth !== undefined && { endMonth }),
  }),
};

export type BudgetTargetFields = { category?: string; subCategory?: string };

export type SpendCategoryKey = { categoryId: string; subCategoryId: string | null };

export const DeleteBudgetInputSchema = z.strictObject({
  id: z.string().min(1).describe('Budget id'),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteBudgetInput = z.infer<typeof DeleteBudgetInputSchema>;
export const DeleteBudgetResultSchema = z.object({
  deleted: z.boolean().describe('False when there was no budget with this id'),
});
export type BudgetDeletion = Deletion<BudgetView, z.infer<typeof DeleteBudgetResultSchema>>;
