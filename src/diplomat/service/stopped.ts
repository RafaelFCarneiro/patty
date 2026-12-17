import { createServer } from 'node:net';
import { err, ok, type Result } from 'neverthrow';
import { sleep } from '../../common/time.js';
import { isPortInUse, LOOPBACK_HOST } from '../../common/net.js';
import { portStillHeldReason, stillRunningReason, type ServiceRuntimeState } from '../../models/service.js';

const pollUntil = async (
  isDone: () => Promise<boolean>,
  waitMs: number,
  pollMs: number,
  timedOut: string,
): Promise<Result<void, string>> => {
  const deadline = Date.now() + waitMs;
  while (!(await isDone())) {
    if (Date.now() >= deadline) return err(timedOut);
    await sleep(pollMs);
  }
  return ok(undefined);
};

/** Asking launchd or the Task Scheduler to stop returns before the process has exited; the stop is done once it has. */
export const waitUntilStopped = (
  status: () => Promise<ServiceRuntimeState>,
  waitMs: number,
  pollMs: number,
): Promise<Result<void, string>> =>
  pollUntil(async () => !(await status()).running, waitMs, pollMs, stillRunningReason(waitMs));

const isPortHeld = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', (cause) => resolve(isPortInUse(cause)));
    probe.listen(port, LOOPBACK_HOST, () => probe.close(() => resolve(false)));
  });

/** A platform may call the service stopped while its exiting process still holds the proxy port, which the next
 *  start would fail to bind: stopped is also nothing listening there. */
export const waitForPortFree = (port: number, waitMs: number, pollMs: number): Promise<Result<void, string>> =>
  pollUntil(async () => !(await isPortHeld(port)), waitMs, pollMs, portStillHeldReason(port, waitMs));
