import { err, type Result } from 'neverthrow';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import {
  latestCheckFailedMessage,
  serviceDatabaseAheadMessage,
  serviceNewerPublishedMessage,
} from '../diplomat/cli/service-messages.js';
import { DEFAULT_MIGRATIONS_FOLDER } from '../diplomat/db/bootstrap.js';
import type { Db } from '../diplomat/db/driver.js';
import { checkDatabaseNotAhead } from '../diplomat/db/version-guard.js';
import { execCommandWithin } from '../diplomat/service/exec.js';
import { latestPublished } from '../diplomat/service/npm.js';
import { isNewerPublished } from '../logic/service/state.js';
import { reasonOf } from '../models/error.js';
import {
  SERVICE_DATABASE_CHECK_INTERVAL_MS,
  SERVICE_ENV_VAR,
  SERVICE_LATEST_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_JITTER_MS,
  SERVICE_LATEST_CHECK_TIMEOUT_MS,
  SERVICE_LATEST_FIRST_CHECK_MS,
  SERVICE_UPDATE_CHECK_ENV_VAR,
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

export type ServiceWatch = { stop: () => void };

type WatchState = { database?: NodeJS.Timeout; latest?: NodeJS.Timeout; stopped: boolean; failing: boolean };

const stopAll = (state: WatchState): void => {
  state.stopped = true;
  clearInterval(state.database);
  clearTimeout(state.latest);
};

const handOver = (deps: ServiceWatchDeps, state: WatchState, message: string): void => {
  if (state.stopped) return;
  stopAll(state);
  deps.log(message);
  deps.restart();
};

/** A database read that throws says nothing about its version: the next tick asks again. */
const checkDatabase = async (deps: ServiceWatchDeps, state: WatchState): Promise<void> => {
  const ahead = await Promise.resolve()
    .then(deps.isDatabaseAhead)
    .catch(() => false);
  if (ahead) handOver(deps, state, serviceDatabaseAheadMessage(deps.version));
};

const askLatest = (deps: ServiceWatchDeps): Promise<Result<string, string>> =>
  Promise.resolve()
    .then(deps.latestVersion)
    .catch((e: unknown) => err(reasonOf(e)));

const checkLatest = async (deps: ServiceWatchDeps, state: WatchState): Promise<void> => {
  const latest = await askLatest(deps);
  if (latest.isErr()) {
    if (!state.failing) deps.log(latestCheckFailedMessage(latest.error));
    state.failing = true;
    return;
  }
  state.failing = false;
  if (isNewerPublished(deps.version, latest.value)) {
    handOver(deps, state, serviceNewerPublishedMessage(deps.version, latest.value));
  }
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
  const state: WatchState = { stopped: false, failing: false };
  state.database = setInterval(() => void checkDatabase(deps, state), SERVICE_DATABASE_CHECK_INTERVAL_MS).unref();
  if (deps.updateCheck === ServiceUpdateCheck.enum.on) scheduleLatest(deps, state, SERVICE_LATEST_FIRST_CHECK_MS);
  return { stop: () => stopAll(state) };
};

export const watchIfService = (
  config: Pick<Config, typeof SERVICE_ENV_VAR | typeof SERVICE_UPDATE_CHECK_ENV_VAR>,
  db: Db,
  restart: () => void,
): ServiceWatch | null =>
  config[SERVICE_ENV_VAR] === undefined
    ? null
    : startServiceWatch({
        version,
        updateCheck: config[SERVICE_UPDATE_CHECK_ENV_VAR] ?? ServiceUpdateCheck.enum.on,
        isDatabaseAhead: () =>
          checkDatabaseNotAhead(db, DEFAULT_MIGRATIONS_FOLDER).match(
            () => false,
            () => true,
          ),
        latestVersion: () =>
          latestPublished(process.env.npm_execpath, execCommandWithin(SERVICE_LATEST_CHECK_TIMEOUT_MS)),
        restart,
        log: (line) => console.error(line),
        random: Math.random,
      });
