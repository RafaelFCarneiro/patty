import { z } from 'zod';
import { SETUP_CODE_TTL_MS } from './owner.js';
import { MINUTE_MS } from './time.js';

/** A stdio process opens the owner-setup page at most this often; calls in between say it is open. */
export const SETUP_REOPEN_INTERVAL_MS = MINUTE_MS;

/** A launcher file outlives its code by nothing: older than the code's lifetime, it is removed at start. */
export const LAUNCHER_STALE_AFTER_MS = SETUP_CODE_TTL_MS;

/** What asking for the setup page came to: opened now, opened less than a minute ago, or no page could be opened. */
export const SetupOpenOutcome = z.enum(['opened', 'already_open', 'cannot_open']);
export type SetupOpenOutcome = z.infer<typeof SetupOpenOutcome>;

/** The page this process opened last: when, on which origin, and for which sign-in request. */
export type OpenedPage = { at: Date; origin: string; userCode: string };

/** What the launcher needs to decide whether this process can open a browser at all. */
export type BrowserFacts = {
  httpEnabled: boolean;
  publicUrl: string | undefined;
  platform: string;
  display: string | undefined;
  waylandDisplay: string | undefined;
};
