import { fileURLToPath } from 'node:url';
import { LibsqlError } from '@libsql/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Driver from '../../../../src/diplomat/db/driver.js';
import type { Db } from '../../../../src/diplomat/db/driver.js';

const driver = vi.hoisted(() => ({ openSibling: vi.fn(), closeDatabase: vi.fn() }));

vi.mock('../../../../src/diplomat/db/driver.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Driver>()),
  openSibling: driver.openSibling,
  closeDatabase: driver.closeDatabase,
}));

const { applyPendingMigrationsHolding } = await import('../../../../src/diplomat/db/migration-barrier.js');
const { BUSY_TIMEOUT_MS } = await import('../../../../src/diplomat/db/driver.js');

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../../drizzle', import.meta.url));

const MAIN_DB = {} as Db;

/** The barrier runs on a sibling connection of its own: the fake client stands in for that sibling. */
const fakeDb = (client: unknown): Db => {
  const sibling = { $client: client } as unknown as Db;
  driver.openSibling.mockResolvedValue(sibling);
  return MAIN_DB;
};

beforeEach(() => {
  driver.openSibling.mockReset();
  driver.closeDatabase.mockReset();
});

describe('applyPendingMigrationsHolding — failure paths', () => {
  it('rethrows a non-busy failure to open the write barrier untouched', async () => {
    const failure = new Error('disk I/O error');
    const client = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      transaction: vi.fn().mockRejectedValue(failure),
    };

    await expect(applyPendingMigrationsHolding(fakeDb(client), MIGRATIONS_FOLDER, async () => undefined)).rejects.toBe(
      failure,
    );
  });

  it('explains a busy database in operator terms, keeping the driver error as the cause', async () => {
    const busy = new LibsqlError('database is locked', 'SQLITE_BUSY');
    const client = { execute: vi.fn().mockResolvedValue({ rows: [] }), transaction: vi.fn().mockRejectedValue(busy) };

    const failure = await applyPendingMigrationsHolding(fakeDb(client), MIGRATIONS_FOLDER, async () => undefined).then(
      () => {
        throw new Error('expected the upgrade to fail');
      },
      (cause: unknown) => cause as Error,
    );

    expect(failure.message).toContain('another PATTY process is writing to the database');
    expect(failure.cause).toBe(busy);
  });

  it('never lets a failing rollback hide the error that caused it, and still releases the connection', async () => {
    const cause = new Error('migration exploded');
    const barrier = {
      execute: vi.fn().mockRejectedValue(cause),
      rollback: vi.fn().mockRejectedValue(new Error('transaction closed')),
      commit: vi.fn(),
      close: vi.fn(),
    };
    const client = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      transaction: vi.fn().mockResolvedValue(barrier),
    };

    await expect(applyPendingMigrationsHolding(fakeDb(client), MIGRATIONS_FOLDER, async () => undefined)).rejects.toBe(
      cause,
    );
    expect(barrier.rollback).toHaveBeenCalledOnce();
    expect(barrier.commit).not.toHaveBeenCalled();
    expect(barrier.close).toHaveBeenCalledOnce();
  });

  it('takes the barrier on a BUSY_TIMEOUT_MS sibling with foreign keys off, and always closes it', async () => {
    const barrier = { execute: vi.fn().mockResolvedValue({ rows: [] }), commit: vi.fn(), close: vi.fn() };
    const client = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      transaction: vi.fn().mockResolvedValue(barrier),
    };
    const db = fakeDb(client);

    await applyPendingMigrationsHolding(db, MIGRATIONS_FOLDER, async () => undefined);

    expect(driver.openSibling).toHaveBeenCalledWith(MAIN_DB, BUSY_TIMEOUT_MS);
    expect(client.execute).toHaveBeenCalledWith('PRAGMA foreign_keys=off');
    expect(driver.closeDatabase).toHaveBeenCalledOnce();
  });

  it('closes the sibling when the barrier cannot start', async () => {
    const client = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      transaction: vi.fn().mockRejectedValue(new Error('x')),
    };

    await expect(
      applyPendingMigrationsHolding(fakeDb(client), MIGRATIONS_FOLDER, async () => undefined),
    ).rejects.toThrow();

    expect(driver.closeDatabase).toHaveBeenCalledOnce();
  });
});
