import { err, type Result } from 'neverthrow';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import {
  latestCheckFailedMessage,
  serviceDatabaseAheadMessage,
  serviceNewerPublishedMessage,
  serviceWaitingMessage,
} from '../diplomat/cli/service-messages.js';
import { DEFAULT_MIGRATIONS_FOLDER } from '../diplomat/db/bootstrap.js';
import type { Db } from '../diplomat/db/driver.js';
import { checkDatabaseNotAheadOf, newestKnownMigration } from '../diplomat/db/version-guard.js';
import { execCommandWithin } from '../diplomat/service/exec.js';
import { latestPublished } from '../diplomat/service/npm.js';
import { serviceStore } from '../diplomat/service/store.js';
import { isNewerPublished } from '../logic/service/state.js';
import { reasonOf } from '../models/error.js';
import { EXIT_OK } from '../models/startup.js';
import {
  SERVICE_DATABASE_CHECK_INTERVAL_MS,
  SERVICE_ENV_VAR,
  SERVICE_LATEST_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_JITTER_MS,
  SERVICE_LATEST_CHECK_TIMEOUT_MS,
  SERVICE_LATEST_FIRST_CHECK_MS,
  SERVICE_RESTART_EXIT_CODE,
  SERVICE_UPDATE_CHECK_ENV_VAR,
  SERVICE_WAITING_CHECK_INTERVAL_MS,
  ServiceUpdateCheck,
} from '../models/service.js';

export type ServiceWatchDeps = {
  version: string;
  updateCheck: ServiceUpdateCheck;
  isDatabaseAhead: () => Promise<boolean>;
  latestVersion: () => Promise<Result<string, string>>;
  /** Shuts the service down gracefully and exits with the restart code. */
  restart: () => void;
  log: (line: string) => void;
  /** In [0, 1): spreads the npm checks of many installs over the jitter window. */
  random: () => number;
};

/** `stop` ends the timers. `isWriteRefused` runs the database check before a write: ahead, the service hands over
 *  at once, and every write from then on is refused. */
export type ServiceWatch = { stop: () => void; isWriteRefused: () => Promise<boolean> };

type WatchState = {
  database?: NodeJS.Timeout;
  latest?: NodeJS.Timeout;
  stopped: boolean;
  handedOver: boolean;
  failing: boolean;
};

const stopAll = (state: WatchState): void => {
  state.stopped = true;
  clearInterval(state.database);
  clearTimeout(state.latest);
};

const handOver = (deps: ServiceWatchDeps, state: WatchState, message: string): void => {
  if (state.stopped) return;
  stopAll(state);
  state.handedOver = true;
  deps.log(message);
  deps.restart();
};

/** A database read that throws says nothing about its version: the next check asks again. */
const checkDatabase = async (deps: ServiceWatchDeps, state: WatchState): Promise<boolean> => {
  const ahead = await Promise.resolve()
    .then(deps.isDatabaseAhead)
    .catch(() => false);
  if (ahead) handOver(deps, state, serviceDatabaseAheadMessage(deps.version));
  return ahead;
};

/** A hand-over that began while this check waited for the database refuses the write too. */
const isWriteRefused = async (deps: ServiceWatchDeps, state: WatchState): Promise<boolean> =>
  state.handedOver || (await checkDatabase(deps, state)) || state.handedOver;

const askLatest = (deps: Pick<ServiceWatchDeps, 'latestVersion'>): Promise<Result<string, string>> =>
  Promise.resolve()
    .then(deps.latestVersion)
    .catch((e: unknown) => err(reasonOf(e)));

/** npm's latest when it is newer than this version; a failure is logged once per streak. */
const newerPublished = async (
  deps: Pick<ServiceWatchDeps, 'version' | 'latestVersion' | 'log'>,
  streak: { failing: boolean },
): Promise<string | undefined> => {
  const latest = await askLatest(deps);
  if (latest.isErr()) {
    if (!streak.failing) deps.log(latestCheckFailedMessage(latest.error));
    streak.failing = true;
    return undefined;
  }
  streak.failing = false;
  return isNewerPublished(deps.version, latest.value) ? latest.value : undefined;
};

const checkLatest = async (deps: ServiceWatchDeps, state: WatchState): Promise<void> => {
  const newer = await newerPublished(deps, state);
  if (newer !== undefined) handOver(deps, state, serviceNewerPublishedMessage(deps.version, newer));
};

