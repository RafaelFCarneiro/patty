import { err, ok, type Result } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startServiceWatch, type ServiceWatchDeps } from '../../../src/composition/service-watch.js';
import {
  latestCheckFailedMessage,
  serviceDatabaseAheadMessage,
  serviceNewerPublishedMessage,
} from '../../../src/diplomat/cli/service-messages.js';
import {
  SERVICE_DATABASE_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_JITTER_MS,
  SERVICE_LATEST_FIRST_CHECK_MS,
  ServiceUpdateCheck,
} from '../../../src/models/service.js';

const OWN = '2.0.0';
const NEWER = '2.1.0';
const REGISTRY_DOWN = 'npm view timed out';

/** A watch over fakes: `answers` is what npm says at each check, the last one repeating. */
const watchWith = (overrides: Partial<ServiceWatchDeps> = {}, answers: Result<string, string>[] = [ok(OWN)]) => {
  const logged: string[] = [];
  const asked: number[] = [];
  const restart = vi.fn();
  const deps: ServiceWatchDeps = {
    version: OWN,
    updateCheck: ServiceUpdateCheck.enum.on,
    isDatabaseAhead: async () => false,
    latestVersion: async () => {
      asked.push(Date.now());
      return answers[Math.min(asked.length, answers.length) - 1]!;
    },
    restart,
    log: (line) => logged.push(line),
    random: () => 0,
    ...overrides,
  };
  return { watch: startServiceWatch(deps), logged, asked, restart };
};

