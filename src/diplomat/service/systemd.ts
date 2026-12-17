import { ResultAsync } from 'neverthrow';
import type { ServiceHost } from '../../controllers/deps.js';
import { SERVICE_UNIT_NAME, ServicePlatform } from '../../models/service.js';
import { execCommand, succeeded, type Exec } from './exec.js';
import { removeUnitFile, writeUnitFile } from './unit-file.js';

const SYSTEMCTL = 'systemctl';
const LOGINCTL = 'loginctl';
const USER_FLAG = '--user';
const UNIT = SERVICE_UNIT_NAME[ServicePlatform.enum.systemd];
const ACTIVE = 'active';
const IS_ACTIVE = 'is-active';
// `systemctl stop` returns once the unit has stopped, so no wait is needed here.

/** A systemd user unit: enabled for the person's session, started and stopped with `systemctl --user`. */
export const systemdHost = (exec: Exec = execCommand): ServiceHost => {
  const systemctl = (...args: string[]) => new ResultAsync(succeeded(exec(SYSTEMCTL, [USER_FLAG, ...args])));
  return {
    platform: ServicePlatform.enum.systemd,
    install: async (unit) =>
      new ResultAsync(writeUnitFile(unit))
        .andThen(() => systemctl('daemon-reload'))
        .andThen(() => systemctl('enable', UNIT)),
    start: async () => systemctl('start', UNIT),
    stop: async () => systemctl('stop', UNIT),
    remove: async (unitPath) =>
      systemctl('disable', '--now', UNIT)
        .andThen(() => new ResultAsync(removeUnitFile(unitPath)))
        .andThen(() => systemctl('daemon-reload')),
    status: async () => ({
      running: (await exec(SYSTEMCTL, [USER_FLAG, IS_ACTIVE, UNIT])).unwrapOr('').trim() === ACTIVE,
    }),
    enableLinger: () => succeeded(exec(LOGINCTL, ['enable-linger'])),
  };
};
