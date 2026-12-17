import type { Result } from 'neverthrow';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import { DEFAULT_MIGRATIONS_FOLDER } from '../diplomat/db/bootstrap.js';
import type { Db } from '../diplomat/db/driver.js';
import { checkDatabaseNotAhead } from '../diplomat/db/version-guard.js';
import { execCommandWithin } from '../diplomat/service/exec.js';
import { latestPublished } from '../diplomat/service/npm.js';
import { restartReasonOf } from '../logic/service/state.js';
import {
  SERVICE_DATABASE_CHECK_INTERVAL_MS,
  SERVICE_ENV_VAR,
  SERVICE_LATEST_CHECK_TIMEOUT_MS,
  SERVICE_UPDATE_CHECK_ENV_VAR,
  SERVICE_LATEST_CHECK_INTERVAL_MS,
  SERVICE_LATEST_CHECK_JITTER_MS,
  SERVICE_LATEST_FIRST_CHECK_MS,
  ServiceUpdateCheck,
  type ServiceRestartReason,
} from '../models/service.js';
import { latestCheckFailedMessage, serviceRestartMessage } from '../diplomat/cli/service-messages.js';

/** What the running service watches, and what it does once a newer version should take over. */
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

type Timers = { database?: NodeJS.Timeout; latest?: NodeJS.Timeout; stopped: boolean; failing: boolean };

const unref = (timer: NodeJS.Timeout): NodeJS.Timeout => timer.unref();

const stopAll = (timers: Timers): void => {
  timers.stopped = true;
  clearInterval(timers.database);
  clearTimeout(timers.latest);
};

const handOver = (deps: ServiceWatchDeps, timers: Timers, reason: ServiceRestartReason, latest?: string): void => {
  if (timers.stopped) return;
  stopAll(timers);
  deps.log(serviceRestartMessage(reason, deps.version, latest));
  deps.restart();
};

const checkDatabase = async (deps: ServiceWatchDeps, timers: Timers): Promise<void> => {
  const reason = restartReasonOf({ databaseAhead: await deps.isDatabaseAhead(), own: deps.version, latest: undefined });
  if (reason !== null) handOver(deps, timers, reason);
};

/** A failure is logged once per streak, never per tick; the next success ends the streak. */
const checkLatest = async (deps: ServiceWatchDeps, timers: Timers): Promise<void> => {
  const latest = await deps.latestVersion();
  if (latest.isErr()) {
    if (!timers.failing) deps.log(latestCheckFailedMessage(latest.error));
    timers.failing = true;
    return;
  }
  timers.failing = false;
  const reason = restartReasonOf({ databaseAhead: false, own: deps.version, latest: latest.value });
  if (reason !== null) handOver(deps, timers, reason, latest.value);
};

const scheduleLatest = (deps: ServiceWatchDeps, timers: Timers, delayMs: number): void => {
  const jitter = Math.floor(deps.random() * SERVICE_LATEST_CHECK_JITTER_MS);
  timers.latest = unref(
    setTimeout(() => {
      void checkLatest(deps, timers).finally(() => {
        if (!timers.stopped) scheduleLatest(deps, timers, SERVICE_LATEST_CHECK_INTERVAL_MS);
      });
    }, delayMs + jitter),
  );
};

/**
 * In the background service only: every minute, whether a newer version migrated the database; every six hours
 * (unless turned off), whether npm publishes a newer version. Either hands over to the unit, which restarts the
 * service on npm's latest. The timers never keep the process alive, and `stop` ends them.
 */
export const startServiceWatch = (deps: ServiceWatchDeps): ServiceWatch => {
  const timers: Timers = { stopped: false, failing: false };
  timers.database = unref(setInterval(() => void checkDatabase(deps, timers), SERVICE_DATABASE_CHECK_INTERVAL_MS));
  if (deps.updateCheck === ServiceUpdateCheck.enum.on) scheduleLatest(deps, timers, SERVICE_LATEST_FIRST_CHECK_MS);
  return { stop: () => stopAll(timers) };
};

/** Starts the watch when this process is the background service; any other http start watches nothing. */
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
        // A read that fails says nothing about the database's version: the next tick asks again.
        isDatabaseAhead: () =>
          checkDatabaseNotAhead(db, DEFAULT_MIGRATIONS_FOLDER)
            .match(
              () => false,
              () => true,
            )
            .catch(() => false),
        latestVersion: () =>
          latestPublished(process.env.npm_execpath, execCommandWithin(SERVICE_LATEST_CHECK_TIMEOUT_MS)),
        restart,
        log: (line) => console.error(line),
        random: Math.random,
      });
