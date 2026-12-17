import { err, ok, type Result } from 'neverthrow';
import { sleep } from '../../common/time.js';
import type { ServiceRuntimeState } from '../../models/service.js';

/**
 * Asking launchd or the Task Scheduler to stop returns before the process has exited; the database is migrated
 * right after, so the stop is done only once the process is gone.
 */
export const waitUntilStopped = async (
  status: () => Promise<ServiceRuntimeState>,
  waitMs: number,
  pollMs: number,
): Promise<Result<void, string>> => {
  const deadline = Date.now() + waitMs;
  while ((await status()).running) {
    if (Date.now() >= deadline)
      return err(`the service was still running ${waitMs / 1000}s after it was asked to stop`);
    await sleep(pollMs);
  }
  return ok(undefined);
};
