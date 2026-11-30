import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { closeDatabase, openDatabase, type Db } from '../../../src/diplomat/db/driver.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';
import { holdLockFor, LOCK_HOLDER_KEY } from '../change-events/lock-holder.js';

/** Startup is the one deliberate wait: another process's short write must not fail the start. */

const HOLD_MS = 300;
const CHILD_TIMEOUT_MS = 20_000;

let tmpDir: string;
let dbPath: string;
let db: Db;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-bootstrap-lock-'));
  dbPath = join(tmpDir, 'patty.db');
  db = await openDatabase({ KEY_LOCK_PATH: keyLockPathForTest(), DB_PATH: dbPath, PATTY_DB_KEY: LOCK_HOLDER_KEY });
  (await bootstrap(db))._unsafeUnwrap();
  await db.run(sql`DELETE FROM currencies`);
});

afterAll(() => {
  closeDatabase(db);
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('bootstrap while another process holds the write lock', () => {
  it(
    'waits for it and seeds a database that needs only the seed',
    async () => {
      await holdLockFor(dbPath, HOLD_MS, async () => {
        expect((await bootstrap(db)).isOk()).toBe(true);
      });

      const [row] = await db.all<{ n: number }>(sql`SELECT count(*) AS n FROM currencies`);
      expect(row?.n).toBeGreaterThan(0);
    },
    CHILD_TIMEOUT_MS,
  );
});
