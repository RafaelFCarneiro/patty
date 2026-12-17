import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { closeDatabase, openDatabase } from '../../../src/diplomat/db/driver.js';
import { DATA_REWRITING_MIGRATIONS } from '../../../src/diplomat/db/migrations.js';
import { confirmationKeyOn } from '../../../src/diplomat/db/repos/instance-settings.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';
import { migrationsBefore } from '../fixtures/migrations-before.js';

const TEST_KEY = 'c'.repeat(64);
const MIGRATION_TAG = '0034_delete_confirmation_key';
const HEX_KEY = /^[0-9a-f]{64}$/;

let tmpDir: string;
let dbPath: string;

const open = () => openDatabase({ KEY_LOCK_PATH: keyLockPathForTest(), DB_PATH: dbPath, PATTY_DB_KEY: TEST_KEY });
const storedKeys = async (db: Awaited<ReturnType<typeof open>>) =>
  (await db.all<{ confirmation_key: string | null }>(sql`SELECT confirmation_key FROM settings`)).map(
    (row) => row.confirmation_key,
  );

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-confirmation-key-migration-'));
  dbPath = join(tmpDir, 'patty.db');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('migration 0034 — the delete-confirmation key', () => {
  it('only adds a column and fills it, so no safety copy is taken', () => {
    expect(DATA_REWRITING_MIGRATIONS).not.toContain(MIGRATION_TAG);
  });

  it('gives an existing database one random key, kept as it is by every later start', async () => {
    const db = await open();
    await migrate(db, { migrationsFolder: migrationsBefore(tmpDir, MIGRATION_TAG) });
    await bootstrap(db);
    const [key] = await storedKeys(db);
    expect(key).toMatch(HEX_KEY);

    await bootstrap(db);
    expect(await storedKeys(db)).toEqual([key]);
    closeDatabase(db);

    const reopened = await open();
    await bootstrap(reopened);
    expect(await storedKeys(reopened)).toEqual([key]);
    expect((await confirmationKeyOn(reopened)()).toString('hex')).toBe(key);
    closeDatabase(reopened);
  });

  it('gives two databases different keys', async () => {
    const first = await open();
    await bootstrap(first);
    const [firstKey] = await storedKeys(first);
    closeDatabase(first);
    dbPath = join(tmpDir, 'other.db');
    const second = await open();
    await bootstrap(second);
    expect(await storedKeys(second)).not.toEqual([firstKey]);
    closeDatabase(second);
  });
});

describe('confirmationKeyOn', () => {
  it('reads the key once per process, and tries again after a failed read', async () => {
    const db = await open();
    await bootstrap(db);
    const [key] = await storedKeys(db);
    await db.run(sql`UPDATE settings SET confirmation_key = NULL`);
    const read = confirmationKeyOn(db);
    await expect(read()).rejects.toThrow(/delete-confirmation key/);

    await db.run(sql`UPDATE settings SET confirmation_key = ${key}`);
    expect((await read()).toString('hex')).toBe(key);
    await db.run(sql`UPDATE settings SET confirmation_key = ${'0'.repeat(64)}`);
    expect((await read()).toString('hex')).toBe(key);
    closeDatabase(db);
  });
});
