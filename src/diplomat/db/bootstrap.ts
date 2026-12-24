import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { okAsync, ResultAsync } from 'neverthrow';
import * as R from 'remeda';
import type { DatabaseAhead } from '../../models/database.js';
import { DashboardSource } from '../../models/dashboard.js';
import { ClassificationMethod } from '../../models/transaction.js';
import { normalizeMerchant } from '../../logic/merchant.js';
import { BUSY_TIMEOUT_MS, closeDatabase, openSibling, type Db } from './driver.js';
import * as merchantRepair from './merchant-repair.js';
import { HTML_FILE_EXTENSION, listDefaultDashboardFiles } from './repos/dashboards.js';
import { categories, currencies, dashboards, merchantCategory, merchants } from './schema.js';
import { migrateWithSafetyCopy } from './safety-copy.js';
import { assertOwnedRowsHaveKnownUsers } from './tenancy-integrity.js';
import { checkDatabaseNotAhead } from './version-guard.js';
import { CURRENCIES } from './seed/currencies.js';
import { CATEGORIES } from './seed/categories.js';
import { DEFAULT_MERCHANT_RULES } from './seed/merchant-rules.js';

// Resolve the migrations folder relative to this module (../../../drizzle), so it
// works under both `tsx src/...` (dev) and `node dist/...` (prod/npx) regardless of cwd.
export const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../drizzle', import.meta.url));

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

/** Seeded-rule weight (≈ 0.8 confidence). Named so the value isn't a bare literal. */
const SEED_RULE_WEIGHT = 3;

const seedRules = (): ReadonlyArray<{ key: string; categoryId: string }> =>
  R.pipe(
    DEFAULT_MERCHANT_RULES,
    R.map(({ key, category }) => ({ key: normalizeMerchant(key), categoryId: category })),
    R.filter(({ key }) => key.length > 0),
    R.uniqueBy(({ key, categoryId }) => `${key} ${categoryId}`),
  );

const seedCurrencies = async (db: Db): Promise<void> => {
  await db
    .insert(currencies)
    .values([...CURRENCIES])
    .onConflictDoNothing();
};

const seedCategories = async (db: Db): Promise<void> => {
  await db
    .insert(categories)
    .values([...CATEGORIES])
    .onConflictDoNothing();
};

// Reconciles rows to the default dashboard files actually present under ui/dashboards/ (ADR-027
// Phase 2) — every *.html file there becomes a source: 'file' row, named after its own filename,
// on every boot; dropping a new default in that folder needs no code change here. Seeded once per
// name (onConflictDoNothing on the `name` UNIQUE constraint): a later save_dashboard upsert
// detaches that name into a custom, inline row and survives future boots — bootstrap never
// re-seeds over a dashboard that already exists, file-backed or not. The minted id is discarded on
// that conflict path, same as any other insert.
const seedDashboards = async (db: Db): Promise<void> => {
  const files = await listDefaultDashboardFiles();
  if (files.length === 0) return;

  const now = new Date().toISOString();
  await db
    .insert(dashboards)
    .values(
      files.map((filename) => ({
        id: randomUUID(),
        name: filename.slice(0, -HTML_FILE_EXTENSION.length),
        html: null,
        source: DashboardSource.enum.file,
        path: filename,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing();
};

const seedMerchantRules = async (db: Db): Promise<void> => {
  const currentYear = new Date().getFullYear();
  const rules = seedRules();
  const distinctKeys = [...new Set(rules.map(({ key }) => key))];

  await db
    .insert(merchants)
    .values(distinctKeys.map((key) => ({ key })))
    .onConflictDoNothing();
  await db
    .insert(merchantCategory)
    .values(
      rules.map(({ key, categoryId }) => ({
        merchantKey: key,
        categoryId,
        weight: SEED_RULE_WEIGHT,
        origin: ClassificationMethod.enum.rule,
        lastSeen: currentYear,
      })),
    )
    .onConflictDoNothing();
};

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

/** Idempotent: refuses a database a newer build has migrated, then applies pending migrations (after a safety copy,
 *  if one rewrites existing data), upserts seed data and repairs card rows without a merchant. Safe on every boot.
 *  The guard comes first — before the copy, the migrations and the seeding — so an older build writes nothing to a
 *  database it does not understand. All of it runs on one connection that waits for the lock (`BUSY_TIMEOUT_MS`): at
 *  startup nothing else is served, so waiting for another process's write beats failing the start. */
export const bootstrap = (db: Db, migrationsFolder = DEFAULT_MIGRATIONS_FOLDER): ResultAsync<void, DatabaseAhead> =>
  ResultAsync.fromSafePromise(openSibling(db, BUSY_TIMEOUT_MS)).andThen((startup) =>
    closeAfter(startup, bootstrapOn(db, startup, migrationsFolder)),
  );

const closeAfter = <T, E>(connection: Db, result: ResultAsync<T, E>): ResultAsync<T, E> =>
  new ResultAsync(
    (async () => {
      try {
        return await result;
      } finally {
        closeDatabase(connection);
      }
    })(),
  );

const bootstrapOn = (db: Db, startup: Db, migrationsFolder: string): ResultAsync<void, DatabaseAhead> =>
  checkDatabaseNotAhead(db, migrationsFolder)
    .andThen(() =>
      ResultAsync.fromSafePromise(
        migrateWithSafetyCopy(
          db,
          migrationsFolder,
          () => migrate(startup, { migrationsFolder }),
          assertOwnedRowsHaveKnownUsers,
        ),
      ),
    )
    // A newer build may have migrated between the first check and now (both starting at once): look again right before
    // the first seed write, so an older build never seeds into a schema it does not know.
    .andThen(() => checkDatabaseNotAhead(db, migrationsFolder))
    .andThen(() => ResultAsync.fromSafePromise(seed(startup)))
    .andThen(() => repairOrSkip(startup));

// A failed repair changes nothing and is retried at the next start, so it never stops this one.
const repairOrSkip = (db: Db): ResultAsync<void, never> =>
  ResultAsync.fromPromise(merchantRepair.repairCardMerchants(db), merchantRepair.logSkipped).orElse(() =>
    okAsync(undefined),
  );

const seed = async (db: Db): Promise<void> => {
  await seedCurrencies(db);
  await seedCategories(db);
  await seedMerchantRules(db);
  await seedDashboards(db);
};
