import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Driver from '../../../src/diplomat/db/driver.js';
import type { Db } from '../../../src/diplomat/db/driver.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';

const closes = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../src/diplomat/db/bootstrap.js', () => ({
  bootstrap: async () => {
    throw new Error('disk full');
  },
}));
vi.mock('../../../src/diplomat/db/driver.js', async (importOriginal) => {
  const driver = await importOriginal<typeof Driver>();
  return {
    ...driver,
    closeDatabase: (db: Db) => {
      closes.count += 1;
      driver.closeDatabase(db);
    },
  };
});

vi.resetModules();
const { migrateOnce } = await import('../../../src/composition/service.js');

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'patty-service-migrate-'));
  closes.count = 0;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('migrateOnce', () => {
  it('closes the database when the migration throws', async () => {
    const config = {
      DB_PATH: join(dir, 'patty.db'),
      PATTY_DB_KEY: 'b'.repeat(64),
      PATTY_DB_KEY_FILE: undefined,
      KEY_LOCK_PATH: keyLockPathForTest(),
      PORT: 3000,
      SERVICE_DIRECTORY: join(dir, 'service'),
      SERVICE_LOCK_PATH: join(dir, 'service.lock'),
    };
    await expect(migrateOnce(config)).rejects.toThrow('disk full');
    expect(closes.count).toBe(1);
  });
});
