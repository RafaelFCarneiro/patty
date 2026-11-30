import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { NEVER_BLOCK_IN_SQLITE_MS, openDatabase } from '../../../src/diplomat/db/driver.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';

const CORRECT_KEY = 'b'.repeat(64);
const WRONG_KEY = 'c'.repeat(64);

let tmpDir: string;
let dbPath: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-enc-test-'));
  dbPath = join(tmpDir, 'enc.db');
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('openDatabase directory creation', () => {
  it('creates nested parent directories that do not yet exist', async () => {
    const nestedPath = join(tmpDir, 'a', 'b', 'c', 'nested.db');
    const db = await openDatabase({
      KEY_LOCK_PATH: keyLockPathForTest(),
      DB_PATH: nestedPath,
      PATTY_DB_KEY: CORRECT_KEY,
    });
    await bootstrap(db);
  });
});

describe('encryption at rest', () => {
  it('opens and seeds the DB with the correct key', async () => {
    const db = await openDatabase({
      KEY_LOCK_PATH: keyLockPathForTest(),
      DB_PATH: dbPath,
      PATTY_DB_KEY: CORRECT_KEY,
    });
    await bootstrap(db);

    const rows = await db.query.currencies.findMany();
    expect(rows.length).toBeGreaterThan(0);
  });

  it('fails to open the DB with a wrong key', async () => {
    // Write an encrypted DB with the correct key
    const db = await openDatabase({
      KEY_LOCK_PATH: keyLockPathForTest(),
      DB_PATH: dbPath,
      PATTY_DB_KEY: CORRECT_KEY,
    });
    await bootstrap(db);

    // Attempt to open the same file with a different key — must throw (wrong key is never silently accepted)
    const wrongDb = await openDatabase({
      KEY_LOCK_PATH: keyLockPathForTest(),
      DB_PATH: dbPath,
      PATTY_DB_KEY: WRONG_KEY,
    });
    await expect(wrongDb.query.currencies.findMany()).rejects.toThrow();
  });
});

describe('concurrency posture (ADR-024)', () => {
  it('a fresh DB is in WAL mode with no lock wait (ADR-038), and has the WAL sidecar files on disk', async () => {
    const db = await openDatabase({
      KEY_LOCK_PATH: keyLockPathForTest(),
      DB_PATH: dbPath,
      PATTY_DB_KEY: CORRECT_KEY,
    });
    await bootstrap(db);

    const [journalMode] = await db.all<{ journal_mode: string }>(sql`PRAGMA journal_mode`);
    expect(journalMode?.journal_mode).toBe('wal');

    const [busyTimeout] = await db.all<{ timeout: number }>(sql`PRAGMA busy_timeout`);
    expect(busyTimeout?.timeout).toBe(NEVER_BLOCK_IN_SQLITE_MS);

    expect(existsSync(`${dbPath}-wal`)).toBe(true);
    expect(existsSync(`${dbPath}-shm`)).toBe(true);
  });
});
