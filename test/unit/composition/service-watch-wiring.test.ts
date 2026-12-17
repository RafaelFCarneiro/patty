import { errAsync, ok, okAsync } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SERVICE_DATABASE_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_JITTER_MS,
  SERVICE_LATEST_FIRST_CHECK_MS,
  SERVICE_RESTART_EXIT_CODE,
  SERVICE_WAITING_CHECK_INTERVAL_MS,
} from '../../../src/models/service.js';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { version } from '../../../src/common/build-version.js';
import type { Db } from '../../../src/diplomat/db/driver.js';
import { serviceStore } from '../../../src/diplomat/service/store.js';
import { EXIT_OK } from '../../../src/models/startup.js';

const NEWEST_KNOWN = vi.hoisted(() => 1_700_000_000_000);
const mocks = vi.hoisted(() => ({
  checkDatabaseNotAheadOf: vi.fn<(...args: unknown[]) => unknown>(),
  newestKnownMigration: vi.fn(() => NEWEST_KNOWN),
  latestPublished: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock('../../../src/diplomat/db/version-guard.js', () => ({
  checkDatabaseNotAheadOf: mocks.checkDatabaseNotAheadOf,
  newestKnownMigration: mocks.newestKnownMigration,
}));
vi.mock('../../../src/diplomat/service/npm.js', () => ({ latestPublished: mocks.latestPublished }));

const { waitIfServiceBehind, watchIfService } = await import('../../../src/composition/service-watch.js');

const DB = {} as Db;
const SERVICE_DIRECTORY = '/nonexistent/patty-service';
const SERVICE = { PATTY_SERVICE: 'systemd', PATTY_SERVICE_UPDATE_CHECK: undefined, SERVICE_DIRECTORY } as const;

beforeEach(() => {
  mocks.newestKnownMigration.mockClear();
  mocks.checkDatabaseNotAheadOf.mockClear();
  mocks.latestPublished.mockClear();
  vi.useFakeTimers({ now: 0 });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.checkDatabaseNotAheadOf.mockReturnValue(okAsync(undefined));
  mocks.latestPublished.mockResolvedValue(ok('0.0.0'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tempServiceDirectory = (): string => mkdtempSync(join(tmpdir(), 'patty-service-wait-'));

describe('waitIfServiceBehind', () => {
  it('does not wait outside the background service', () => {
    expect(waitIfServiceBehind({ PATTY_SERVICE: undefined, SERVICE_DIRECTORY })).toBe(false);
  });

  it('leaves its version for status, and a signal ends the wait cleanly, taking it back', async () => {
    const directory = tempServiceDirectory();
    const handlers: Record<string, () => void> = {};
    vi.spyOn(process, 'on').mockImplementation(((event: string, handler: () => void) => {
      handlers[event] = handler;
      return process;
    }) as never);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      expect(waitIfServiceBehind({ PATTY_SERVICE: 'systemd', SERVICE_DIRECTORY: directory })).toBe(true);
      await vi.waitFor(() => expect(existsSync(join(directory, 'waiting.json'))).toBe(true));
      expect(await serviceStore(directory).readWaiting()).toBe(version);
      handlers.SIGTERM?.();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(EXIT_OK));
      expect(existsSync(join(directory, 'waiting.json'))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('asks npm every interval, exits only once a newer version is out, taking its version back first', async () => {
    const directory = tempServiceDirectory();
    vi.spyOn(process, 'on').mockImplementation((() => process) as never);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    mocks.latestPublished.mockResolvedValueOnce(ok(version)).mockResolvedValue(ok('999.0.0'));
    try {
      waitIfServiceBehind({ PATTY_SERVICE: 'systemd', SERVICE_DIRECTORY: directory });
      await vi.waitFor(async () => expect(await serviceStore(directory).readWaiting()).toBe(version));
      await vi.advanceTimersByTimeAsync(SERVICE_WAITING_CHECK_INTERVAL_MS);
      expect(mocks.latestPublished).toHaveBeenCalledOnce();
      expect(exit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SERVICE_WAITING_CHECK_INTERVAL_MS);
      await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(SERVICE_RESTART_EXIT_CODE));
      expect(existsSync(join(directory, 'waiting.json'))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('is forgotten when the service next starts to serve', async () => {
    const directory = tempServiceDirectory();
    try {
      await serviceStore(directory).writeWaiting('1.0.0');
      const watch = watchIfService({ ...SERVICE, SERVICE_DIRECTORY: directory }, DB, vi.fn());
      await vi.waitFor(async () => expect(await serviceStore(directory).readWaiting()).toBeUndefined());
      watch?.stop();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('watchIfService', () => {
  it('watches nothing outside the background service', async () => {
    const restart = vi.fn();
    expect(watchIfService({ ...SERVICE, PATTY_SERVICE: undefined }, DB, restart)).toBeNull();
    await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS);
    expect(mocks.checkDatabaseNotAheadOf).not.toHaveBeenCalled();
    expect(mocks.latestPublished).not.toHaveBeenCalled();
  });

  it('asks npm by default, through the version guard and npm view', async () => {
    const watch = watchIfService(SERVICE, DB, vi.fn());
    await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_JITTER_MS);
    expect(mocks.checkDatabaseNotAheadOf).toHaveBeenCalledWith(DB, NEWEST_KNOWN);
    // Read once at start: a newer install may replace the journal on disk while this version runs.
    expect(mocks.newestKnownMigration).toHaveBeenCalledOnce();
    expect(mocks.latestPublished).toHaveBeenCalledOnce();
    watch?.stop();
  });

  it('never asks npm with the update check off', async () => {
    const watch = watchIfService({ ...SERVICE, PATTY_SERVICE_UPDATE_CHECK: 'off' }, DB, vi.fn());
    await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS * 2);
    expect(mocks.latestPublished).not.toHaveBeenCalled();
    watch?.stop();
  });

  it('restarts when the version guard refuses the database', async () => {
    mocks.checkDatabaseNotAheadOf.mockReturnValue(errAsync({ code: 'database_ahead' }));
    const restart = vi.fn();
    watchIfService({ ...SERVICE, PATTY_SERVICE_UPDATE_CHECK: 'off' }, DB, restart);
    await vi.advanceTimersByTimeAsync(SERVICE_DATABASE_CHECK_INTERVAL_MS);
    expect(restart).toHaveBeenCalledOnce();
  });

  it('keeps running when the version guard cannot read the database', async () => {
    mocks.checkDatabaseNotAheadOf.mockImplementation(() => {
      throw new Error('locked');
    });
    const restart = vi.fn();
    const watch = watchIfService({ ...SERVICE, PATTY_SERVICE_UPDATE_CHECK: 'off' }, DB, restart);
    await vi.advanceTimersByTimeAsync(2 * SERVICE_DATABASE_CHECK_INTERVAL_MS);
    expect(restart).not.toHaveBeenCalled();
    watch?.stop();
  });
});