const scheduleLatest = (deps: ServiceWatchDeps, state: WatchState, delayMs: number): void => {
  const jitter = Math.floor(deps.random() * SERVICE_LATEST_CHECK_JITTER_MS);
  state.latest = setTimeout(() => {
    void checkLatest(deps, state).finally(() => {
      if (!state.stopped) scheduleLatest(deps, state, SERVICE_LATEST_CHECK_INTERVAL_MS);
    });
  }, delayMs + jitter).unref();
};

/** The service's two checks, on timers that never keep the process alive; `stop` ends them. */
export const startServiceWatch = (deps: ServiceWatchDeps): ServiceWatch => {
  const state: WatchState = { stopped: false, handedOver: false, failing: false };
  state.database = setInterval(() => void checkDatabase(deps, state), SERVICE_DATABASE_CHECK_INTERVAL_MS).unref();
  if (deps.updateCheck === ServiceUpdateCheck.enum.on) scheduleLatest(deps, state, SERVICE_LATEST_FIRST_CHECK_MS);
  return { stop: () => stopAll(state), isWriteRefused: () => isWriteRefused(deps, state) };
};

export type ServiceWaitDeps = Pick<ServiceWatchDeps, 'version' | 'latestVersion' | 'log'> & {
  remember: () => Promise<void>;
  forget: () => Promise<void>;
  exit: () => void;
};

export type ServiceWait = { stop: () => void; forgotten: () => Promise<void> };

const ignoreFailure = (): undefined => undefined;

/** A service that started older than its database: its listeners stay closed, and it asks npm on a timer that keeps
 *  the process alive until a newer version exists, then exits with the restart code. */
export const waitForNewerVersion = (deps: ServiceWaitDeps): ServiceWait => {
  const state = { failing: false, handingOver: false, stopped: false };
  deps.log(serviceWaitingMessage(deps.version));
  const remembered = deps.remember().catch(ignoreFailure);
  const forgotten = (): Promise<void> => remembered.then(deps.forget).catch(ignoreFailure);
  const timer = setInterval(() => {
    void newerPublished(deps, state).then(async (newer) => {
      if (newer === undefined || state.handingOver || state.stopped) return;
      state.handingOver = true;
      clearInterval(timer);
      deps.log(serviceNewerPublishedMessage(deps.version, newer));
      await forgotten();
      if (!state.stopped) deps.exit();
    });
  }, SERVICE_WAITING_CHECK_INTERVAL_MS);
  // A stop (a signal) wins over a pending answer or cleanup: the unit must not restart a service being stopped.
  const stop = (): void => {
    state.stopped = true;
    clearInterval(timer);
  };
  return { stop, forgotten };
};

const npmLatest = (): Promise<Result<string, string>> =>
  latestPublished(process.env.npm_execpath, execCommandWithin(SERVICE_LATEST_CHECK_TIMEOUT_MS));

const logLine = (line: string): void => console.error(line);

/** A service whose start found its database ahead waits instead of exiting: an exit would restart it on the same
 *  version npm serves. A signal ends the wait cleanly. */
export const waitIfServiceBehind = (config: Pick<Config, typeof SERVICE_ENV_VAR | 'SERVICE_DIRECTORY'>): boolean => {
  if (config[SERVICE_ENV_VAR] === undefined) return false;
  const store = serviceStore(config.SERVICE_DIRECTORY);
  const waiting = waitForNewerVersion({
    version,
    latestVersion: npmLatest,
    log: logLine,
    remember: () => store.writeWaiting(version),
    forget: () => store.removeWaiting(),
    exit: () => process.exit(SERVICE_RESTART_EXIT_CODE),
  });
  const end = (): void => {
    waiting.stop();
    void waiting.forgotten().finally(() => process.exit(EXIT_OK));
  };
  process.on('SIGINT', end);
  process.on('SIGTERM', end);
  return true;
};

export const watchIfService = (
  config: Pick<Config, typeof SERVICE_ENV_VAR | typeof SERVICE_UPDATE_CHECK_ENV_VAR | 'SERVICE_DIRECTORY'>,
  db: Db,
  restart: () => void,
): ServiceWatch | null => {
  if (config[SERVICE_ENV_VAR] === undefined) return null;
  void serviceStore(config.SERVICE_DIRECTORY).removeWaiting().catch(ignoreFailure);
  const newestKnown = newestKnownMigration(DEFAULT_MIGRATIONS_FOLDER);
  return startServiceWatch({
    version,
    updateCheck: config[SERVICE_UPDATE_CHECK_ENV_VAR] ?? ServiceUpdateCheck.enum.on,
    isDatabaseAhead: () =>
      checkDatabaseNotAheadOf(db, newestKnown).match(
        () => false,
        () => true,
      ),
    latestVersion: npmLatest,
    restart,
    log: logLine,
    random: Math.random,
  });
};
