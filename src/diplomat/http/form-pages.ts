import type { ZodError } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { httpStatus } from '../../common/errors.js';
import { fromAcceptLanguage } from '../../logic/locale.js';
import { authErrors } from '../../models/auth/errors.js';
import { EMAIL_CHARACTERS_MESSAGE, EMAIL_TOO_LONG_MESSAGE, PASSWORD_MAX_LENGTH } from '../../models/auth/password.js';
import type { Locale } from '../../models/locale.js';
import { CSP_HEADER, NO_SNIFF, NO_STORE, REFERRER_POLICY_HEADER, SEVERED_OPENER } from './security-headers.js';
import { HTML_CONTENT_TYPE } from './ui-files.js';

/** Server-rendered, form-posting pages (the sign-in pages and the token pages): one set of headers and one
 *  urlencoded parser, so no page can be a little less locked down than its neighbour. */

// Urlencoding spends up to twelve bytes on a character, and setup posts the password twice.
const URLENCODED_BYTES_PER_CHARACTER = 12;
const OTHER_FIELDS_BYTES = 8 * 1024;
export const FORM_BODY_LIMIT_BYTES = 2 * PASSWORD_MAX_LENGTH * URLENCODED_BYTES_PER_CHARACTER + OTHER_FIELDS_BYTES;

// A wrong step-up password is a refused action inside a valid session, not a missing credential.
export const STEP_UP_REFUSED_STATUS = httpStatus(authErrors.sessionRequired);

const TOO_BIG: ZodError['issues'][number]['code'] = 'too_big';

export const isPasswordTooLong = ({ issues: [first] }: ZodError): boolean =>
  first?.path[0] === 'password' && first.code === TOO_BIG;

const EMAIL_REFUSAL_KEYS: ReadonlyMap<string | undefined, 'emailCharacters' | 'emailTooLong'> = new Map([
  [EMAIL_CHARACTERS_MESSAGE, 'emailCharacters'],
  [EMAIL_TOO_LONG_MESSAGE, 'emailTooLong'],
]);

export const emailRefusalKey = ({ issues: [first] }: ZodError) => EMAIL_REFUSAL_KEYS.get(first?.message);

const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';

// These pages are tiny, self-contained and framed by nobody: lock everything down (no scripts, no
// third-party loads, no embedding) and never let a proxy or the back button keep a copy.
const PAGE_CSP =
  "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

const PAGE_HEADERS = {
  ...NO_STORE,
  [CSP_HEADER]: PAGE_CSP,
  'x-frame-options': 'DENY',
  // A dashboard script runs in this same origin; without this it could `window.open` one of these pages, keep the
  // handle, and read the form or the one-time token. Same-origin COOP puts the page in its own browsing context group.
  ...SEVERED_OPENER,
  ...NO_SNIFF,
  [REFERRER_POLICY_HEADER]: 'same-origin',
} as const;

/**
 * A page whose URL carries a secret (an invite code) must not leak it through `Referer`: `strict-origin` sends
 * the origin and never the path or query. Deliberately not `no-referrer` — with that policy a browser sends
 * `Origin: null` on the page's own form POST, which the CSRF origin check (rightly) cannot accept.
 */
export const SECRET_URL_HEADERS = { [REFERRER_POLICY_HEADER]: 'strict-origin' } as const;

/** The setup page runs one script of this origin (it reads the fragment); nothing else changes. */
export const SCRIPTED_PAGE_HEADERS = { [CSP_HEADER]: `${PAGE_CSP}; script-src 'self'` } as const;

export const page = (
  reply: FastifyReply,
  status: number,
  html: string,
  overrides: Readonly<Record<string, string>> = {},
): FastifyReply =>
  reply
    .status(status)
    .headers({ ...PAGE_HEADERS, ...overrides })
    .type(HTML_CONTENT_TYPE)
    .send(html);

/** The language of a page served before the person's own is known: the browser's. */
export const localeOf = (req: FastifyRequest): Locale => fromAcceptLanguage(req.headers['accept-language']);

// An urlencoded body is only parsed in the scopes that call `addFormParser` — never app-wide, so `/api` keeps
// rejecting it.
const parseFormBody = (_req: FastifyRequest, body: string, done: (err: Error | null, value?: unknown) => void) => {
  done(null, Object.fromEntries(new URLSearchParams(body)));
};

export const addFormParser = (scope: FastifyInstance): void =>
  scope.addContentTypeParser(FORM_CONTENT_TYPE, { parseAs: 'string', bodyLimit: FORM_BODY_LIMIT_BYTES }, parseFormBody);