describe('the background service watch', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('the npm check', () => {
    it('waits ten minutes after start before its first check', async () => {
      const { asked } = watchWith();
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS - 1);
      expect(asked).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(asked).toEqual([SERVICE_LATEST_FIRST_CHECK_MS]);
    });

    it('checks again every six hours after that', async () => {
      const { asked } = watchWith();
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + 2 * SERVICE_LATEST_CHECK_INTERVAL_MS);
      expect(asked).toEqual([
        SERVICE_LATEST_FIRST_CHECK_MS,
        SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_INTERVAL_MS,
        SERVICE_LATEST_FIRST_CHECK_MS + 2 * SERVICE_LATEST_CHECK_INTERVAL_MS,
      ]);
    });

    it('adds a jitter within its window to every check, never past it', async () => {
      const top = 1 - Number.EPSILON;
      const { asked } = watchWith({ random: () => top });
      const jitter = Math.floor(top * SERVICE_LATEST_CHECK_JITTER_MS);
      expect(jitter).toBeLessThan(SERVICE_LATEST_CHECK_JITTER_MS);
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + jitter - 1);
      expect(asked).toEqual([]);
      await vi.advanceTimersByTimeAsync(1 + SERVICE_LATEST_CHECK_INTERVAL_MS + jitter);
      expect(asked).toEqual([
        SERVICE_LATEST_FIRST_CHECK_MS + jitter,
        SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_INTERVAL_MS + 2 * jitter,
      ]);
    });

    it('restarts on a newer published version, naming both versions in one line', async () => {
      const { restart, logged, asked } = watchWith({}, [ok(NEWER)]);
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS);
      expect(restart).toHaveBeenCalledTimes(1);
      expect(logged).toEqual([serviceNewerPublishedMessage(OWN, NEWER)]);
      expect(logged[0]).toContain(OWN);
      expect(logged[0]).toContain(NEWER);
      await vi.advanceTimersByTimeAsync(2 * SERVICE_LATEST_CHECK_INTERVAL_MS);
      expect(asked).toHaveLength(1);
      expect(restart).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the same', OWN],
      ['an older', '1.9.9'],
    ])('does nothing when npm publishes %s version', async (_name, published) => {
      const { restart, logged } = watchWith({}, [ok(published)]);
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_INTERVAL_MS);
      expect(restart).not.toHaveBeenCalled();
      expect(logged).toEqual([]);
    });

    it('never restarts when the registry fails, logging once per failure streak', async () => {
      const failing = err(REGISTRY_DOWN);
      const { restart, logged, asked } = watchWith({}, [failing, failing, ok(OWN), failing, failing]);
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + 4 * SERVICE_LATEST_CHECK_INTERVAL_MS);
      expect(asked).toHaveLength(5);
      expect(restart).not.toHaveBeenCalled();
      expect(logged).toEqual([latestCheckFailedMessage(REGISTRY_DOWN), latestCheckFailedMessage(REGISTRY_DOWN)]);
    });

    it('takes a mid-window jitter as it is, never scaled past the window', async () => {
      const { asked } = watchWith({ random: () => 0.5 });
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_JITTER_MS);
      expect(asked).toEqual([SERVICE_LATEST_FIRST_CHECK_MS + Math.floor(0.5 * SERVICE_LATEST_CHECK_JITTER_MS)]);
    });

    it('treats a check that throws as a failed one: no restart, and it asks again at the next interval', async () => {
      const { restart, logged, asked } = watchWith({
        latestVersion: async () => {
          asked.push(Date.now());
          throw new Error(REGISTRY_DOWN);
        },
      });
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_INTERVAL_MS);
      expect(asked).toHaveLength(2);
      expect(restart).not.toHaveBeenCalled();
      expect(logged).toEqual([latestCheckFailedMessage(REGISTRY_DOWN)]);
    });

    it('never asks npm when the update check is off', async () => {
      const { asked } = watchWith({ updateCheck: ServiceUpdateCheck.enum.off }, [ok(NEWER)]);
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_INTERVAL_MS);
      expect(asked).toEqual([]);
    });
  });

  describe('the database check', () => {
    it('restarts within a minute once a newer version migrated the database', async () => {
      let ahead = false;
      const { restart, logged } = watchWith({ isDatabaseAhead: async () => ahead });
      await vi.advanceTimersByTimeAsync(SERVICE_DATABASE_CHECK_INTERVAL_MS);
      expect(restart).not.toHaveBeenCalled();
      ahead = true;
      await vi.advanceTimersByTimeAsync(SERVICE_DATABASE_CHECK_INTERVAL_MS);
      expect(restart).toHaveBeenCalledTimes(1);
      expect(logged).toEqual([serviceDatabaseAheadMessage(OWN)]);
      await vi.advanceTimersByTimeAsync(2 * SERVICE_DATABASE_CHECK_INTERVAL_MS);
      expect(restart).toHaveBeenCalledTimes(1);
      expect(logged).toHaveLength(1);
    });

    it('keeps ticking when a database read throws', async () => {
      const reads = vi.fn<() => Promise<boolean>>().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(true);
      const { restart } = watchWith({ isDatabaseAhead: reads });
      await vi.advanceTimersByTimeAsync(SERVICE_DATABASE_CHECK_INTERVAL_MS);
      expect(restart).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SERVICE_DATABASE_CHECK_INTERVAL_MS);
      expect(restart).toHaveBeenCalledTimes(1);
    });

    it('hands over once when both checks find a reason in the same tick', async () => {
      const { restart, logged } = watchWith({ isDatabaseAhead: async () => true }, [ok(NEWER)]);
      await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS);
      expect(restart).toHaveBeenCalledTimes(1);
      expect(logged).toHaveLength(1);
    });

    it('stays on when the update check is off, because it protects the data', async () => {
      const { restart } = watchWith({ updateCheck: ServiceUpdateCheck.enum.off, isDatabaseAhead: async () => true });
      await vi.advanceTimersByTimeAsync(SERVICE_DATABASE_CHECK_INTERVAL_MS);
      expect(restart).toHaveBeenCalledTimes(1);
    });
  });

  it('checks nothing once stopped', async () => {
    const isDatabaseAhead = vi.fn(async () => false);
    const { watch, asked } = watchWith({ isDatabaseAhead });
    watch.stop();
    await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS + SERVICE_LATEST_CHECK_INTERVAL_MS);
    expect(isDatabaseAhead).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  });
});

describe('the background service watch timers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('never keep the process alive, the npm check rescheduled after its first run included', async () => {
    vi.useFakeTimers({ now: 0 });
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const { watch, asked } = watchWith();
    await vi.advanceTimersByTimeAsync(SERVICE_LATEST_FIRST_CHECK_MS);
    expect(asked).toHaveLength(1);
    const scheduled = timeout.mock.results.map(({ value }) => value as NodeJS.Timeout);
    watch.stop();
    expect(scheduled.length).toBeGreaterThanOrEqual(2);
    expect(scheduled.every((timer) => !timer.hasRef())).toBe(true);
  });

  it('never keep the process alive on their own', () => {
    const interval = vi.spyOn(globalThis, 'setInterval');
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const { watch } = watchWith();
    const timers = [...interval.mock.results, ...timeout.mock.results].map(({ value }) => value as NodeJS.Timeout);
    watch.stop();
    expect(timers).toHaveLength(2);
    expect(timers.map((timer) => timer.hasRef())).toEqual([false, false]);
  });
});
