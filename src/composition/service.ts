import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { sql } from 'drizzle-orm';
import { err, ok, ResultAsync, type Result } from 'neverthrow';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import * as serviceControllers from '../controllers/service.js';
import type { ServiceDeps, ServiceHost } from '../controllers/deps.js';
import { bootstrap } from '../diplomat/db/bootstrap.js';
import {
  closeDatabase,
  findEncryptionKey,
  keychainHoldsKey,
  openDatabase,
  openDatabaseWithKey,
  type Db,
} from '../diplomat/db/driver.js';
import { databaseExists } from '../diplomat/db/database-files.js';
import { withExclusiveLock } from '../diplomat/db/file-lock.js';
import { lastAppliedMillis } from '../diplomat/db/migration-journal.js';
import { usersRepo } from '../diplomat/db/repos/users.js';
import { launchdHost } from '../diplomat/service/launchd.js';
import { serviceStore } from '../diplomat/service/store.js';
import { systemdHost } from '../diplomat/service/systemd.js';
import { taskHost } from '../diplomat/service/task.js';
import { isClaimed } from '../logic/auth/owner.js';
import { isOwnerOnlyMode } from '../logic/service/state.js';
import { OWNER_USER_ID } from '../models/auth/owner.js';
import { databaseAheadMessage } from '../models/database.js';
import { reasonOf } from '../models/error.js';
import { PRIVATE_DIRECTORY_MODE } from '../models/export.js';
import { LOG_PREFIX } from '../models/package.js';
import {
  SERVICE_ENV_VAR,
  SERVICE_LOCK_RETRY_MS,
  SERVICE_LOCK_WAIT_MS,
  ServicePlatform,
  serviceErrors,
  type ServiceError,
  type ServiceObservation,
} from '../models/service.js';
import { serviceErrorMessage, serviceFollowFailedMessage } from '../diplomat/cli/service-messages.js';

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

export const servicePlatformOf = (os: NodeJS.Platform): Result<ServicePlatform, ServiceError> => {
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
  const db = await openDatabase(config);
  try {
    return await read(db);
  } finally {
    closeDatabase(db);
  }
};

const keychainAnswers = (): Promise<boolean> =>
  keychainHoldsKey().then(
    () => true,
    () => false,
  );

/** The key file must be this OS user's alone and must open the database. */
const proveKeyFile = async (config: ServiceConfig, path: string): Promise<Result<void, string>> => {
  try {
    if (!isOwnerOnlyMode(statSync(path).mode))
      return err(`${path} is readable by other users: make it owner-only (chmod 600)`);
    const key = await findEncryptionKey({ ...config, PATTY_DB_KEY: undefined, PATTY_DB_KEY_FILE: path });
    if (key === null || !databaseExists(config.DB_PATH)) return ok(undefined);
    const db = await openDatabaseWithKey(config, key);
    try {
      await db.run(sql`SELECT count(*) FROM sqlite_master`);
      return ok(undefined);
    } finally {
      closeDatabase(db);
    }
  } catch (cause) {
    return err(reasonOf(cause));
  }
};

const lockFor =
  (config: ServiceConfig) =>
  <T>(work: () => Promise<T>): Promise<T> => {
    mkdirSync(dirname(config.SERVICE_LOCK_PATH), { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
    return withExclusiveLock(
      config.SERVICE_LOCK_PATH,
      {
        waitMs: SERVICE_LOCK_WAIT_MS,
        retryMs: SERVICE_LOCK_RETRY_MS,
        timeoutMessage: `${LOG_PREFIX} another process is updating the background service (lock ${config.SERVICE_LOCK_PATH}).`,
      },
      work,
    );
  };

export const serviceDepsFor = (config: ServiceConfig, platform: ServicePlatform): ServiceDeps => ({
  host: HOSTS[platform](),
  store: serviceStore(config.SERVICE_DIRECTORY),
  version,
  nodePath: process.execPath,
  port: config.PORT,
  dbPath: config.DB_PATH,
  ownerClaimed: async () =>
    isClaimed((await readUnmigrated(config, (db) => usersRepo(db).findById(OWNER_USER_ID))) ?? null),
  keychainAvailable: keychainAnswers,
  proveKeyFile: (path) => proveKeyFile(config, path),
  databaseAppliedMigration: () => readUnmigrated(config, lastAppliedMillis),
  withLock: lockFor(config),
});

/** The service commands' dependencies on this OS, or why there is no service here. */
export const serviceDeps = (config: ServiceConfig): Result<ServiceDeps, ServiceError> =>
  servicePlatformOf(process.platform).map((platform) => serviceDepsFor(config, platform));

/** What `check_hosting` reads about the service, on the database the server already has open. */
export const serviceObserver = (config: ServiceConfig) => (db: Db) => (): Promise<ServiceObservation> =>
  servicePlatformOf(process.platform).match(
    (platform) =>
      serviceControllers.observe(HOSTS[platform](), serviceStore(config.SERVICE_DIRECTORY), () =>
        lastAppliedMillis(db),
      ),
    () => Promise.resolve({ installed: false }),
  );

const migrateOnce = (config: ServiceConfig): ResultAsync<void, string> =>
  ResultAsync.fromPromise(openDatabase(config), reasonOf).andThen((db) =>
    bootstrap(db)
      .mapErr(({ version: newer }) => databaseAheadMessage(newer))
      .map(() => closeDatabase(db))
      .orElse((reason) => {
        closeDatabase(db);
        return err(reason);
      }),
  );

/**
 * Before a stdio start (or a command) migrates: brings an installed, older service up to this version (ADR-040 §4).
 * It never stops the start: a failure is one line on stderr, and `service status` and `check_hosting` say the
 * service is older than the database. The service itself never follows anyone.
 */
export const followService = async (config: ServiceConfig & Pick<Config, typeof SERVICE_ENV_VAR>): Promise<void> => {
  if (config[SERVICE_ENV_VAR] !== undefined) return;
  const deps = serviceDeps(config);
  if (deps.isErr()) return;
  try {
    const followed = await serviceControllers.follow(deps.value, () => migrateOnce(config));
    if (followed.isErr()) console.error(serviceFollowFailedMessage(serviceErrorMessage(followed.error)));
  } catch (cause) {
    console.error(serviceFollowFailedMessage(reasonOf(cause)));
  }
};
