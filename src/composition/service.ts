import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { err, ok, type Result } from 'neverthrow';
import { version } from '../common/build-version.js';
import { httpOrigin, LOOPBACK_HOST } from '../common/net.js';
import type { Config } from '../config.js';
import * as serviceControllers from '../controllers/service.js';
import type { ServiceDeps, ServiceHost } from '../controllers/deps.js';
import { CLI_MESSAGES } from '../diplomat/cli/messages.js';
import {
  closeDatabase,
  findEncryptionKey,
  keychainHoldsKey,
  openDatabaseWithKey,
  type Db,
} from '../diplomat/db/driver.js';
import { countRowsOnCopy, databaseExists } from '../diplomat/db/database-files.js';
import { usersRepo } from '../diplomat/db/repos/users.js';
import { HEALTH_PATH } from '../diplomat/http/auth-paths.js';
import { reportedVersion } from '../diplomat/service/health.js';
import { launchdHost } from '../diplomat/service/launchd.js';
import { serviceStore } from '../diplomat/service/store.js';
import { systemdHost } from '../diplomat/service/systemd.js';
import { taskHost } from '../diplomat/service/task.js';
import { isClaimed } from '../logic/auth/owner.js';
import { isBesideData } from '../logic/export-destination.js';
import { isOwnerOnlyMode } from '../logic/key-import.js';
import { OWNER_USER_ID } from '../models/auth/owner.js';
import { reasonOf } from '../models/error.js';
import {
  SERVICE_UPDATE_CHECK_ENV_VAR,
  ServicePlatform,
  serviceErrors,
  type ServiceError,
  type ServiceManifest,
  type ServiceObservation,
  ManifestReadKind,
  type ManifestRead,
} from '../models/service.js';
import { keyFileInServiceReason, keyFileSharedReason } from '../diplomat/cli/service-messages.js';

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
  | typeof SERVICE_UPDATE_CHECK_ENV_VAR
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
  const dataFolders = [dirname(config.DB_PATH), dirname(realOrSelf(config.DB_PATH))];
  if (dataFolders.some((folder) => isUnder(folder, keyFile))) return CLI_MESSAGES.keyBesideData(dirname(keyFile));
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

const NPX_CLI = 'npx-cli.js';

/** The npx beside npm, where npm's own folder is: the one that ran this command (`npm_execpath`), else the one that
 *  came with this Node. */
const npxCliOf = (nodePath: string, npmCli: string | undefined): string | null => {
  const nodeFolder = dirname(nodePath);
  const candidates = [
    ...(npmCli === undefined ? [] : [join(dirname(npmCli), NPX_CLI)]),
    join(nodeFolder, '..', 'lib', 'node_modules', 'npm', 'bin', NPX_CLI),
    join(nodeFolder, 'node_modules', 'npm', 'bin', NPX_CLI),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
};

/** Asked on the proxy port, which only the service serves: the main port may be a stdio sidecar's. */
const runningVersionOf = (manifest: ServiceManifest): Promise<string | undefined> =>
  reportedVersion(`${httpOrigin(LOOPBACK_HOST, manifest.proxyPort)}${HEALTH_PATH}`);

const serviceDepsFor = (config: ServiceConfig, platform: ServicePlatform): ServiceDeps => ({
  host: HOSTS[platform](),
  store: serviceStore(config.SERVICE_DIRECTORY),
  version,
  nodePath: process.execPath,
  npxCli: npxCliOf(process.execPath, process.env.npm_execpath),
  updateCheck: config[SERVICE_UPDATE_CHECK_ENV_VAR],
  port: config.PORT,
  dbPath: config.DB_PATH,
  ownerClaimed: (keyFile) => ownerClaimedWith(configOf(config, config.DB_PATH, keyFile)),
  keychainHoldsKey: () => keychainServesKey(config),
  proveKeyFile: (path) => proveKeyFile(config, path),
  runningVersion: runningVersionOf,
});

/** The service commands' dependencies on this OS, or why there is no service here. `remove` deletes inside
 *  `SERVICE_DIRECTORY`, so no command runs with the database there. */
export const serviceDeps = (config: ServiceConfig): Result<ServiceDeps, ServiceError> =>
  isUnder(config.SERVICE_DIRECTORY, config.DB_PATH)
    ? err(serviceErrors.databaseInServiceFolder(config.DB_PATH))
    : servicePlatformOf(process.platform).map((platform) => serviceDepsFor(config, platform));

/** What a stdio sidecar reads before taking the main port: the manifest alone, so nothing is spawned or probed. */
export const serviceManifestReader = (config: Pick<Config, 'SERVICE_DIRECTORY'>) => (): Promise<ManifestRead> =>
  servicePlatformOf(process.platform).match(
    () => serviceStore(config.SERVICE_DIRECTORY).readManifest(),
    () => Promise.resolve({ kind: ManifestReadKind.enum.absent }),
  );

/** What `check_hosting` reads about the service. */
export const serviceObserver = (config: Pick<Config, 'SERVICE_DIRECTORY'>) => (): Promise<ServiceObservation> =>
  servicePlatformOf(process.platform).match(
    (platform) =>
      serviceControllers.observe({
        host: HOSTS[platform](),
        store: serviceStore(config.SERVICE_DIRECTORY),
        runningVersion: runningVersionOf,
      }),
    () => Promise.resolve({ installed: false }),
  );
