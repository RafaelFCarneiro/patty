import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { serializeTransactions } from '@rfc0/effect-runner';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import type { Config } from '../../config.js';
import { EncryptionKey } from '../../models/encryption-key.js';
import { PRIVATE_DIRECTORY_MODE } from '../../models/export.js';
import {
  DB_KEY_KEYCHAIN_ACCOUNT,
  KEYCHAIN_LOCKED_MESSAGE,
  KEYCHAIN_SERVICE,
  KEYCHAIN_UNAVAILABLE_MESSAGE,
} from '../../models/auth/sign-in.js';
import { withKeyLock } from './key-lock.js';
import { isSqliteBusy } from './sqlite-errors.js';
import * as schema from './schema.js';
import { LOG_PREFIX } from '../../models/package.js';

export type Db = LibSQLDatabase<typeof schema>;

/** The transaction handle `db.transaction` hands its callback — inferred from `Db` itself rather
 *  than naming a drizzle-internal type directly. `driver.ts` is the SQLite adapter (ADR-030): the
 *  sole place this concrete handle is derived from `Db`. Re-exported from `diplomat/db/effects.ts`
 *  (the engine's port, generic over an opaque `TTx`) so every existing import path there still
 *  resolves. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

// WAL lets readers (the HTTP sidecar) proceed without blocking the single writer. A contended writer never
// waits for the lock inside SQLite: the engine serializes this process's writes and pauses between
// attempts without blocking the event loop.
const JOURNAL_MODE_WAL = 'WAL';
/** The longest a deliberate one-off holder (the migration barrier) waits for the lock on its own connection. */
export const BUSY_TIMEOUT_MS = 5000;
/** Pauses between attempts while another process holds the write lock; the event loop is free meanwhile.
 *  Spent, the write fails as a `conflict`. */
export const CONTENTION_BACKOFF_MS: readonly number[] = [10, 25, 50, 100, 250, 500, 1000];
/** No lock wait inside SQLite: libsql is synchronous, so any wait blocks the event loop. */
export const NEVER_BLOCK_IN_SQLITE_MS = 0;

type DbConfig = Pick<Config, 'DB_PATH' | 'PATTY_DB_KEY' | 'PATTY_DB_KEY_FILE' | 'KEY_LOCK_PATH'>;

const KEY_GENERATION_HINT =
  'Generate one with `openssl rand -hex 32` and provide it via PATTY_DB_KEY_FILE ' +
  '(e.g. a Docker secret mounted at /run/secrets/patty_db_key) or the PATTY_DB_KEY environment variable.';

const readKeyFile = (path: string): string => {
  let contents: string;
  try {
    contents = readFileSync(path, 'utf8');
  } catch (cause) {
    throw new Error(
      `${LOG_PREFIX} cannot read the encryption key file PATTY_DB_KEY_FILE (${path}). ${KEY_GENERATION_HINT}`,
      { cause },
    );
  }
  const parsed = EncryptionKey.safeParse(contents.trim());
  if (!parsed.success) {
    throw new Error(
      `${LOG_PREFIX} PATTY_DB_KEY_FILE (${path}) must contain a 64-character hex key (a trailing newline is fine). ${KEY_GENERATION_HINT}`,
    );
  }
  return parsed.data;
};

// The only place the native keychain module is loaded, so the file/env key paths never load it (ADR-032).
const importKeyring = () => import('@napi-rs/keyring');
let keyring: ReturnType<typeof importKeyring> | undefined;
const loadKeyring = () => (keyring ??= importKeyring());

// A hand-edited or corrupted keychain entry must fail here with a clear message, not reach libSQL.
const validateStoredKey = (stored: string): string => {
  const parsed = EncryptionKey.safeParse(stored);
  if (!parsed.success) {
    throw new Error(
      `${LOG_PREFIX} the encryption key stored in the OS keychain is not a 64-character hex key. ` +
        `Remove the "${KEYCHAIN_SERVICE}" / "${DB_KEY_KEYCHAIN_ACCOUNT}" keychain entry (this loses access to an existing database ` +
        `encrypted with it), or supply the correct key. ${KEY_GENERATION_HINT}`,
    );
  }
  return parsed.data;
};

// No keychain on this machine: the module will not load or an entry cannot be created. A key file is the way forward.
const keychainEntry = async () => {
  try {
    const { Entry } = await loadKeyring();
    return new Entry(KEYCHAIN_SERVICE, DB_KEY_KEYCHAIN_ACCOUNT);
  } catch (cause) {
    throw new Error(`${KEYCHAIN_UNAVAILABLE_MESSAGE} ${KEY_GENERATION_HINT}`, { cause });
  }
};

type KeychainEntry = Awaited<ReturnType<typeof keychainEntry>>;

// Every store operation (getPassword/setPassword) goes through here: the native module throws when the store is
// locked or denied, and that is never "absent" — so never a reason to generate a key, and never the generation hint.
const inKeychain = async <T>(work: () => T | Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (cause) {
    throw new Error(KEYCHAIN_LOCKED_MESSAGE, { cause });
  }
};

