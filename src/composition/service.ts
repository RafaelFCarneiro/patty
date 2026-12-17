import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { err, ok, ResultAsync, type Result } from 'neverthrow';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import * as serviceControllers from '../controllers/service.js';
import type { ServiceDeps, ServiceHost } from '../controllers/deps.js';
import { CLI_MESSAGES } from '../diplomat/cli/messages.js';
import { bootstrap } from '../diplomat/db/bootstrap.js';
import {
  closeDatabase,
  findEncryptionKey,
  keychainHoldsKey,
  openDatabase,
  openDatabaseWithKey,
  type Db,
} from '../diplomat/db/driver.js';
import { countRowsOnCopy, databaseExists } from '../diplomat/db/database-files.js';
import { withExclusiveLock } from '../diplomat/db/file-lock.js';
import { lastAppliedMillis, readJournal } from '../diplomat/db/migration-journal.js';
import { usersRepo } from '../diplomat/db/repos/users.js';
import { launchdHost } from '../diplomat/service/launchd.js';
import { serviceStore } from '../diplomat/service/store.js';
import { waitForPortFree } from '../diplomat/service/stopped.js';
import { systemdHost } from '../diplomat/service/systemd.js';
import { taskHost } from '../diplomat/service/task.js';
import { isClaimed } from '../logic/auth/owner.js';
import { isBesideData } from '../logic/export-destination.js';
import { isOwnerOnlyMode } from '../logic/key-import.js';
import { OWNER_USER_ID } from '../models/auth/owner.js';
import { databaseAheadMessage } from '../models/database.js';
import { reasonOf } from '../models/error.js';
import { PRIVATE_DIRECTORY_MODE } from '../models/export.js';
import {
  SERVICE_ENV_VAR,
  SERVICE_LOCK_RETRY_MS,
  SERVICE_LOCK_WAIT_MS,
  SERVICE_STOP_POLL_MS,
  SERVICE_STOP_WAIT_MS,
  ServicePlatform,
  serviceErrors,
  type ServiceError,
  type ServiceManifest,
  type ServiceObservation,
} from '../models/service.js';
import {
  keyFileInServiceReason,
  keyFileSharedReason,
  serviceErrorMessage,
  serviceFollowFailedMessage,
  serviceLockTimeoutMessage,
} from '../diplomat/cli/service-messages.js';

const PLATFORMS: Partial<Record<NodeJS.Platform, ServicePlatform>> = {
  darwin: ServicePlatform.enum.launchd,
  linux: ServicePlatform.enum.systemd,
  win32: ServicePlatform.enum.task,
};

/** No uid outside POSIX; launchd only runs where there is one. */
const NO_UID = 0;

const HOSTS = {
  [ServicePlatform.enum.launchd]: () => launchdHost(process.getuid?.() ?? NO_UID),
  [ServicePlatform.enum.systemd]: () => systemdHost(),
  [ServicePlatform.enum.task]: () => taskHost(),
} as const satisfies Record<ServicePlatform, () => ServiceHost>;

const servicePlatformOf = (os: NodeJS.Platform): Result<ServicePlatform, ServiceError> => {
  const platform = PLATFORMS[os];
  return platform === undefined ? err(serviceErrors.platformUnsupported(os)) : ok(platform);
};

type ServiceConfig = Pick<
  Config,
  | 'DB_PATH'
  | 'PATTY_DB_KEY'
  | 'PATTY_DB_KEY_FILE'
  | 'KEY_LOCK_PATH'
  | 'PORT'
  | 'SERVICE_DIRECTORY'
  | 'SERVICE_LOCK_PATH'
>;

/** Reads from the database as it is — never migrated, so a service command changes nothing a service still uses. */
const readUnmigrated = async <T>(config: ServiceConfig, read: (db: Db) => Promise<T>): Promise<T | undefined> => {
  if (!databaseExists(config.DB_PATH)) return undefined;
  // Finds a key, never makes one: a probe must not leave a new keychain key that a later key import would refuse.
  const key = await findEncryptionKey(config);
  if (key === null) return undefined;
  const db = await openDatabaseWithKey(config, key);
  try {
    return await read(db);
  } finally {
    closeDatabase(db);
  }
};

/** The service's database, opened with the service's key file when it has one, else this process's key source. */
const configOf = (config: ServiceConfig, dbPath: string, keyFile: string | undefined): ServiceConfig => ({
  ...config,
  DB_PATH: dbPath,
  ...(keyFile === undefined ? {} : { PATTY_DB_KEY: undefined, PATTY_DB_KEY_FILE: keyFile }),
});

/** A database this process cannot open is an unknown migration, never a failed `status` or `check_hosting`. */
const appliedMigrationOf = (config: ServiceConfig, manifest: ServiceManifest): Promise<number | undefined> =>
  readUnmigrated(configOf(config, manifest.dbPath, manifest.keyFile), lastAppliedMillis).catch(() => undefined);

const ownerClaimedWith = async (config: ServiceConfig): Promise<boolean> =>
  isClaimed((await readUnmigrated(config, (db) => usersRepo(db).findById(OWNER_USER_ID))) ?? null);

/** The service starts with none of this process's environment, so only a key the keychain holds reaches it. */
const keychainServesKey = (config: ServiceConfig): Promise<boolean> =>
  config.PATTY_DB_KEY !== undefined || config.PATTY_DB_KEY_FILE !== undefined
    ? Promise.resolve(false)
    : keychainHoldsKey().catch(() => false);

const realOrSelf = (path: string): string => (existsSync(path) ? realpathSync(path) : path);

