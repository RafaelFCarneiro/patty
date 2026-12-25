import type { WebPageCause } from '../models/web-page.js';

export type WebPageHolder = { read: () => WebPageCause; set: (cause: WebPageCause) => void };

export const holdWebPage = (initial: WebPageCause): WebPageHolder => {
  let current = initial;
  return {
    read: () => current,
    set: (cause) => {
      current = cause;
    },
  };
};
