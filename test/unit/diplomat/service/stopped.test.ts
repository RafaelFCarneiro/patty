import { describe, expect, it } from 'vitest';
import { waitUntilStopped } from '../../../../src/diplomat/service/stopped.js';
import { stillRunningReason } from '../../../../src/models/service.js';

describe('waitUntilStopped', () => {
  it('waits while the platform says running, and fails once the wait is spent', async () => {
    const answers = [true, true, false];
    const settled = await waitUntilStopped(async () => ({ running: answers.shift() ?? false }), 1000, 1);
    expect(settled.isOk()).toBe(true);
    expect(answers).toEqual([]);
    const stuck = await waitUntilStopped(async () => ({ running: true }), 20, 5);
    expect(stuck._unsafeUnwrapErr()).toBe(stillRunningReason(20));
  });
});