/** Both where the path is named and where it leads: a link to a file inside `directory` is inside it too. */
const isUnder = (directory: string, path: string): boolean =>
  [dirname(path), dirname(realOrSelf(path))].some((parent) => isBesideData(realOrSelf(directory), realOrSelf(parent)));

/** Why the key file may not sit where it is, beside the database or among the service's files; null when it may. */
const keyPlacementReason = (config: ServiceConfig, keyFile: string): string | null => {
  if (isUnder(dirname(config.DB_PATH), keyFile)) return CLI_MESSAGES.keyBesideData(dirname(keyFile));
  return isUnder(config.SERVICE_DIRECTORY, keyFile) ? keyFileInServiceReason(dirname(keyFile)) : null;
};

/** The key file must be this OS user's alone, away from the data, and must open the database (on a private copy). */
const proveKeyFile = async (config: ServiceConfig, path: string): Promise<Result<void, string>> => {
  try {
    const misplaced = keyPlacementReason(config, path);
    if (misplaced !== null) return err(misplaced);
    if (!isOwnerOnlyMode(statSync(path).mode)) return err(keyFileSharedReason(path));
    const key = await findEncryptionKey({ ...config, PATTY_DB_KEY: undefined, PATTY_DB_KEY_FILE: path });
    if (key !== null && databaseExists(config.DB_PATH)) await countRowsOnCopy(config.DB_PATH, key);
    return ok(undefined);
  } catch (cause) {
    return err(reasonOf(cause));
  }
};

const storeFor = (config: ServiceConfig) =>
  serviceStore(config.SERVICE_DIRECTORY, { readJournal, npmCli: process.env.npm_execpath });

const lockFor =
  (config: ServiceConfig) =>
  <T>(work: () => Promise<T>): Promise<T> => {
    mkdirSync(dirname(config.SERVICE_LOCK_PATH), { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
    return withExclusiveLock(
      config.SERVICE_LOCK_PATH,
      {
        waitMs: SERVICE_LOCK_WAIT_MS,
        retryMs: SERVICE_LOCK_RETRY_MS,
        timeoutMessage: serviceLockTimeoutMessage(config.SERVICE_LOCK_PATH),
      },
      work,
    );
  };

const serviceDepsFor = (config: ServiceConfig, platform: ServicePlatform): ServiceDeps => ({
  host: HOSTS[platform](),
  store: storeFor(config),
  version,
  nodePath: process.execPath,
  port: config.PORT,
  dbPath: config.DB_PATH,
  ownerClaimed: (keyFile) => ownerClaimedWith(configOf(config, config.DB_PATH, keyFile)),
  keychainHoldsKey: () => keychainServesKey(config),
  proveKeyFile: (path) => proveKeyFile(config, path),
  databaseAppliedMigration: (manifest) => appliedMigrationOf(config, manifest),
  withLock: lockFor(config),
  waitForPortFree: (port) => waitForPortFree(port, SERVICE_STOP_WAIT_MS, SERVICE_STOP_POLL_MS),
});

/** The service commands' dependencies on this OS, or why there is no service here. */
/** Every service command replaces or deletes inside `SERVICE_DIRECTORY`, so none runs with the database there. */
export const serviceDeps = (config: ServiceConfig): Result<ServiceDeps, ServiceError> =>
  isUnder(config.SERVICE_DIRECTORY, config.DB_PATH)
    ? err(serviceErrors.databaseInServiceFolder(config.DB_PATH))
    : servicePlatformOf(process.platform).map((platform) => serviceDepsFor(config, platform));

/** What `check_hosting` reads about the service, on the database the server already has open when it is the
 *  service's. */
export const serviceObserver = (config: ServiceConfig) => (db: Db) => (): Promise<ServiceObservation> =>
  servicePlatformOf(process.platform).match(
    (platform) =>
      serviceControllers.observe({
        host: HOSTS[platform](),
        store: storeFor(config),
        databaseAppliedMigration: (manifest) =>
          manifest.dbPath === config.DB_PATH ? lastAppliedMillis(db) : appliedMigrationOf(config, manifest),
      }),
    () => Promise.resolve({ installed: false }),
  );

/** Closed however the migration ends, a thrown failure included: the start that follows opens its own. */
const migrateAndClose = async (db: Db): Promise<Result<void, string>> => {
  try {
    return (await bootstrap(db)).mapErr(({ version: newer }) => databaseAheadMessage(newer)).map(() => undefined);
  } finally {
    closeDatabase(db);
  }
};

export const migrateOnce = (config: ServiceConfig): ResultAsync<void, string> =>
  ResultAsync.fromPromise(openDatabase(config), reasonOf).andThen((db) => new ResultAsync(migrateAndClose(db)));

/**
 * Before a stdio start (or a command) migrates: brings an installed, older service up to this version.
 * It never stops the start: a failure is one line on stderr, and `service status` and `check_hosting` say the
 * service is older than the database. The service itself never follows anyone.
 */
export const followService = async (config: ServiceConfig & Pick<Config, typeof SERVICE_ENV_VAR>): Promise<void> => {
  if (config[SERVICE_ENV_VAR] !== undefined) return;
  try {
    const deps = serviceDeps(config);
    if (deps.isErr()) return;
    const followed = await serviceControllers.follow(deps.value, () => migrateOnce(config));
    if (followed.isErr()) console.error(serviceFollowFailedMessage(serviceErrorMessage(followed.error)));
  } catch (cause) {
    console.error(serviceFollowFailedMessage(reasonOf(cause)));
  }
};
