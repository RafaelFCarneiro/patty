import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as budgetAdapters from '../../../src/adapters/budgets.js';
import { createBudget, updateBudget } from '../../../src/controllers/budgets.js';
import type { Deps, Scoped } from '../../../src/controllers/deps.js';
import { budgets } from '../../../src/diplomat/db/schema.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import { BudgetPeriod, type CreateBudget, type UpdateBudget } from '../../../src/models/budget.js';
import { buildApp, type AppContext } from '../app-builder.js';

let tmpDir: string;
let ctx: AppContext;
let scoped: Scoped;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-budget-races-'));
  ctx = await buildApp({ dbPath: join(tmpDir, 'test.db') });
  ctx.setClock(() => new Date(2026, 3, 10, 12));
  scoped = ctx.scopedAs({ userId: OWNER_USER_ID });
});

afterEach(async () => {
  await ctx.db.delete(budgets);
});

afterAll(async () => {
  await ctx.app.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

const create = (deps: Deps, input: Partial<CreateBudget> = {}) =>
  scoped.runEffects(() =>
    createBudget(deps, {
      category: 'Food',
      currency: 'BRL',
      limit: 1500,
      period: BudgetPeriod.enum.monthly,
      ...input,
    }).map(budgetAdapters.outcomeToDb),
  );

const update = (deps: Deps, input: UpdateBudget) =>
  scoped.runEffects(() => updateBudget(deps, input).map(budgetAdapters.outcomeToDb));

/** Deps whose first read of the sibling budgets is followed by `competitor`, before the flow writes what it decided. */
const racedBy = (competitor: () => Promise<unknown>) => {
  const reads = { count: 0 };
  const deps: Deps = {
    ...scoped.deps,
    budgets: {
      ...scoped.deps.budgets,
      listByTarget: async (...key) => {
        const siblings = await scoped.deps.budgets.listByTarget(...key);
        reads.count += 1;
        if (reads.count === 1) await competitor();
        return siblings;
      },
    },
  };
  return { deps, reads };
};

const stored = async () =>
  (await scoped.deps.budgets.list())
    .map((b) => [b.startMonth, b.endMonth, b.limit] as const)
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

describe('two writes to the budgets of one target', () => {
  it('two creates of the same budget leave one; the loser reads again and is refused', async () => {
    const { deps, reads } = racedBy(async () => (await create(scoped.deps))._unsafeUnwrap());

    const loser = await create(deps);

    expect(reads.count).toBe(2);
    expect(loser._unsafeUnwrapErr()).toMatchObject({ code: 'duplicate_budget' });
    expect(await stored()).toEqual([['2026-04', undefined, 1500]]);
  });

  it('two creates at once leave one', async () => {
    const results = await Promise.all([create(scoped.deps), create(scoped.deps)]);

    expect(results.filter((result) => result.isOk())).toHaveLength(1);
    expect(await stored()).toHaveLength(1);
  });

  it('two creates over a running budget leave one per month: the second one reads again', async () => {
    (await create(scoped.deps, { startMonth: '2026-01' }))._unsafeUnwrap();
    const { deps, reads } = racedBy(async () => (await create(scoped.deps, { limit: 1800 }))._unsafeUnwrap());

    (await create(deps, { startMonth: '2026-05', limit: 1900 }))._unsafeUnwrap();

    expect(reads.count).toBe(2);
    expect(await stored()).toEqual([
      ['2026-01', '2026-03', 1500],
      ['2026-04', '2026-04', 1800],
      ['2026-05', undefined, 1900],
    ]);
  });

  it('a create that rests on an ended budget reads again when that budget is extended meanwhile', async () => {
    const old = (await create(scoped.deps, { startMonth: '2026-01' }))._unsafeUnwrap();
    (await update(scoped.deps, { id: old.id, endMonth: '2026-02' }))._unsafeUnwrap();
    const { deps, reads } = racedBy(async () =>
      (await update(scoped.deps, { id: old.id, endMonth: null }))._unsafeUnwrap(),
    );

    (await create(deps, { limit: 1800 }))._unsafeUnwrap();

    expect(reads.count).toBe(2);
    expect(await stored()).toEqual([
      ['2026-01', '2026-03', 1500],
      ['2026-04', undefined, 1800],
    ]);
  });

  it('two raises of one budget leave one row per month; the second is refused and nothing is lost', async () => {
    const created = (await create(scoped.deps, { startMonth: '2026-01' }))._unsafeUnwrap();
    const { deps, reads } = racedBy(async () =>
      (await update(scoped.deps, { id: created.id, limit: 1800 }))._unsafeUnwrap(),
    );

    const loser = await update(deps, { id: created.id, limit: 1900 });

    expect(reads.count).toBe(2);
    expect(loser._unsafeUnwrapErr()).toMatchObject({ code: 'validation' });
    expect(await stored()).toEqual([
      ['2026-01', '2026-03', 1500],
      ['2026-04', undefined, 1800],
    ]);
  });

  it('two raises at once leave one row per month', async () => {
    const created = (await create(scoped.deps, { startMonth: '2026-01' }))._unsafeUnwrap();

    const results = await Promise.all([1800, 1900].map((limit) => update(scoped.deps, { id: created.id, limit })));

    expect(results.filter((result) => result.isOk())).toHaveLength(1);
    expect((await stored()).map(([from, to]) => [from, to])).toEqual([
      ['2026-01', '2026-03'],
      ['2026-04', undefined],
    ]);
  });

  it('two raises of a budget starting this month both apply in place, as one after the other', async () => {
    const created = (await create(scoped.deps))._unsafeUnwrap();
    const { deps, reads } = racedBy(async () =>
      (await update(scoped.deps, { id: created.id, limit: 1800 }))._unsafeUnwrap(),
    );

    (await update(deps, { id: created.id, limit: 1900 }))._unsafeUnwrap();

    expect(reads.count).toBe(2);
    expect(await stored()).toEqual([['2026-04', undefined, 1900]]);
  });

  it('a raise that lands between the two reads of another is refused as ended, not as a duplicate', async () => {
    const created = (await create(scoped.deps, { startMonth: '2026-01' }))._unsafeUnwrap();
    let raced = false;
    const deps: Deps = {
      ...scoped.deps,
      budgets: {
        ...scoped.deps.budgets,
        findById: async (id) => {
          const found = await scoped.deps.budgets.findById(id);
          if (!raced) {
            raced = true;
            (await update(scoped.deps, { id, limit: 1800 }))._unsafeUnwrap();
          }
          return found;
        },
      },
    };

    const loser = await update(deps, { id: created.id, limit: 1900 });

    expect(loser._unsafeUnwrapErr()).toMatchObject({ code: 'validation' });
    expect(await stored()).toEqual([
      ['2026-01', '2026-03', 1500],
      ['2026-04', undefined, 1800],
    ]);
  });

  it('an end moved later reads again when the next budget moved earlier meanwhile, leaving no overlap', async () => {
    const first = (await create(scoped.deps, { startMonth: '2026-01' }))._unsafeUnwrap();
    (await update(scoped.deps, { id: first.id, endMonth: '2026-06' }))._unsafeUnwrap();
    const next = (await create(scoped.deps, { startMonth: '2026-10', limit: 1800 }))._unsafeUnwrap();
    const { deps, reads } = racedBy(async () =>
      (await update(scoped.deps, { id: next.id, startMonth: '2026-08' }))._unsafeUnwrap(),
    );

    const loser = await update(deps, { id: first.id, endMonth: '2026-09' });

    expect(reads.count).toBe(2);
    expect(loser._unsafeUnwrapErr()).toMatchObject({ code: 'duplicate_budget', id: next.id });
    expect(await stored()).toEqual([
      ['2026-01', '2026-06', 1500],
      ['2026-08', undefined, 1800],
    ]);
  });
});
