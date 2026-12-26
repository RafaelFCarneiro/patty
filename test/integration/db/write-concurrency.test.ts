import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { okAsync } from 'neverthrow';
import * as R from 'remeda';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as persistence from '../../../src/logic/persistence.js';
import { TAG_ENTITY_TAG } from '../../../src/models/tag.js';
import { createTag } from '../../../src/controllers/tags.js';
import {
  closeDatabase,
  CONTENTION_BACKOFF_MS,
  createTransactionRunner,
  openDatabase,
} from '../../../src/diplomat/db/driver.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';
import { conflict } from '../../../src/models/error.js';
import {
  CHILD_TIMEOUT_MS,
  HOLD_MS,
  holdLockFor as holdLockForDatabase,
  LOCK_HOLDER_KEY,
} from '../change-events/lock-holder.js';
import { buildApp, type AppContext } from '../app-builder.js';

/**
 * Writes never wait for a lock inside SQLite: one write at a time per process, and a lock another process
 * holds is waited out with the event loop free. The lag bound is what fails on a build that blocks in SQLite.
 */

const TICK_MS = 5;
const MAX_LOOP_LAG_MS = 500;
/** Longer than the lag bound: a build that waits inside SQLite for this holder freezes the loop past the bound. */
const FREEZE_REVEALING_HOLD_MS = 2 * MAX_LOOP_LAG_MS;
const WRITES = 10;
const PAIRS = 5;
const MIN_SCHEDULE_FRACTION = 0.9;

let tmpDir: string;
let b: AppContext;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-write-concurrency-'));
  b = await buildApp({ dbPath: join(tmpDir, 'shared.db') });
});

afterAll(async () => {
  await b.runtime.changeLog.close();
  await b.app.close();
  closeDatabase(b.db);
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
      return Math.max(state.worst, performance.now() - state.last - TICK_MS);
    },
  };
};

const holdLockFor = (holdMs: number, whileHeld: () => Promise<void>): Promise<void> =>
  holdLockForDatabase(join(tmpDir, 'shared.db'), holdMs, whileHeld);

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
      await holdLockFor(FREEZE_REVEALING_HOLD_MS, async () => {
        const lag = watchLoopLag();
        const startedAt = performance.now();

        const result = await addTag('after-the-holder');
        const worstLag = lag.stop();

        expect(result.isOk()).toBe(true);
        expect(performance.now() - startedAt).toBeGreaterThanOrEqual(FREEZE_REVEALING_HOLD_MS / 2);
        expect(worstLag).toBeLessThan(MAX_LOOP_LAG_MS);
      });

      expect((await b.deps.tags.list()).map((tag) => tag.name)).toContain('after-the-holder');
      expect((await addTag('follows-the-holder')).isOk()).toBe(true);
    },
    CHILD_TIMEOUT_MS,
  );

  it(
    'lands five concurrent two-statement writes once the holder lets go, and a write afterwards succeeds',
    async () => {
      const twoTags = (index: number) =>
        b.runEffects(() =>
          okAsync({
            persist: [`pair-${index}-a`, `pair-${index}-b`].map((name) =>
              persistence.insert({ entity: TAG_ENTITY_TAG, model: { id: randomUUID(), name } }),
            ),
            response: index,
          }),
        );

      await holdLockFor(HOLD_MS, async () => {
        const results = await Promise.all(Array.from({ length: PAIRS }, (_, index) => twoTags(index)));

        expect(results.every((result) => result.isOk())).toBe(true);
      });

      const names = (await b.deps.tags.list()).map((tag) => tag.name);
      expect(names).toEqual(expect.arrayContaining(R.range(0, PAIRS).flatMap((i) => [`pair-${i}-a`, `pair-${i}-b`])));
      expect((await addTag('follows-the-pairs')).isOk()).toBe(true);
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
    openDatabase({
      KEY_LOCK_PATH: keyLockPathForTest(),
      DB_PATH: join(tmpDir, 'own.db'),
      PATTY_DB_KEY: LOCK_HOLDER_KEY,
    });

  it('is one runner per handle, so two callers share one queue', async () => {
    const db = await openOwn();

    expect(createTransactionRunner(db)).toBe(createTransactionRunner(db));

    closeDatabase(db);
  });

  it('refuses a transaction on a handle closed before its runner was created', async () => {
    const db = await openOwn();

    closeDatabase(db);

    await expect(createTransactionRunner(db).runInTransaction(async () => undefined)).rejects.toThrow(/closed/);
  });

  it('refuses a transaction once its handle is closed, instead of opening a connection nobody closes', async () => {
    const db = await openOwn();
    const runner = createTransactionRunner(db);
    await runner.runInTransaction(async () => undefined);

    closeDatabase(db);

    await expect(runner.runInTransaction(async () => undefined)).rejects.toThrow(/closed/);
  });
});
