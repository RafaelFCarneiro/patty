import { ok, ResultAsync } from 'neverthrow';
import type { ServiceHost } from '../../controllers/deps.js';
import {
  SERVICE_STOP_POLL_MS,
  SERVICE_STOP_WAIT_MS,
  SERVICE_UNIT_NAME,
  ServicePlatform,
  type ServiceRuntimeState,
} from '../../models/service.js';
import { execCommand, succeeded, type Exec } from './exec.js';
import { waitUntilStopped } from './stopped.js';
import { removeUnitFile, writeUnitFile } from './unit-file.js';

const LAUNCHCTL = 'launchctl';
const LABEL = SERVICE_UNIT_NAME[ServicePlatform.enum.launchd];
const RUNNING_STATE = /^\s*state = running\s*$/m;

type StopWait = { waitMs: number; pollMs: number };
const STOP_WAIT: StopWait = { waitMs: SERVICE_STOP_WAIT_MS, pollMs: SERVICE_STOP_POLL_MS };

/** A LaunchAgent in the person's GUI session (`gui/<uid>`): `bootstrap` registers it, `kickstart` runs it. */
export const launchdHost = (uid: number, exec: Exec = execCommand, stopWait: StopWait = STOP_WAIT): ServiceHost => {
  const domain = `gui/${uid}`;
  const target = `${domain}/${LABEL}`;
  const run = (...args: string[]) => new ResultAsync(succeeded(exec(LAUNCHCTL, args)));
  // Not loaded is the state wanted: nothing to boot out.
  const bootoutIfLoaded = () => ResultAsync.fromSafePromise(exec(LAUNCHCTL, ['bootout', target]));
  const status = async (): Promise<ServiceRuntimeState> =>
    (await exec(LAUNCHCTL, ['print', target])).match(
      (printed) => ({ running: RUNNING_STATE.test(printed) }),
      () => ({ running: false }),
    );
  return {
    platform: ServicePlatform.enum.launchd,
    // bootstrap refuses a label that is already loaded, as it is on an update.
    install: async (unit) =>
      new ResultAsync(writeUnitFile(unit)).andThen(bootoutIfLoaded).andThen(() => run('bootstrap', domain, unit.path)),
    start: async () => run('kickstart', target),
    // SIGTERM ends the process cleanly, and KeepAlive restarts only after a failed exit.
    stop: async () =>
      run('kill', 'SIGTERM', target).andThen(
        () => new ResultAsync(waitUntilStopped(status, stopWait.waitMs, stopWait.pollMs)),
      ),
    remove: async (unitPath) => bootoutIfLoaded().andThen(() => new ResultAsync(removeUnitFile(unitPath))),
    status,
    enableLinger: async () => ok(undefined),
  };
};
