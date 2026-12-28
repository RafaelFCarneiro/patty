import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as budgetAdapters from '../../../src/adapters/budgets.js';
import { createRuntime } from '../../../src/composition/runtime.js';
import { getBudgetStatus, listBudgets, updateBudget } from '../../../src/controllers/budgets.js';
import { scopedFor } from '../../../src/controllers/deps.js';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { closeDatabase, openDatabase } from '../../../src/diplomat/db/driver.js';
import { OWNER_PRINCIPAL } from '../../../src/models/auth/principal.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';
import { migrationsBefore } from '../fixtures/migrations-before.js';

const TEST_KEY = 'd'.repeat(64);
const MIGRATION_TAG = '0036_budget_months';
const TODAY = new Date(2026, 11, 10, 12);
const MONTHS = [
  { month: 3, year: 2024 },
  { month: 12, year: 2026 },
  { month: 8, year: 2031 },
];

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-budget-months-migration-'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('migration 0036 — budgets get months', () => {
  it('leaves an upgraded database’s status as it was in every month, until a start month is set', async () => {
    const db = await openDatabase({
      KEY_LOCK_PATH: keyLockPathForTest(),
      DB_PATH: join(tmpDir, 'patty.db'),
      PATTY_DB_KEY: TEST_KEY,
    });
    await migrate(db, { migrationsFolder: migrationsBefore(tmpDir, MIGRATION_TAG) });
    await db.run(sql`INSERT OR IGNORE INTO currencies (code, symbol, name) VALUES ('BRL', 'R$', 'Real')`);
    await db.run(sql`INSERT INTO categories (id, name, kind) VALUES ('cat-old', 'Old', 'expense')`);
    await db.run(sql`INSERT INTO budgets (id, category_id, currency, limit_amount, period, version, user_id)
      VALUES ('old-budget', 'cat-old', 'BRL', 500, 'monthly', 3, ${OWNER_PRINCIPAL.userId})`);
    await bootstrap(db);
    const runtime = createRuntime(
      db,
      {
        PATTY_LOCALE: undefined,
        FIAT_RATE_STALE_HOURS: 24,
        CRYPTO_RATE_STALE_HOURS: 1,
        PRICE_STALE_HOURS: 72,
        MANUAL_PRICE_STALE_DAYS: 31,
      },
      { clock: () => TODAY },
    );
    const { deps, runEffects } = scopedFor(runtime, OWNER_PRINCIPAL);
    const limitsByMonth = async () =>
      Promise.all(MONTHS.map(async (period) => (await getBudgetStatus(deps, period)).categories[0]?.lines[0]?.limit));

    expect(await limitsByMonth()).toEqual([500, 500, 500]);
    const [listed] = await listBudgets(deps);
    expect(listed).toMatchObject({ id: 'old-budget', kind: 'ongoing', status: 'active' });
    expect(listed).not.toHaveProperty('startMonth');
    expect(listed).not.toHaveProperty('endMonth');

    const flow = () => updateBudget(deps, { id: 'old-budget', startMonth: '2026-12' }).map(budgetAdapters.outcomeToDb);
    (await runEffects(flow))._unsafeUnwrap();
    expect(await limitsByMonth()).toEqual([undefined, 500, 500]);

    await runtime.changeLog.close();
    closeDatabase(db);
  });
});