const generateKeychainKey = (entry: KeychainEntry, keyLockPath: string): Promise<string> => {
  return withKeyLock(
    () =>
      inKeychain(() => {
        const existing = entry.getPassword();
        if (existing) return existing;
        const key = randomBytes(32).toString('hex');
        entry.setPassword(key);
        return key;
      }),
    keyLockPath,
  );
};

const resolveKeychainKey = async (keyLockPath: string): Promise<string> => {
  const entry = await keychainEntry();
  const existing = await inKeychain(() => entry.getPassword());
  return existing || generateKeychainKey(entry, keyLockPath);
};

const configuredKey = (config: DbConfig): string | null => {
  if (config.PATTY_DB_KEY_FILE) {
    console.warn(`${LOG_PREFIX} using the encryption key from PATTY_DB_KEY_FILE; OS keychain bypassed.`);
    return readKeyFile(config.PATTY_DB_KEY_FILE);
  }
  // Env-var override: CI, headless, or manual recovery (ADR-005). We log that we are in
  // env-var mode (never the key value itself) so the weaker posture is visible.
  if (config.PATTY_DB_KEY) {
    console.warn(`${LOG_PREFIX} using PATTY_DB_KEY from the environment; OS keychain bypassed.`);
    return config.PATTY_DB_KEY;
  }
  return null;
};

// Order: key file -> env var -> OS keychain. The key is never written next to the data: the
// keychain generates on first run for local use only, and every other path fails fast.
export const resolveEncryptionKey = async (config: DbConfig): Promise<string> =>
  configuredKey(config) ?? validateStoredKey(await resolveKeychainKey(config.KEY_LOCK_PATH));

export const keychainHoldsKey = async (): Promise<boolean> => {
  const entry = await keychainEntry();
  return inKeychain(() => Boolean(entry.getPassword()));
};

export const storeKeychainKeyIfAbsent = async (key: string, keyLockPath: string): Promise<boolean> => {
  const entry = await keychainEntry();
  return withKeyLock(
    () =>
      inKeychain(() => {
        if (entry.getPassword()) return false;
        entry.setPassword(key);
        return true;
      }),
    keyLockPath,
  );
};

export const findEncryptionKey = async (config: DbConfig): Promise<string | null> => {
  const configured = configuredKey(config);
  if (configured !== null) return configured;
  const entry = await keychainEntry();
  const stored = await inKeychain(() => entry.getPassword());
  return stored ? validateStoredKey(stored) : null;
};

/** Best-effort: WAL is verified to work with libSQL's encryption-at-rest in this project's target
 *  environments, but a build lacking WAL support degrades to the engine's serialized, backed-off writes alone
 *  rather than failing the whole DB open. `PRAGMA journal_mode = WAL` does not throw when WAL can't be applied —
 *  SQLite silently keeps the prior mode and reports it back in the result row — so the applied mode is
 *  checked explicitly, not just the thrown-exception path.
 *  Exported so the silent-fallback path (unreachable through `openDatabase`'s always-file-backed
 *  `DB_PATH`) has direct unit coverage against a real in-memory client. */
export const enableWal = async (client: ReturnType<typeof createClient>): Promise<void> => {
  try {
    const result = await client.execute(`PRAGMA journal_mode = ${JOURNAL_MODE_WAL}`);
    const appliedMode = result.rows[0]?.journal_mode;
    if (typeof appliedMode !== 'string' || appliedMode.toUpperCase() !== JOURNAL_MODE_WAL) {
      console.warn(
        `${LOG_PREFIX} WAL journal mode was not applied (sqlite reports "${String(appliedMode)}"); ` +
          'continuing without it.',
      );
    }
  } catch (cause) {
    // Not necessarily a WAL-support gap — could equally be a wrong key or a corrupt file, both of
    // which still surface their own real error on the next query. Worded neutrally rather than
    // diagnosing a cause this catch can't actually distinguish.
    console.warn(`${LOG_PREFIX} could not enable WAL journal mode; continuing without it.`, cause);
  }
};

/**
 * Open the encrypted libSQL database and return a Drizzle client.
 * The encryption key comes from PATTY_DB_KEY_FILE, PATTY_DB_KEY or the OS keychain (generated
 * on first run); throws if none is available so the DB is never opened unencrypted.
 */
export const openDatabase = async (config: DbConfig): Promise<Db> =>
  openDatabaseWithKey(config, await resolveEncryptionKey(config));

/** Opens the database with a key already in hand — what `openDatabase` does after resolving one, and what the key
 *  export does after proving it. Neither migrates nor seeds: that is `bootstrap`'s. */
