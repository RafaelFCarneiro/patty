/**
 * The other PATTY process of `separate-process.test.ts`: a real child that opens the shared database with its own
 * connections and runtime. `publish <db> <userId> <entity>` announces one change and shuts down the way a server does
 * (pending appends flushed, connections released); `hold <db> [holdMs]` takes the write lock and keeps it until stdin
 * closes, or until `holdMs` has passed (the parent may be blocked waiting for this very lock, and cannot close stdin).
 */
import { loadConfig } from '../../../src/config.js';
import { AuthMode } from '../../../src/models/auth/mode.js';
import { createRuntime } from '../../../src/composition/runtime.js';
import { closeDatabase, openDatabase } from '../../../src/diplomat/db/driver.js';
import { holdWriteLock } from '../../unit/fixtures/write-lock.js';
import { isSqliteBusy } from '../../../src/diplomat/db/sqlite-errors.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';

const RETRY_MS = 10;

/** The other process may be mid-append when this one starts: take the lock as soon as it is free. */
const holdWhenFree = async (
  db: Awaited<ReturnType<typeof openDatabase>>,
): Promise<Awaited<ReturnType<typeof holdWriteLock>>> => {
  try {
    return await holdWriteLock(db);
  } catch (cause) {
    if (!isSqliteBusy(cause)) throw cause;
    await new Promise((retry) => setTimeout(retry, RETRY_MS));
    return holdWhenFree(db);
  }
};

const main = async (): Promise<void> => {
  const [mode, dbPath, userId, entity] = process.argv.slice(2);
  const config = {
    ...loadConfig({ DB_PATH: dbPath!, PATTY_DB_KEY: process.env.PATTY_DB_KEY, PATTY_AUTH: AuthMode.enum.disabled }),
    KEY_LOCK_PATH: keyLockPathForTest(),
  };
  const db = await openDatabase(config);
  if (mode === 'hold') {
    const held = await holdWhenFree(db);
    process.stdout.write('locked\n');
    process.stdin.resume();
    const heldMs = Number(userId);
    await new Promise<void>((done) => {
      process.stdin.once('end', done);
      if (Number.isFinite(heldMs)) setTimeout(done, heldMs);
    });
    await held.release();
  } else {
    const runtime = createRuntime(db, config);
    runtime.changeBus.publish({ userId: userId!, entities: [entity!] });
    await runtime.changeLog.close();
  }
  closeDatabase(db);
  process.exit(0);
};

void main();
