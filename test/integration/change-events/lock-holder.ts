import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

/** A second process holding the database's write lock (`writer-process.ts hold`), released after `holdMs`. */

const WRITER = fileURLToPath(new URL('./writer-process.ts', import.meta.url));

export const LOCK_HOLDER_KEY = 'a'.repeat(64);
export const HOLD_MS = 300;
const STARTUP_MS = 45_000;
/** A cold child starts a TypeScript runtime and opens an encrypted database: tens of seconds on a loaded runner. */
export const CHILD_TIMEOUT_MS = 60_000;

const spawnHolder = (dbPath: string, holdMs: number): ChildProcessWithoutNullStreams =>
  spawn(process.execPath, ['--import', 'tsx', WRITER, 'hold', dbPath, String(holdMs)], {
    env: { ...process.env, PATTY_DB_KEY: LOCK_HOLDER_KEY },
  });

const exited = (child: ChildProcessWithoutNullStreams): Promise<number | null> =>
  child.exitCode !== null
    ? Promise.resolve(child.exitCode)
    : new Promise((done) => child.once('exit', (code) => done(code)));

/** Runs `whileHeld` once the other process holds the lock. The holder lets go `holdMs` later on its own (the caller
 *  may be blocked waiting for it), or when `whileHeld` ends. A failing `whileHeld` kills the holder instead of leaving
 *  it holding. */
export const holdLockFor = async (dbPath: string, holdMs: number, whileHeld: () => Promise<void>): Promise<void> => {
  const holder = spawnHolder(dbPath, holdMs);
  const stderr: string[] = [];
  holder.stderr.on('data', (chunk: Buffer) => stderr.push(String(chunk)));
  const startupDeadline = new Promise<never>((_, failed) =>
    setTimeout(
      () => failed(new Error(`the lock holder did not take the lock in time: ${stderr.join('')}`)),
      STARTUP_MS,
    ).unref(),
  );
  await Promise.race([
    new Promise<void>((locked, failed) => {
      holder.stdout.once('data', () => locked());
      holder.once('exit', (code) => failed(new Error(`the lock holder exited (${code}) before it held the lock`)));
    }),
    startupDeadline,
  ]).catch((cause: unknown) => {
    holder.kill();
    throw cause;
  });
  try {
    await whileHeld();
  } catch (cause) {
    holder.kill();
    throw cause;
  } finally {
    if (!holder.stdin.destroyed) holder.stdin.end();
  }
  expect(await exited(holder)).toBe(0);
};
