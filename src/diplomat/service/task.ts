import { ok, ResultAsync } from 'neverthrow';
import type { ServiceHost } from '../../controllers/deps.js';
import { SERVICE_UNIT_NAME, ServicePlatform } from '../../models/service.js';
import { execCommand, succeeded, type Exec } from './exec.js';
import { UTF16_BOM, removeUnitFile, writeUnitFile } from './unit-file.js';

const SCHTASKS = 'schtasks';
const TASK = SERVICE_UNIT_NAME[ServicePlatform.enum.task];
const RUNNING = '"Running"';
const UTF16 = 'utf16le';

/** A logon Scheduled Task for this user, registered from its XML (`/Create /XML`, replaced in place by `/F`). */
export const taskHost = (exec: Exec = execCommand): ServiceHost => {
  const schtasks = (...args: string[]) => new ResultAsync(succeeded(exec(SCHTASKS, args)));
  return {
    platform: ServicePlatform.enum.task,
    install: async (unit) =>
      new ResultAsync(writeUnitFile({ ...unit, contents: `${UTF16_BOM}${unit.contents}` }, UTF16)).andThen(() =>
        schtasks('/Create', '/TN', TASK, '/XML', unit.path, '/F'),
      ),
    start: async () => schtasks('/Run', '/TN', TASK),
    stop: async () => schtasks('/End', '/TN', TASK),
    remove: async (unit) => schtasks('/Delete', '/TN', TASK, '/F').andThen(() => new ResultAsync(removeUnitFile(unit))),
    status: async () =>
      (await exec(SCHTASKS, ['/Query', '/TN', TASK, '/FO', 'CSV', '/NH'])).match(
        (row) => ({ registered: true, running: row.includes(RUNNING) }),
        () => ({ registered: false, running: false }),
      ),
    enableLinger: async () => ok(undefined),
  };
};
