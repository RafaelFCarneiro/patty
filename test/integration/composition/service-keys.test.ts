import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { closeDatabase, openDatabase } from '../../../src/diplomat/db/driver.js';
import { CLI_MESSAGES } from '../../../src/diplomat/cli/messages.js';
import { keyFileInServiceReason, keyFileSharedReason } from '../../../src/diplomat/cli/service-messages.js';
import { ServiceErrorCode } from '../../../src/models/service.js';
import { manifestAt } from '../../unit/fixtures/service.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';

const KEY = 'b'.repeat(64);
const OTHER_KEY = 'c'.repeat(64);
const WRONG_KEY_REASON = /^Failed query/;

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
    ['beside the database', () => join(dir, 'data', 'patty.key'), 0o600],
    ['beside the database, before its mode is checked', () => join(dir, 'data', 'patty.key'), 0o644],
    ['among the service’s pinned copies', () => join(dir, 'data', 'service', 'versions', '2.0.0', 'k'), 0o600],
  ])('refuse a key file %s', async (_where, pathOf, mode) => {
    const keyFile = keyFileAt(pathOf(), KEY, mode);
    expect((await serviceDeps(config)._unsafeUnwrap().proveKeyFile(keyFile))._unsafeUnwrapErr()).toBe(
      CLI_MESSAGES.keyBesideData(dirname(keyFile)),
    );
  });

  it('refuse a key file reached through a link into the database’s folder', async () => {
    symlinkSync(join(dir, 'data'), join(dir, 'linked'));
    const keyFile = keyFileAt(join(dir, 'linked', 'patty.key'), KEY);
    expect((await serviceDeps(config)._unsafeUnwrap().proveKeyFile(keyFile))._unsafeUnwrapErr()).toBe(
      CLI_MESSAGES.keyBesideData(dirname(keyFile)),
    );
  });

  it('refuse a key file that links to a file inside the service’s pinned copies', async () => {
    const target = keyFileAt(join(dir, 'data', 'service', 'versions', '2.0.0', 'k'), KEY);
    mkdirSync(join(dir, 'keys'), { recursive: true });
    const link = join(dir, 'keys', 'patty.key');
    symlinkSync(target, link);
    expect((await serviceDeps(config)._unsafeUnwrap().proveKeyFile(link))._unsafeUnwrapErr()).toBe(
      CLI_MESSAGES.keyBesideData(dirname(link)),
    );
  });

  it('run no service command with the database inside the service folder, which they replace or delete', () => {
    const inside = { ...config, DB_PATH: join(dir, 'data', 'service', 'versions', '2.0.0', 'patty.db') };
    expect(serviceDeps(inside)._unsafeUnwrapErr()).toEqual({
      code: ServiceErrorCode.enum.database_in_service_folder,
      dbPath: inside.DB_PATH,
    });
  });

  it('refuse a key file in a service folder kept apart from the database, which update and remove delete', async () => {
    const apart = { ...config, SERVICE_DIRECTORY: join(dir, 'service') };
    const keyFile = keyFileAt(join(dir, 'service', 'patty.key'), KEY);
    expect((await serviceDeps(apart)._unsafeUnwrap().proveKeyFile(keyFile))._unsafeUnwrapErr()).toBe(
      keyFileInServiceReason(dirname(keyFile)),
    );
  });

  it('refuse a key file others can read, and one with the wrong key, without throwing', async () => {
    const deps = serviceDeps(config)._unsafeUnwrap();
    const shared = keyFileAt(join(dir, 'keys', 'shared.key'), KEY, 0o644);
    expect((await deps.proveKeyFile(shared))._unsafeUnwrapErr()).toBe(keyFileSharedReason(shared));
    const wrong = keyFileAt(join(dir, 'keys', 'wrong.key'), OTHER_KEY);
    expect((await deps.proveKeyFile(wrong))._unsafeUnwrapErr()).toMatch(WRONG_KEY_REASON);
  });
});
