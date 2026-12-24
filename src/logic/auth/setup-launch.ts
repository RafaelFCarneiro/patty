import { SETUP_PATH, SetupFragmentParam } from '../../models/auth/origin.js';
import { SETUP_CODE_TTL_MS } from '../../models/auth/owner.js';
import {
  SETUP_REOPEN_INTERVAL_MS,
  SetupOpenOutcome,
  type BrowserFacts,
  type OpenedPage,
} from '../../models/auth/setup-launch.js';

const LINUX_PLATFORM = 'linux';

/** The setup page with both codes in its fragment, which the browser never sends to the server. */
export const pageUrl = (origin: string, setupCode: string, userCode: string): string =>
  `${origin}${SETUP_PATH}#${new URLSearchParams([
    [SetupFragmentParam.enum.code, setupCode],
    [SetupFragmentParam.enum.connect, userCode],
  ]).toString()}`;

/** No HTTP page, a server that is not on this machine, or a Linux session with no display: the terminal it is. */
export const canOpenBrowser = (facts: BrowserFacts): boolean =>
  facts.httpEnabled &&
  facts.publicUrl === undefined &&
  (facts.platform !== LINUX_PLATFORM || Boolean(facts.display) || Boolean(facts.waylandDisplay));

export const isReopenDue = (lastOpenedAt: Date | null, now: Date): boolean =>
  lastOpenedAt === null || now.getTime() - lastOpenedAt.getTime() >= SETUP_REOPEN_INTERVAL_MS;

export const isCodeLive = (opened: OpenedPage | null, now: Date): boolean =>
  opened !== null && now.getTime() - opened.at.getTime() < SETUP_CODE_TTL_MS;

const isOpenFor = (opened: OpenedPage, origin: string, userCode: string): boolean =>
  opened.origin === origin && opened.userCode === userCode;

/** What asking for the page comes to before opening anything: `opened` means open it now. Within the minute, the
 *  open tab answers only the request and origin it was opened for. */
export const openStepOf = (last: OpenedPage | null, origin: string, userCode: string, now: Date): SetupOpenOutcome => {
  if (last === null || isReopenDue(last.at, now)) return SetupOpenOutcome.enum.opened;
  return isOpenFor(last, origin, userCode) ? SetupOpenOutcome.enum.already_open : SetupOpenOutcome.enum.cannot_open;
};
