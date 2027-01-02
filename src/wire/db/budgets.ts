import { z } from 'zod';
import type { budgets } from '../../diplomat/db/schema.js';
import { BudgetKind, BudgetPeriod, NO_END_MONTH, SINCE_ALWAYS_MONTH } from '../../models/budget.js';
import { YearMonth } from '../../models/date.js';
import { CurrencyCode } from '../../models/money.js';
import { parseCategoryNames } from './categories.js';
import type { WithoutOwner } from './tenancy.js';

// Budget row from a Drizzle select — derived from schema.ts (single source of truth).
export type BudgetRow = WithoutOwner<typeof budgets.$inferSelect>;

export const fromStoredMonths = (startMonth: string, endMonth: string) => ({
  ...(startMonth !== SINCE_ALWAYS_MONTH && { startMonth }),
  ...(endMonth !== NO_END_MONTH && { endMonth }),
});

/** Shared shape of the budget-with-target self-join row (`diplomat/db/repos/budgets.ts`) — stays a
 *  hand schema like `SubCategoryRowSchema` (`wire/db/categories.ts`) until the raw reads are
 *  unified under drizzle-orm/zod. `node_parent_id` null means the budgeted node is itself a
 *  top-level category; set means it's a sub-category, with `parent_name`/`parent_names`
 *  describing its parent. `target_id` (`node.id`, == `b.category_id`) is for `logic/budget.ts` to
 *  match this row against spend itself (ADR-028). */
const budgetTargetRowShape = {
  id: z.string(),
  currency: CurrencyCode,
  limit_amount: z.number(),
  period: BudgetPeriod,
  kind: BudgetKind,
  start_month: z.union([YearMonth, z.literal(SINCE_ALWAYS_MONTH)]),
  end_month: z.union([YearMonth, z.literal(NO_END_MONTH)]),
  target_id: z.string(),
  node_name: z.string(),
  node_names: z.string().nullable().default(null),
  node_parent_id: z.string().nullable(),
  parent_name: z.string().nullable(),
  parent_names: z.string().nullable().default(null),
};

const shapeTargetRow = <T extends Record<string, unknown>>({
  limit_amount,
  start_month,
  end_month,
  target_id,
  node_name,
  node_names,
  node_parent_id,
  parent_name,
  parent_names,
  ...rest
}: T & {
  limit_amount: number;
  start_month: string;
  end_month: string;
  target_id: string;
  node_name: string;
  node_names: string | null;
  node_parent_id: string | null;
  parent_name: string | null;
  parent_names: string | null;
}) => ({
  ...rest,
  limit: limit_amount,
  ...fromStoredMonths(start_month, end_month),
  targetId: target_id,
  nodeName: node_name,
  nodeNames: parseCategoryNames(node_names),
  nodeParentId: node_parent_id,
  parentName: parent_name,
  parentNames: parseCategoryNames(parent_names),
});

export const BudgetViewRowSchema = z.object({ ...budgetTargetRowShape, version: z.number() }).transform(shapeTargetRow);
export type BudgetViewRow = z.output<typeof BudgetViewRowSchema>;
