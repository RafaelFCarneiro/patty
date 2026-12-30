import { API_PATH_PREFIX, MCP_PATH, MCP_PRM_PATH, PRM_WELL_KNOWN_PATH } from '../../models/auth/bearer.js';
import { CONNECT_PATH, INVITE_PATH, NEXT_PARAM, SETUP_PATH, UI_ROOT_PATH } from '../../models/auth/origin.js';
import { UserAction } from '../../models/auth/users.js';
import { VENDOR_FONT_ROUTE_PATTERNS, VENDOR_ROUTE_PATTERNS } from './vendor-assets.js';

/** Route paths of the HTTP surface that authentication itself needs to name — one home, so the auth
 *  hook, the auth routes, the UI routes and the health route can never disagree on a literal. */
export const HEALTH_PATH = '/api/health';
export {
  API_PATH_PREFIX,
  CONNECT_PATH,
  INVITE_PATH,
  MCP_PATH,
  MCP_PRM_PATH,
  NEXT_PARAM,
  PRM_WELL_KNOWN_PATH,
  SETUP_PATH,
  UI_ROOT_PATH,
};
// Two segments on purpose: `/ui/:name` is the one-segment dashboard namespace, and a dashboard may be named anything
// (including `tokens`), so token management must live outside it.
export const TOKENS_PATH = `${UI_ROOT_PATH}/access/tokens`;
export const TOKEN_REVOKE_PATH = `${TOKENS_PATH}/:id/revoke`;
export const EMAIL_PATH = `${UI_ROOT_PATH}/access/email`;
export const emailPathFor = (next: string): string => `${EMAIL_PATH}?${NEXT_PARAM}=${encodeURIComponent(next)}`;
export const HISTORY_CLEARING_PATH = `${UI_ROOT_PATH}/access/history`;
// User management: admin-only pages, two segments under /ui/access for the same reason as the token pages.
export const USERS_PATH = `${UI_ROOT_PATH}/access/users`;
export const USERS_CAP_PATH = `${USERS_PATH}/sign-in-cap`;
const userActionPath = (action: UserAction): string => `${USERS_PATH}/:id/${action}`;
export const USER_REISSUE_PATH = userActionPath(UserAction.enum.reissue);
export const USER_DISABLE_PATH = userActionPath(UserAction.enum.disable);
export const USER_ENABLE_PATH = userActionPath(UserAction.enum.enable);
export const USER_ROLE_PATH = userActionPath(UserAction.enum.role);
/** The URL one user's action form posts to. */
export const userActionUrl = (userId: string, action: UserAction): string =>
  userActionPath(action).replace(':id', encodeURIComponent(userId));
export const LOGIN_PATH = `${UI_ROOT_PATH}/login`;
export const LOGOUT_PATH = `${UI_ROOT_PATH}/logout`;
export const UI_APP_CSS_PATH = `${UI_ROOT_PATH}/assets/app.css`;
export const UI_APP_SCRIPT_PATH = `${UI_ROOT_PATH}/assets/app.js`;
export const UI_EVENTS_PATH = `${UI_ROOT_PATH}/events`;
export const UI_FAVICON_PATH = `${UI_ROOT_PATH}/assets/favicon.ico`;
export const UI_TOUCH_ICON_PATH = `${UI_ROOT_PATH}/assets/patty-icon-180.png`;
/** The setup page's one script: it moves the code from the fragment into the form. */
export const UI_SETUP_SCRIPT_PATH = `${UI_ROOT_PATH}/assets/setup.js`;
export const UI_MONEY_SCRIPT_PATH = `${UI_ROOT_PATH}/assets/money.js`;
export const UI_CORE_SCRIPT_PATH = `${UI_ROOT_PATH}/assets/patty-core.js`;
export const UI_FRAME_SCRIPT_PATH = `${UI_ROOT_PATH}/assets/patty.js`;
export const UI_BRIDGE_SCRIPT_PATH = `${UI_ROOT_PATH}/assets/bridge.js`;
export const UI_BRIDGE_ALLOWLIST_PATH = `${UI_ROOT_PATH}/assets/bridge-allowlist.json`;
export const UI_DASHBOARD_SCRIPT_PATH = `${UI_ROOT_PATH}/assets/dashboards/:file`;
export const UI_FRAME_PREFIX = `${UI_ROOT_PATH}/frame/`;
export const UI_FRAME_PATH = `${UI_FRAME_PREFIX}:name`;

/**
 * The signed-in `/ui` routes a person who still has to add an e-mail is NOT sent away from: the page that adds it, and
 * what a page loads rather than a person opens.
 */
export const EMAIL_EXEMPT_ROUTES: readonly string[] = [
  EMAIL_PATH,
  UI_APP_SCRIPT_PATH,
  UI_BRIDGE_SCRIPT_PATH,
  UI_BRIDGE_ALLOWLIST_PATH,
  UI_DASHBOARD_SCRIPT_PATH,
  UI_FRAME_PATH,
  UI_EVENTS_PATH,
];

/** After a form POST (login, setup, logout) the browser is sent on with a GET. */
export const SEE_OTHER = 303;

const GET_METHODS = ['GET', 'HEAD'] as const;

/**
 * What a frame loads: its stylesheet, its scripts and the vendor files. A frame has an opaque origin, so these
 * requests carry no cookie and, for a font, an `Origin: null` header: they are public files with nothing in them
 * that is the person's.
 */
const FRAME_ASSET_ROUTES: readonly string[] = [
  UI_APP_CSS_PATH,
  UI_MONEY_SCRIPT_PATH,
  UI_CORE_SCRIPT_PATH,
  UI_FRAME_SCRIPT_PATH,
  ...VENDOR_ROUTE_PATTERNS,
];
const FORM_METHODS = ['GET', 'HEAD', 'POST'] as const;

/**
 * The ENTIRE unauthenticated surface: liveness, the three pages that create a session, the stylesheet and
 * icons those pages use, the setup page's script and the files a dashboard's frame loads. Matched against the route's
 * registered pattern + method, never the raw URL, so path tricks cannot reach it; anything absent here — including a
 * path no route matches — needs a credential. The Protected Resource Metadata (RFC 9728) is public by definition:
 * a client reads it from the 401 challenge, before it holds any token. `/oauth/*` joins in Phase 3.
 */
export const PUBLIC_ROUTES: Readonly<Record<string, readonly string[]>> = {
  [HEALTH_PATH]: GET_METHODS,
  [LOGIN_PATH]: FORM_METHODS,
  [SETUP_PATH]: FORM_METHODS,
  [INVITE_PATH]: FORM_METHODS,
  [UI_APP_CSS_PATH]: GET_METHODS,
  [UI_SETUP_SCRIPT_PATH]: GET_METHODS,
  [UI_FAVICON_PATH]: GET_METHODS,
  [UI_TOUCH_ICON_PATH]: GET_METHODS,
  ...Object.fromEntries(FRAME_ASSET_ROUTES.map((route) => [route, GET_METHODS])),
  [PRM_WELL_KNOWN_PATH]: GET_METHODS,
  [MCP_PRM_PATH]: GET_METHODS,
};

export const isPublicRoute = (routePattern: string | undefined, method: string): boolean =>
  routePattern !== undefined && (PUBLIC_ROUTES[routePattern]?.includes(method.toUpperCase()) ?? false);

export const isFrameFontRoute = (routePattern: string | undefined): boolean =>
  routePattern !== undefined && VENDOR_FONT_ROUTE_PATTERNS.includes(routePattern);
