import { err, ok, type Result } from 'neverthrow';
import { sleep } from '../../common/time.js';
import { stillRunningReason, type ServiceRuntimeState } from '../../models/service.js';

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
