/** Resolves after `ms`, or at once when `signal` aborts; it never rejects. */
export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resume) => {
    if (signal?.aborted) return resume();
    const wake = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', wake);
      resume();
    };
    const timer = setTimeout(wake, ms);
    signal?.addEventListener('abort', wake);
  });
