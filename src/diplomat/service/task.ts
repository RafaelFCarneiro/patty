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
import { UTF16_BOM, removeUnitFile, writeUnitFile } from './unit-file.js';

const SCHTASKS = 'schtasks';
const TASK = SERVICE_UNIT_NAME[ServicePlatform.enum.task];
const RUNNING = '"Running"';
const UTF16 = 'utf16le';

type StopWait = { waitMs: number; pollMs: number };
const STOP_WAIT: StopWait = { waitMs: SERVICE_STOP_WAIT_MS, pollMs: SERVICE_STOP_POLL_MS };

/** A logon Scheduled Task for this user, registered from its XML (`/Create /XML`, replaced in place by `/F`). */
export const taskHost = (exec: Exec = execCommand, stopWait: StopWait = STOP_WAIT): ServiceHost => {
  const schtasks = (...args: string[]) => new ResultAsync(succeeded(exec(SCHTASKS, args)));
  const status = async (): Promise<ServiceRuntimeState> =>
    (await exec(SCHTASKS, ['/Query', '/TN', TASK, '/FO', 'CSV', '/NH'])).match(
      (row) => ({ running: row.includes(RUNNING) }),
      () => ({ running: false }),
    );
  return {
    platform: ServicePlatform.enum.task,
    install: async (unit) =>
      new ResultAsync(writeUnitFile({ ...unit, contents: `${UTF16_BOM}${unit.contents}` }, UTF16)).andThen(() =>
        schtasks('/Create', '/TN', TASK, '/XML', unit.path, '/F'),
      ),
    start: async () => schtasks('/Run', '/TN', TASK),
    stop: async () =>
      schtasks('/End', '/TN', TASK).andThen(
        () => new ResultAsync(waitUntilStopped(status, stopWait.waitMs, stopWait.pollMs)),
      ),
    remove: async (unitPath) =>
      schtasks('/Delete', '/TN', TASK, '/F').andThen(() => new ResultAsync(removeUnitFile(unitPath))),
    status,
    enableLinger: async () => ok(undefined),
  };
};