export const openDatabaseWithKey = async (
  config: Pick<Config, 'DB_PATH'>,
  encryptionKey: string,
  { initializeJournal = true }: { initializeJournal?: boolean } = {},
): Promise<Db> => {
  // mode 0o700 applies only when the directory is first created; pre-existing directories
  // keep their current permissions (Node does not retroactively tighten them).
  mkdirSync(dirname(config.DB_PATH), { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  // `timeout` applies to every connection libsql pools, which a PRAGMA on one connection would not.
  const client = createClient({
    url: pathToFileURL(config.DB_PATH).href,
    encryptionKey,
    timeout: NEVER_BLOCK_IN_SQLITE_MS,
  });
  if (initializeJournal) await enableWal(client);
  const db = drizzle(client, { schema });
  siblingOpeners.set(db, (busyTimeoutMs) => openSiblingClient(config, encryptionKey, busyTimeoutMs));
  return db;
};

type SiblingOpener = (busyTimeoutMs: number) => Promise<Db>;
// A `Db` does not expose the key it was opened with; the opener closes over it here, in the adapter, so nothing else
// ever holds the key just to open a second connection.
const siblingOpeners = new WeakMap<Db, SiblingOpener>();

const openSiblingClient = async (
  config: Pick<Config, 'DB_PATH'>,
  encryptionKey: string,
  busyTimeoutMs: number,
): Promise<Db> => {
  const client = createClient({ url: pathToFileURL(config.DB_PATH).href, encryptionKey, timeout: busyTimeoutMs });
  return drizzle(client, { schema });
};

/** A second, independent connection to the same database file, waiting at most `busyTimeoutMs` for a lock. libsql
 *  replaces a client's connection after every transaction, so anything that needs one stable connection (SQLite's
 *  `data_version` is per connection) or must not disturb the engine's own (a short lock wait) takes this one. A
 *  `data_version` reader never runs a transaction on it. Close it with `closeDatabase`. */
export const openSibling = (db: Db, busyTimeoutMs: number): Promise<Db> => {
  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0) {
    return Promise.reject(
      new RangeError(`${LOG_PREFIX} busyTimeoutMs must be a non-negative integer, got ${busyTimeoutMs}`),
    );
  }
  const open = siblingOpeners.get(db);
  if (!open) return Promise.reject(new Error(`${LOG_PREFIX} this database handle was not opened by openDatabase`));
  return open(busyTimeoutMs);
};

/** The connection an engine's write transactions run on, one per database handle: closed with it. */
type WriteSide = { connection: Promise<Db> | undefined; closed: boolean; runner: WriteRunner | undefined };

const writeSides = new WeakMap<Db, WriteSide>();

const closeClient = (db: Db): void => {
  (db as Db & { $client?: ReturnType<typeof createClient> }).$client?.close();
};

/** Releases the libSQL connection a short-lived process (the CLI) opened, so it can end by itself, and the write
 *  connection that goes with it. Drizzle keeps the client on `$client` at runtime without typing it on
 *  `LibSQLDatabase`. */
export const closeDatabase = (db: Db): void => {
  const side = writeSides.get(db);
  if (side) {
    side.closed = true;
    void side.connection?.then(closeClient, () => undefined);
    side.connection = undefined;
  }
  closeClient(db);
};

/** The effect engine's `TransactionRunner` port over libSQL, as this adapter builds it. */
type WriteRunner = ReturnType<typeof serializeTransactions<Tx>>;

const writeSideOf = (db: Db): WriteSide => {
  const existing = writeSides.get(db);
  if (existing) return existing;
  const created: WriteSide = { connection: undefined, closed: false, runner: undefined };
  writeSides.set(db, created);
  return created;
};

const writeConnection = (db: Db, side: WriteSide): Promise<Db> => {
  if (side.closed) return Promise.reject(new Error(`${LOG_PREFIX} this database handle is closed`));
  // A handle `openDatabase` did not open (a test's own client) has no way to open a sibling: it writes on itself.
  if (!siblingOpeners.has(db)) return Promise.resolve(db);
  return (side.connection ??= openSibling(db, NEVER_BLOCK_IN_SQLITE_MS).catch((cause: unknown) => {
    side.connection = undefined;
    throw cause;
  }));
};

// libsql 0.18 leaves a statement that failed with SQLITE_BUSY unfinished on its pooled connection until the garbage
// collector finalizes it, and every later COMMIT on that connection fails with "SQL statements in progress". The
// write connection is only the runner's own, so a busy failure retires it and the next attempt opens a clean one.
const retireWriteConnection = (side: WriteSide, failed: Db): void => {
  side.connection = undefined;
  closeClient(failed);
};

/** Adapts libSQL Drizzle's `Db.transaction` to the effect engine's `TransactionRunner` port: `runEffects` and
 *  `runEffectsSequence` call `runInTransaction` and never name `Db.transaction` directly; this is the one place, at
 *  the composition root's binding, that still does. One runner per handle, so one transaction at a time per process,
 *  on a write connection of its own that never waits for a lock. */
export const createTransactionRunner = (db: Db): WriteRunner => {
  const side = writeSideOf(db);
  side.runner ??= serializeTransactions({
    runInTransaction: async <T>(work: (tx: Tx) => Promise<T>): Promise<T> => {
      const writing = await writeConnection(db, side);
      try {
        return await writing.transaction(work);
      } catch (cause) {
        if (isSqliteBusy(cause) && writing !== db) retireWriteConnection(side, writing);
        throw cause;
      }
    },
  });
  return side.runner;
};
