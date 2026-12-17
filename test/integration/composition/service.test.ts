import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { err } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { closeDatabase, openDatabase } from '../../../src/diplomat/db/driver.js';
import { serviceFollowFailedMessage } from '../../../src/diplomat/cli/service-messages.js';
import { standingOf } from '../../../src/logic/service/state.js';
import { SERVICE_ENV_VAR, ServicePlatform, ServiceState } from '../../../src/models/service.js';
import { serviceStore } from '../../../src/diplomat/service/store.js';
import { readJournal } from '../../../src/diplomat/db/migration-journal.js';
import { manifestAt } from '../../unit/fixtures/service.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';

const TEST_ENCRYPTION_KEY = 'a'.repeat(64);

const execs = vi.hoisted(() => ({ lines: [] as string[] }));
// No launchctl, systemctl or schtasks in tests: every OS command fails, as it would on a machine without the unit.
vi.mock('../../../src/diplomat/service/exec.js', async (actual) => ({
  ...(await actual<object>()),
  execCommand: async (command: string, args: readonly string[]) => {
    execs.lines.push([command, ...args].join(' '));
    return err(`${command}: not available in tests`);
  },
}));

// A released build: a checkout (0.0.0-development) is never newer than an installed service.
vi.mock('../../../src/common/build-version.js', () => ({ version: '2.0.0' }));

// The suite's setup file loaded the real modules already: load them again under the mocks above.
vi.resetModules();
const { followService, serviceObserver } = await import('../../../src/composition/service.js');

let dir: string;
let config: Parameters<typeof followService>[0];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'patty-service-follow-'));
  execs.lines.length = 0;
  config = {
    DB_PATH: join(dir, 'patty.db'),
    PATTY_DB_KEY: TEST_ENCRYPTION_KEY,
    PATTY_DB_KEY_FILE: undefined,
    KEY_LOCK_PATH: keyLockPathForTest(),
    PORT: 3000,
    SERVICE_DIRECTORY: join(dir, 'service'),
    SERVICE_LOCK_PATH: join(dir, 'service.lock'),
    [SERVICE_ENV_VAR]: undefined,
  };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  // The unit file is written under the home folder: keep it in the fixture, never the real one.
  vi.stubEnv('HOME', dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** An installed service pinned at an older version, whose copy ships no migrations yet. */
const installOlderService = () =>
  serviceStore(config.SERVICE_DIRECTORY, { readJournal }).writeManifest(
    manifestAt('0.0.1', { dbPath: config.DB_PATH, entry: join(dir, 'gone', 'dist', 'main.js') }),
  );

describe.skipIf(process.platform === 'win32')('followService', () => {
  it('does nothing in the service itself', async () => {
    await installOlderService();
    await followService({ ...config, [SERVICE_ENV_VAR]: ServicePlatform.enum.systemd });
    expect(execs.lines).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('does nothing without an installed service', async () => {
    await followService(config);
    expect(execs.lines).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('logs one line when it cannot move the service; the start goes on and finds it older', async () => {
    await installOlderService();
    await expect(followService(config)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledOnce();
    expect(vi.mocked(console.error).mock.calls[0]?.[0]).toBe(
      serviceFollowFailedMessage(`${execs.lines[0]?.split(' ')[0]}: not available in tests`),
    );

    // The stdio start goes on and migrates; the service it could not move is now older than the database.
    const db = await openDatabase(config);
    try {
      (await bootstrap(db))._unsafeUnwrap();
      const observation = await serviceObserver(config)(db)();
      expect(standingOf(observation)).toBe(ServiceState.enum.older_than_database);
    } finally {
      closeDatabase(db);
    }
  });

  it('logs one line for a corrupt manifest, touches no service, and the start goes on', async () => {
    mkdirSync(config.SERVICE_DIRECTORY, { recursive: true });
    writeFileSync(join(config.SERVICE_DIRECTORY, 'manifest.json'), '{not json');
    await expect(followService(config)).resolves.toBeUndefined();
    expect(execs.lines).toEqual([]);
    expect(console.error).toHaveBeenCalledOnce();
    expect(vi.mocked(console.error).mock.calls[0]?.[0]).toContain('manifest cannot be read');

    const db = await openDatabase(config);
    try {
      (await bootstrap(db))._unsafeUnwrap();
      expect(standingOf(await serviceObserver(config)(db)())).toBe(ServiceState.enum.manifest_unreadable);
    } finally {
      closeDatabase(db);
    }
  });

  it('reports an unknown migration, not a failure, for a service database this process cannot open', async () => {
    const elsewhere = join(dir, 'elsewhere.db');
    writeFileSync(elsewhere, 'not a database');
    await serviceStore(config.SERVICE_DIRECTORY, { readJournal }).writeManifest(
      manifestAt('2.0.0', { dbPath: elsewhere }),
    );
    const db = await openDatabase(config);
    try {
      (await bootstrap(db))._unsafeUnwrap();
      const observation = await serviceObserver(config)(db)();
      expect(observation).toMatchObject({ installed: true, databaseAppliedMigration: undefined });
    } finally {
      closeDatabase(db);
    }
  });
});
