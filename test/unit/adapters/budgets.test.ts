import { describe, expect, it } from 'vitest';
import {
  BUDGET_ENTITY_TAG,
  BudgetKind,
  BudgetPeriod,
  NO_END_MONTH,
  SINCE_ALWAYS_MONTH,
  type BudgetEntity,
} from '../../../src/models/budget.js';
import { CurrencyCode } from '../../../src/models/money.js';
import { INITIAL_VERSION, PersistOp, type Persistable } from '@rfc0/effect-runner';
import { BudgetViewRowSchema, type BudgetRow } from '../../../src/wire/db/budgets.js';
import * as budgetAdapters from '../../../src/adapters/budgets.js';

const row: BudgetRow = {
  id: 'budget-1',
  categoryId: 'cat-food',
  currency: CurrencyCode.enum.BRL,
  limitAmount: 500,
  period: BudgetPeriod.enum.monthly,
  kind: BudgetKind.enum.ongoing,
  startMonth: '0000-00',
  endMonth: '9999-99',
  version: 3,
};

describe('dbToModel', () => {
  it('maps a db row to the Budget model, renaming limitAmount to limit', () => {
    expect(budgetAdapters.dbToModel(row)).toEqual({
      id: 'budget-1',
      categoryId: 'cat-food',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
    });
  });
});

describe('dbToEntity', () => {
  it('carries version onto the read model (ADR-021)', () => {
    expect(budgetAdapters.dbToEntity(row)).toEqual({
      id: 'budget-1',
      categoryId: 'cat-food',
      currency: CurrencyCode.enum.BRL,
      limit: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
      version: 3,
    });
  });
});

const entity: BudgetEntity = {
  id: 'budget-1',
  categoryId: 'cat-food',
  currency: CurrencyCode.enum.BRL,
  limit: 500,
  period: BudgetPeriod.enum.monthly,
  kind: BudgetKind.enum.ongoing,
  version: 3,
};

describe('modelToDb', () => {
  it('renames limit to limitAmount, passing the rest through', () => {
    expect(budgetAdapters.modelToDb(entity)).toEqual({
      id: 'budget-1',
      categoryId: 'cat-food',
      currency: CurrencyCode.enum.BRL,
      limitAmount: 500,
      period: BudgetPeriod.enum.monthly,
      kind: BudgetKind.enum.ongoing,
      startMonth: '0000-00',
      endMonth: '9999-99',
      version: 3,
    });
  });
});

describe('month columns', () => {
  it('turns the stored sentinels into absent months and back', () => {
    const model = budgetAdapters.dbToModel(row);
    expect(model).not.toHaveProperty('startMonth');
    expect(model).not.toHaveProperty('endMonth');
    expect(budgetAdapters.modelToDb({ ...model, version: 3 })).toEqual(row);
  });

  it('keeps real months both ways', () => {
    const stored: BudgetRow = { ...row, kind: BudgetKind.enum.temporary, startMonth: '2026-12', endMonth: '2027-01' };
    const model = budgetAdapters.dbToEntity(stored);
    expect(model).toMatchObject({ kind: BudgetKind.enum.temporary, startMonth: '2026-12', endMonth: '2027-01' });
    expect(budgetAdapters.modelToDb(model)).toEqual(stored);
  });
});

describe('BudgetViewRowSchema', () => {
  const read = {
    id: 'budget-1',
    currency: CurrencyCode.enum.BRL,
    limit_amount: 500,
    period: BudgetPeriod.enum.monthly,
    kind: BudgetKind.enum.ongoing,
    start_month: SINCE_ALWAYS_MONTH,
    end_month: NO_END_MONTH,
    target_id: 'cat-food',
    node_name: 'Food',
    node_parent_id: null,
    parent_name: null,
    version: 1,
  };

  it('decodes a month or its column’s sentinel, and nothing else', () => {
    expect(BudgetViewRowSchema.safeParse(read).success).toBe(true);
    expect(BudgetViewRowSchema.safeParse({ ...read, start_month: '2026-13' }).success).toBe(false);
    expect(BudgetViewRowSchema.safeParse({ ...read, start_month: NO_END_MONTH }).success).toBe(false);
    expect(BudgetViewRowSchema.safeParse({ ...read, end_month: SINCE_ALWAYS_MONTH }).success).toBe(false);
  });
});

describe('persistableToDb (budgets) — model→row adaptation lives at the diplomat edge', () => {
  it('insert: bakes in INITIAL_VERSION and renames limit to limitAmount', () => {
    const p: Persistable = {
      op: PersistOp.enum.insert,
      entity: BUDGET_ENTITY_TAG,
      model: {
        id: 'budget-1',
        categoryId: 'cat-food',
        currency: CurrencyCode.enum.BRL,
        limit: 500,
        period: BudgetPeriod.enum.monthly,
        kind: BudgetKind.enum.ongoing,
      },
    };
    expect(budgetAdapters.persistableToDb(p)).toEqual({
      op: PersistOp.enum.insert,
      entity: BUDGET_ENTITY_TAG,
      model: {
        id: 'budget-1',
        categoryId: 'cat-food',
        currency: CurrencyCode.enum.BRL,
        limitAmount: 500,
        period: BudgetPeriod.enum.monthly,
        kind: BudgetKind.enum.ongoing,
        startMonth: '0000-00',
        endMonth: '9999-99',
        version: INITIAL_VERSION,
      },
    });
  });

  it('delete: passes through unchanged — there is no model to adapt', () => {
    const p: Persistable = { op: PersistOp.enum.delete, entity: BUDGET_ENTITY_TAG, id: 'budget-1', version: 3 };
    expect(budgetAdapters.persistableToDb(p)).toEqual(p);
  });

  it('no-ops on a persistable tagged for a different entity', () => {
    const foreign: Persistable = { op: PersistOp.enum.insert, entity: 'account', model: { notABudget: true } };
    expect(budgetAdapters.persistableToDb(foreign)).toEqual(foreign);
  });
});
