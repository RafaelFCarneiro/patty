import { ok, ResultAsync } from 'neverthrow';
import type { ServiceHost } from '../../controllers/deps.js';
import { SERVICE_UNIT_NAME, ServicePlatform } from '../../models/service.js';
import { execCommand, succeeded, type Exec } from './exec.js';
import { removeUnitFile, writeUnitFile } from './unit-file.js';

const LAUNCHCTL = 'launchctl';
const LABEL = SERVICE_UNIT_NAME[ServicePlatform.enum.launchd];
const RUNNING_STATE = /^\s*state = running\s*$/m;

/** A LaunchAgent in the person's GUI session (`gui/<uid>`): `bootstrap` registers it, `kickstart` runs it. */
export const launchdHost = (uid: number, exec: Exec = execCommand): ServiceHost => {
  const domain = `gui/${uid}`;
  const target = `${domain}/${LABEL}`;
  const run = (...args: string[]) => new ResultAsync(succeeded(exec(LAUNCHCTL, args)));
  // An agent that is not loaded has nothing to boot out: that is the state wanted.
  const bootout = () => ResultAsync.fromSafePromise(exec(LAUNCHCTL, ['bootout', target]));
  return {
    platform: ServicePlatform.enum.launchd,
    // A unit registered before (an update) is booted out first: bootstrap refuses a label that is already loaded.
    install: async (unit) =>
      new ResultAsync(writeUnitFile(unit)).andThen(bootout).andThen(() => run('bootstrap', domain, unit.path)),
    start: async () => run('kickstart', target),
    // SIGTERM ends the process cleanly, and KeepAlive restarts only after a failed exit.
    stop: async () => run('kill', 'SIGTERM', target),
    remove: async (unit) => bootout().andThen(() => new ResultAsync(removeUnitFile(unit))),
    status: async () =>
      (await exec(LAUNCHCTL, ['print', target])).match(
        (printed) => ({ registered: true, running: RUNNING_STATE.test(printed) }),
        () => ({ registered: false, running: false }),
      ),
    enableLinger: async () => ok(undefined),
  };
};
