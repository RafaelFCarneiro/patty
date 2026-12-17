import { errAsync, ok, okAsync } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SERVICE_DATABASE_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_JITTER_MS,
  SERVICE_LATEST_FIRST_CHECK_MS,
} from '../../../src/models/service.js';
import type { Db } from '../../../src/diplomat/db/driver.js';

const mocks = vi.hoisted(() => ({
  checkDatabaseNotAhead: vi.fn<(...args: unknown[]) => unknown>(),
  latestPublished: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock('../../../src/diplomat/db/version-guard.js', () => ({ checkDatabaseNotAhead: mocks.checkDatabaseNotAhead }));
vi.mock('../../../src/diplomat/service/npm.js', () => ({ latestPublished: mocks.latestPublished }));

const { watchIfService } = await import('../../../src/composition/service-watch.js');

const DB = {} as Db;
const SERVICE = { PATTY_SERVICE: 'systemd', PATTY_SERVICE_UPDATE_CHECK: undefined } as const;

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.checkDatabaseNotAhead.mockReturnValue(okAsync(undefined));
  mocks.latestPublished.mockResolvedValue(ok('0.0.0'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('watchIfService', () => {
  it('watches nothing outside the background service', async () => {
    const restart = vi.fn();
    expect(watchIfService({ PATTY_SERVICE: undefined, PATTY_SERVICE_UPDATE_CHECK: undefined }, DB, restart)).toBeNull();
    await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS);
    expect(mocks.checkDatabaseNotAhead).not.toHaveBeenCalled();
    expect(mocks.latestPublished).not.toHaveBeenCalled();
  });

  it('asks npm by default, through the version guard and npm view', async () => {
    const watch = watchIfService(SERVICE, DB, vi.fn());
    await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_JITTER_MS);
    expect(mocks.checkDatabaseNotAhead).toHaveBeenCalledWith(DB, expect.any(String));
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
    mocks.checkDatabaseNotAhead.mockReturnValue(errAsync({ code: 'database_ahead' }));
    const restart = vi.fn();
    watchIfService({ ...SERVICE, PATTY_SERVICE_UPDATE_CHECK: 'off' }, DB, restart);
    await vi.advanceTimersByTimeAsync(SERVICE_DATABASE_CHECK_INTERVAL_MS);
    expect(restart).toHaveBeenCalledOnce();
  });

  it('keeps running when the version guard cannot read the database', async () => {
    mocks.checkDatabaseNotAhead.mockImplementation(() => {
      throw new Error('locked');
    });
    const restart = vi.fn();
    const watch = watchIfService({ ...SERVICE, PATTY_SERVICE_UPDATE_CHECK: 'off' }, DB, restart);
    await vi.advanceTimersByTimeAsync(2 * SERVICE_DATABASE_CHECK_INTERVAL_MS);
    expect(restart).not.toHaveBeenCalled();
    watch?.stop();
  });
});
