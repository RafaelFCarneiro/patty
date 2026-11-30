import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as R from 'remeda';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTag } from '../../../src/controllers/tags.js';
import {
  closeDatabase,
  CONTENTION_BACKOFF_MS,
  createTransactionRunner,
  openDatabase,
} from '../../../src/diplomat/db/driver.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';
import { conflict } from '../../../src/models/error.js';
import { buildApp, type AppContext } from '../app-builder.js';

/**
 * Writes never wait for a lock inside SQLite: one write at a time per process, and a lock another process
 * holds is waited out with the event loop free. The lag bound is what fails on a build that blocks in SQLite.
 */

const WRITER = fileURLToPath(new URL('../change-events/writer-process.ts', import.meta.url));
const TEST_KEY = 'a'.repeat(64);
const TICK_MS = 5;
const MAX_LOOP_LAG_MS = 50;
const WRITES = 10;
const MIN_SCHEDULE_FRACTION = 0.9;
const HOLD_MS = 300;
const CHILD_TIMEOUT_MS = 20_000;

let tmpDir: string;
let b: AppContext;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-write-concurrency-'));
  b = await buildApp({ dbPath: join(tmpDir, 'shared.db') });
});

afterAll(async () => {
  await b.runtime.changeLog.close();
  await b.app.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

/** Ticks every `TICK_MS`; `stop` returns the longest the loop went without running past its tick. */
const watchLoopLag = (): { stop: () => number } => {
  const state = { last: performance.now(), worst: 0 };
  const timer = setInterval(() => {
    const now = performance.now();
    state.worst = Math.max(state.worst, now - state.last - TICK_MS);
    state.last = now;
  }, TICK_MS);
  return {
    stop: () => {
      clearInterval(timer);
      return state.worst;
    },
  };
};

const spawnHolder = (dbPath: string): ChildProcessWithoutNullStreams =>
  spawn(process.execPath, ['--import', 'tsx', WRITER, 'hold', dbPath], {
    env: { ...process.env, PATTY_DB_KEY: TEST_KEY },
  });

const exited = (child: ChildProcessWithoutNullStreams): Promise<number | null> =>
  child.exitCode !== null
    ? Promise.resolve(child.exitCode)
    : new Promise((done) => child.once('exit', (code) => done(code)));

const holdLockFor = async (holdMs: number, whileHeld: () => Promise<void>): Promise<void> => {
  const holder = spawnHolder(join(tmpDir, 'shared.db'));
  await new Promise<void>((locked, failed) => {
    holder.stdout.once('data', () => locked());
    holder.once('exit', (code) => failed(new Error(`the lock holder exited (${code}) before it held the lock`)));
  });
  const release = setTimeout(() => holder.stdin.end(), holdMs);
  try {
    await whileHeld();
  } catch (cause) {
    holder.kill();
    throw cause;
  } finally {
    clearTimeout(release);
    holder.stdin.end();
  }
  expect(await exited(holder)).toBe(0);
};

const addTag = (name: string) => b.runEffects(() => createTag(b.deps, name));

describe('concurrent writes in one process', () => {
  it('lands ten at once, every one visible, without ever blocking the event loop', async () => {
    const names = Array.from({ length: WRITES }, (_, index) => `concurrent-${index}`);
    const lag = watchLoopLag();

    const results = await Promise.all(names.map(addTag));
    const worstLag = lag.stop();

    expect(results.every((result) => result.isOk())).toBe(true);
    expect((await b.deps.tags.list()).map((tag) => tag.name)).toEqual(expect.arrayContaining(names));
    expect(worstLag).toBeLessThan(MAX_LOOP_LAG_MS);
  });
});

describe('a write while another process holds the lock', () => {
  it(
    'lands once the holder lets go, with the event loop free meanwhile',
    async () => {
      await holdLockFor(HOLD_MS, async () => {
        const lag = watchLoopLag();
        const startedAt = performance.now();

        const result = await addTag('after-the-holder');
        const worstLag = lag.stop();

        expect(result.isOk()).toBe(true);
        expect(performance.now() - startedAt).toBeGreaterThanOrEqual(HOLD_MS / 2);
        expect(worstLag).toBeLessThan(MAX_LOOP_LAG_MS);
      });

      expect((await b.deps.tags.list()).map((tag) => tag.name)).toContain('after-the-holder');
      expect((await addTag('follows-the-holder')).isOk()).toBe(true);
    },
    CHILD_TIMEOUT_MS,
  );

  it(
    'fails as a conflict, once, when the lock outlasts every pause',
    async () => {
      const scheduleMs = R.sum(CONTENTION_BACKOFF_MS);

      await holdLockFor(scheduleMs * 2, async () => {
        const lag = watchLoopLag();
        const startedAt = performance.now();

        const result = await addTag('never-lands');

        expect(result._unsafeUnwrapErr()).toEqual(conflict);
        expect(performance.now() - startedAt).toBeGreaterThanOrEqual(scheduleMs * MIN_SCHEDULE_FRACTION);
        expect(lag.stop()).toBeLessThan(MAX_LOOP_LAG_MS);
      });

      expect((await b.deps.tags.list()).map((tag) => tag.name)).not.toContain('never-lands');
      expect((await addTag('follows-the-conflict')).isOk()).toBe(true);
    },
    CHILD_TIMEOUT_MS,
  );
});

describe('the write connection', () => {
  const openOwn = () =>
    openDatabase({ KEY_LOCK_PATH: keyLockPathForTest(), DB_PATH: join(tmpDir, 'own.db'), PATTY_DB_KEY: TEST_KEY });

  it('is one runner per handle, so two callers share one queue', async () => {
    const db = await openOwn();

    expect(createTransactionRunner(db)).toBe(createTransactionRunner(db));

    closeDatabase(db);
  });

  it('refuses a transaction once its handle is closed, instead of opening a connection nobody closes', async () => {
    const db = await openOwn();
    const runner = createTransactionRunner(db);
    await runner.runInTransaction(async () => undefined);

    closeDatabase(db);

    await expect(runner.runInTransaction(async () => undefined)).rejects.toThrow(/closed/);
  });
});
