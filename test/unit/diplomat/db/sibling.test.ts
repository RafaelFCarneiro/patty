import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as LibsqlClient from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const libsql = vi.hoisted(() => ({ createClient: vi.fn() }));

vi.mock('@libsql/client', async (importOriginal) => ({
  ...(await importOriginal<typeof LibsqlClient>()),
  createClient: libsql.createClient,
}));

const { NEVER_BLOCK_IN_SQLITE_MS, openDatabaseWithKey, openSibling } =
  await import('../../../../src/diplomat/db/driver.js');

const client = (execute: () => Promise<unknown>) => ({ execute: vi.fn(execute), close: vi.fn() });
const WAL_ROW = { rows: [{ journal_mode: 'wal' }] };

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'patty-sibling-'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  libsql.createClient.mockReset();
  rmSync(dir, { recursive: true, force: true });
});

describe('openSibling — its own lock wait', () => {
  it('passes the wait to libsql as the client’s timeout, with no PRAGMA', async () => {
    const main = client(async () => WAL_ROW);
    const sibling = client(async () => ({ rows: [] }));
    libsql.createClient.mockReturnValueOnce(main).mockReturnValueOnce(sibling);
    const db = await openDatabaseWithKey({ DB_PATH: join(dir, 'p.db') }, 'a'.repeat(64));

    await openSibling(db, 50);

    expect(libsql.createClient).toHaveBeenLastCalledWith(expect.objectContaining({ timeout: 50 }));
    expect(sibling.execute).not.toHaveBeenCalled();
    expect(sibling.close).not.toHaveBeenCalled();
  });

  it('opens the main client with no lock wait and never asserts a PRAGMA on it', async () => {
    const main = client(async () => WAL_ROW);
    libsql.createClient.mockReturnValueOnce(main);

    await openDatabaseWithKey({ DB_PATH: join(dir, 'p.db') }, 'a'.repeat(64));

    expect(libsql.createClient).toHaveBeenCalledWith(expect.objectContaining({ timeout: NEVER_BLOCK_IN_SQLITE_MS }));
    expect(main.execute).not.toHaveBeenCalledWith(expect.stringContaining('busy_timeout'));
  });
});
