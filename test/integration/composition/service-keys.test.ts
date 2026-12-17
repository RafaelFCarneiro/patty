import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { closeDatabase, openDatabase } from '../../../src/diplomat/db/driver.js';
import { CLI_MESSAGES } from '../../../src/diplomat/cli/messages.js';
import { keyFileSharedReason } from '../../../src/diplomat/cli/service-messages.js';
import { manifestAt } from '../../unit/fixtures/service.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';

const KEY = 'b'.repeat(64);
const OTHER_KEY = 'c'.repeat(64);

const keychain = vi.hoisted(() => ({ stored: null as string | null, writes: 0 }));
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    getPassword = () => keychain.stored;
    setPassword = (password: string) => {
      keychain.writes += 1;
      keychain.stored = password;
    };
  },
}));

vi.resetModules();
const { serviceDeps } = await import('../../../src/composition/service.js');

let dir: string;
let config: Parameters<typeof serviceDeps>[0];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'patty-service-keys-'));
  keychain.stored = null;
  keychain.writes = 0;
  config = {
    DB_PATH: join(dir, 'data', 'patty.db'),
    PATTY_DB_KEY: undefined,
    PATTY_DB_KEY_FILE: undefined,
    KEY_LOCK_PATH: keyLockPathForTest(),
    PORT: 3000,
    SERVICE_DIRECTORY: join(dir, 'data', 'service'),
    SERVICE_LOCK_PATH: join(dir, 'data', 'service.lock'),
  };
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const db = await openDatabase({ ...config, PATTY_DB_KEY: KEY });
  try {
    (await bootstrap(db))._unsafeUnwrap();
  } finally {
    closeDatabase(db);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const keyFileAt = (path: string, key: string, mode = 0o600): string => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${key}\n`);
  chmodSync(path, mode);
  return path;
};

describe.skipIf(process.platform === 'win32')('the service commands and the database key', () => {
  it('never make a keychain key when probing a database they have no key for', async () => {
    const deps = serviceDeps(config)._unsafeUnwrap();
    expect(await deps.ownerClaimed(undefined)).toBe(false);
    expect(await deps.databaseAppliedMigration(manifestAt('2.0.0', { dbPath: config.DB_PATH }))).toBeUndefined();
    expect(keychain.writes).toBe(0);
  });

  it('read the database with the key file they are given', async () => {
    const deps = serviceDeps(config)._unsafeUnwrap();
    const keyFile = keyFileAt(join(dir, 'keys', 'patty.key'), KEY);
    expect(await deps.databaseAppliedMigration(manifestAt('2.0.0', { dbPath: config.DB_PATH, keyFile }))).toEqual(
      expect.any(Number),
    );
    expect(keychain.writes).toBe(0);
  });

  it('accept an owner-only key file away from the data that opens the database', async () => {
    const keyFile = keyFileAt(join(dir, 'keys', 'patty.key'), KEY);
    expect((await serviceDeps(config)._unsafeUnwrap().proveKeyFile(keyFile)).isOk()).toBe(true);
  });

  it.each([
    ['beside the database', () => join(dir, 'data', 'patty.key'), KEY, 0o600],
    ['among the service’s pinned copies', () => join(dir, 'data', 'service', 'versions', '2.0.0', 'k'), KEY, 0o600],
  ])('refuse a key file %s, which prune or remove could delete', async (_where, pathOf, key, mode) => {
    const keyFile = keyFileAt(pathOf(), key, mode);
    expect((await serviceDeps(config)._unsafeUnwrap().proveKeyFile(keyFile))._unsafeUnwrapErr()).toBe(
      CLI_MESSAGES.keyBesideData(join(keyFile, '..')),
    );
  });

  it('refuse a key file others can read, and one with the wrong key, without throwing', async () => {
    const deps = serviceDeps(config)._unsafeUnwrap();
    const shared = keyFileAt(join(dir, 'keys', 'shared.key'), KEY, 0o644);
    expect((await deps.proveKeyFile(shared))._unsafeUnwrapErr()).toBe(keyFileSharedReason(shared));
    const wrong = keyFileAt(join(dir, 'keys', 'wrong.key'), OTHER_KEY);
    expect((await deps.proveKeyFile(wrong)).isErr()).toBe(true);
  });
});
