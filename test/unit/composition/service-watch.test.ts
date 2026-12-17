import { err, ok, type Result } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  startServiceWatch,
  waitForNewerVersion,
  type ServiceWaitDeps,
  type ServiceWatchDeps,
} from '../../../src/composition/service-watch.js';
import {
  latestCheckFailedMessage,
  serviceDatabaseAheadMessage,
  serviceNewerPublishedMessage,
  serviceWaitingMessage,
} from '../../../src/diplomat/cli/service-messages.js';
import {
  SERVICE_DATABASE_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_JITTER_MS,
  SERVICE_LATEST_FIRST_CHECK_MS,
  SERVICE_WAITING_CHECK_INTERVAL_MS,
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

  describe('before a write', () => {
    it('lets it through while the database is in step', async () => {
      const { watch, restart } = watchWith();
      expect(await watch.isWriteRefused()).toBe(false);
      expect(restart).not.toHaveBeenCalled();
    });

    it('refuses it and hands over at once once a newer version migrated the database, then every write', async () => {
      const isDatabaseAhead = vi.fn(async () => true);
      const { watch, restart, logged } = watchWith({ isDatabaseAhead });
      expect(await watch.isWriteRefused()).toBe(true);
      expect(restart).toHaveBeenCalledOnce();
      expect(logged).toEqual([serviceDatabaseAheadMessage(OWN)]);
      expect(await watch.isWriteRefused()).toBe(true);
      expect(isDatabaseAhead).toHaveBeenCalledOnce();
      expect(restart).toHaveBeenCalledOnce();
    });

    it('hands over once when two writes find the database ahead together', async () => {
      const { watch, restart, logged } = watchWith({ isDatabaseAhead: async () => true });
      expect(await Promise.all([watch.isWriteRefused(), watch.isWriteRefused()])).toEqual([true, true]);
      expect(restart).toHaveBeenCalledOnce();
      expect(logged).toHaveLength(1);
    });

    it('refuses a write whose check answers in step after another check began the hand-over', async () => {
      let answerLate: (ahead: boolean) => void = () => undefined;
      const late = new Promise<boolean>((resolve) => (answerLate = resolve));
      const isDatabaseAhead = vi.fn().mockReturnValueOnce(late).mockResolvedValueOnce(true);
      const { watch, restart } = watchWith({ isDatabaseAhead });
      const slow = watch.isWriteRefused();
      expect(await watch.isWriteRefused()).toBe(true);
      answerLate(false);
      expect(await slow).toBe(true);
      expect(restart).toHaveBeenCalledOnce();
    });

    it('lets a write through when the database read throws', async () => {
      const { watch, restart } = watchWith({
        isDatabaseAhead: async () => {
          throw new Error('busy');
        },
      });
      expect(await watch.isWriteRefused()).toBe(false);
      expect(restart).not.toHaveBeenCalled();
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

/** A wait over fakes: `answers` is what npm says at each check, the last one repeating. */
const waitWith = (answers: Result<string, string>[]) => {
  const logged: string[] = [];
  const asked: number[] = [];
  const events: string[] = [];
  const deps: ServiceWaitDeps = {
    version: OWN,
    latestVersion: async () => {
      asked.push(Date.now());
      return answers[Math.min(asked.length, answers.length) - 1]!;
    },
    log: (line) => logged.push(line),
    remember: async () => void events.push('remember'),
    forget: async () => void events.push('forget'),
    exit: () => void events.push('exit'),
  };
  return { wait: waitForNewerVersion(deps), logged, asked, events };
};

describe('a service that started older than its database', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says so in one line and leaves its version for status', () => {
    const { logged, events, wait } = waitWith([ok(OWN)]);
    expect(logged).toEqual([serviceWaitingMessage(OWN)]);
    expect(events).toEqual(['remember']);
    wait.stop();
  });

  it.each([
    ['the same', OWN],
    ['an older', '1.9.9'],
  ])('never exits while npm publishes %s version, asking every ten minutes', async (_name, published) => {
    const { asked, events, wait } = waitWith([ok(published)]);
    await vi.advanceTimersByTimeAsync(3 * SERVICE_WAITING_CHECK_INTERVAL_MS);
    expect(asked).toEqual([1, 2, 3].map((n) => n * SERVICE_WAITING_CHECK_INTERVAL_MS));
    expect(events).toEqual(['remember']);
    wait.stop();
  });

  it('exits with the restart code once npm publishes a newer version, forgetting its wait first', async () => {
    const { asked, events, logged } = waitWith([ok(OWN), ok(NEWER)]);
    await vi.advanceTimersByTimeAsync(SERVICE_WAITING_CHECK_INTERVAL_MS);
    expect(events).toEqual(['remember']);
    await vi.advanceTimersByTimeAsync(SERVICE_WAITING_CHECK_INTERVAL_MS);
    expect(events).toEqual(['remember', 'forget', 'exit']);
    expect(logged.at(-1)).toBe(serviceNewerPublishedMessage(OWN, NEWER));
    await vi.advanceTimersByTimeAsync(2 * SERVICE_WAITING_CHECK_INTERVAL_MS);
    expect(asked).toHaveLength(2);
  });

  it('exits once even when a slow answer lands after the next check started', async () => {
    let answer: (latest: Result<string, string>) => void = () => undefined;
    const slow = new Promise<Result<string, string>>((resolve) => (answer = resolve));
    const events: string[] = [];
    waitForNewerVersion({
      version: OWN,
      latestVersion: () => slow,
      log: () => undefined,
      remember: async () => undefined,
      forget: async () => undefined,
      exit: () => void events.push('exit'),
    });
    await vi.advanceTimersByTimeAsync(2 * SERVICE_WAITING_CHECK_INTERVAL_MS);
    answer(ok(NEWER));
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual(['exit']);
  });

  it('never exits with the restart code when stopped while npm has not answered yet', async () => {
    let answer: (latest: Result<string, string>) => void = () => undefined;
    const pending = new Promise<Result<string, string>>((resolve) => (answer = resolve));
    const events: string[] = [];
    const wait = waitForNewerVersion({
      version: OWN,
      latestVersion: () => pending,
      log: () => undefined,
      remember: async () => undefined,
      forget: async () => void events.push('forget'),
      exit: () => void events.push('exit'),
    });
    await vi.advanceTimersByTimeAsync(SERVICE_WAITING_CHECK_INTERVAL_MS);
    wait.stop();
    answer(ok(NEWER));
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual([]);
  });

  it('never exits with the restart code when stopped while its cleanup is pending', async () => {
    let finishForget: () => void = () => undefined;
    const forgetting = new Promise<void>((resolve) => (finishForget = resolve));
    const events: string[] = [];
    const wait = waitForNewerVersion({
      version: OWN,
      latestVersion: async () => ok(NEWER),
      log: () => undefined,
      remember: async () => undefined,
      forget: () => forgetting,
      exit: () => void events.push('exit'),
    });
    await vi.advanceTimersByTimeAsync(SERVICE_WAITING_CHECK_INTERVAL_MS);
    wait.stop();
    finishForget();
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual([]);
  });

  it('logs a registry failure once per streak and keeps waiting', async () => {
    const failing = err(REGISTRY_DOWN);
    const { events, logged, wait } = waitWith([failing, failing, ok(OWN), failing]);
    await vi.advanceTimersByTimeAsync(4 * SERVICE_WAITING_CHECK_INTERVAL_MS);
    expect(events).toEqual(['remember']);
    expect(logged.slice(1)).toEqual([latestCheckFailedMessage(REGISTRY_DOWN), latestCheckFailedMessage(REGISTRY_DOWN)]);
    wait.stop();
  });

  it('keeps the process alive while it waits, since no listener does', () => {
    const interval = vi.spyOn(globalThis, 'setInterval');
    const { wait } = waitWith([ok(OWN)]);
    const timer = interval.mock.results[0]?.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(true);
    wait.stop();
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
