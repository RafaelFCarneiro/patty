import type { WebPageStanding } from '../models/web-page.js';

export type WebPageHolder = { read: () => WebPageStanding; set: (standing: WebPageStanding) => void };

/** One holder per process: whatever serves the page writes it, and status reads it when asked. */
export const holdWebPage = (initial: WebPageStanding): WebPageHolder => {
  let current = initial;
  return {
    read: () => current,
    set: (standing) => {
      current = standing;
    },
  };
};
