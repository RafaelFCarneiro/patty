import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sleep } from '../../../src/common/time.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('sleep', () => {
  it('resolves only once the time has passed', async () => {
    const done = vi.fn();
    void sleep(100).then(done);

    await vi.advanceTimersByTimeAsync(99);
    expect(done).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledOnce();
  });

  it('resolves at once when the signal has already aborted, setting no timer', async () => {
    await sleep(100, AbortSignal.abort());

    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves and drops its timer when the signal aborts mid-wait', async () => {
    const controller = new AbortController();
    const done = vi.fn();
    void sleep(100, controller.signal).then(done);
    await vi.advanceTimersByTimeAsync(50);

    controller.abort();
    await vi.advanceTimersByTimeAsync(0);

    expect(done).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
