import {
  BUDGET_ENTITY_TAG,
  BudgetEntitySchema,
  BudgetSchema,
  NO_END_MONTH,
  SINCE_ALWAYS_MONTH,
  type Budget,
  type BudgetEntity,
} from '../models/budget.js';
import * as persistence from '../logic/persistence.js';
import { fromStoredMonths, type BudgetRow } from '../wire/db/budgets.js';

const rowToFields = (row: BudgetRow) => ({
  id: row.id,
  categoryId: row.categoryId,
  currency: row.currency,
  limit: row.limitAmount,
  period: row.period,
  kind: row.kind,
  ...fromStoredMonths(row.startMonth, row.endMonth),
});

export const dbToModel = (row: BudgetRow): Budget => BudgetSchema.parse(rowToFields(row));

/** Read variant carrying `version` — for the flows that build a version-guarded `Persistable`. */
export const dbToEntity = (row: BudgetRow): BudgetEntity =>
  BudgetEntitySchema.parse({ ...rowToFields(row), version: row.version });

/** Entity → row for the versioned unit of work: `limit` → `limitAmount`, an absent month → its sentinel. */
export const modelToDb = (entity: BudgetEntity): BudgetRow => ({
  id: entity.id,
  categoryId: entity.categoryId,
  currency: entity.currency,
  limitAmount: entity.limit,
  period: entity.period,
  kind: entity.kind,
  startMonth: entity.startMonth ?? SINCE_ALWAYS_MONTH,
  endMonth: entity.endMonth ?? NO_END_MONTH,
  version: entity.version,
});

export const { persistableToDb, outcomeToDb } = persistence.entityDbAdapter(BUDGET_ENTITY_TAG, modelToDb);
