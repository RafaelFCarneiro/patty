import { readdirSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ChangeBus } from '@rfc0/effect-runner';
import { SHARED_ENTITY_TAGS, type ChangeEvent } from '../../../models/tenancy.js';
import {
  LOGOUT_PATH,
  TOKENS_PATH,
  UI_APP_CSS_PATH,
  UI_APP_SCRIPT_PATH,
  UI_EVENTS_PATH,
  UI_BRIDGE_ALLOWLIST_PATH,
  UI_BRIDGE_SCRIPT_PATH,
  UI_CORE_SCRIPT_PATH,
  UI_DASHBOARD_SCRIPT_PATH,
  UI_FAVICON_PATH,
  UI_FRAME_SCRIPT_PATH,
  UI_MONEY_SCRIPT_PATH,
  UI_ROOT_PATH,
  UI_SETUP_SCRIPT_PATH,
  UI_TOUCH_ICON_PATH,
} from '../auth-paths.js';
import { authErrors } from '../../../models/auth/errors.js';
import { CACHE_CONTROL_NO_CACHE, replyError } from '../respond.js';
import { CSP_HEADER, SEVERED_OPENER, SHELL_POLICY } from '../security-headers.js';
import { escapeHtml } from '../auth-pages.js';
import { bridgeConfig } from '../bridge-config.js';
import { renderVendorHead } from '../vendor-head.js';
import { registerVendorRoutes } from './ui-vendor.js';
import {
  CSS_CONTENT_TYPE,
  DASHBOARDS_DIR,
  HTML_CONTENT_TYPE,
  ICO_CONTENT_TYPE,
  JS_CONTENT_TYPE,
  JSON_CONTENT_TYPE,
  PNG_CONTENT_TYPE,
  readCached,
  readCachedBytes,
  UI_ROOT,
} from '../ui-files.js';

const SHELL_PATH = `${UI_ROOT}/shell.html`;
const APP_CSS_PATH = `${UI_ROOT}/app.css`;
const APP_JS_PATH = `${UI_ROOT}/app.js`;
const MONEY_JS_PATH = `${UI_ROOT}/money.js`;
const CORE_JS_PATH = `${UI_ROOT}/patty-core.js`;
const FRAME_JS_PATH = `${UI_ROOT}/patty.js`;
const BRIDGE_JS_PATH = `${UI_ROOT}/bridge.js`;
const SETUP_JS_PATH = `${UI_ROOT}/setup.js`;
const FAVICON_FILE_PATH = `${UI_ROOT}/icons/favicon.ico`;
const TOUCH_ICON_FILE_PATH = `${UI_ROOT}/icons/patty-icon-180.png`;
const SCRIPT_FILE_EXTENSION = '.js';

const SSE_CONTENT_TYPE = 'text/event-stream; charset=utf-8';
const SSE_SESSION_RECHECK_MS = 30_000;

// Where ui/shell.html reserves room for controls that only exist when sessions do (ADR-033).
const AUTH_CONTROLS_MARKER = '<!--patty:auth-controls-->';
const VENDOR_HEAD_MARKER = '<!--patty:vendor-head-->';
const VERSION_MARKER = '<!--patty:version-->';
const TOKENS_CONTROL =
  `<a href="${TOKENS_PATH}" class="sidebar-more-btn sidebar-tokens" aria-label="Access tokens" title="Access tokens">` +
  '<i class="fa-solid fa-key"></i></a>';
const LOGOUT_CONTROL =
  `<form method="post" action="${LOGOUT_PATH}" class="sidebar-logout">` +
  '<button type="submit" class="sidebar-more-btn" aria-label="Log out" title="Log out">' +
  '<i class="fa-solid fa-right-from-bracket"></i></button></form>';

const sendUiContent = (reply: FastifyReply, content: string | Buffer, contentType: string): FastifyReply =>
  reply.header('cache-control', CACHE_CONTROL_NO_CACHE).type(contentType).send(content);

const serveUiFile = async (reply: FastifyReply, path: string, contentType: string): Promise<FastifyReply> =>
  sendUiContent(reply, await readCached(path), contentType);

const ICON_ROUTES = [
  { route: UI_FAVICON_PATH, file: FAVICON_FILE_PATH, contentType: ICO_CONTENT_TYPE },
  { route: UI_TOUCH_ICON_PATH, file: TOUCH_ICON_FILE_PATH, contentType: PNG_CONTENT_TYPE },
];

const registerIconRoutes = (app: FastifyInstance): void => {
  ICON_ROUTES.forEach(({ route, file, contentType }) => {
    app.get(route, async (_req, reply) => sendUiContent(reply, await readCachedBytes(file), contentType));
  });
};

// The request only picks a name out of this list: it never becomes part of a path.
const registerDashboardScriptRoute = (app: FastifyInstance): void => {
  const scripts = readdirSync(DASHBOARDS_DIR).filter((file) => file.endsWith(SCRIPT_FILE_EXTENSION));
  app.get<{ Params: { file: string } }>(UI_DASHBOARD_SCRIPT_PATH, async (req, reply) => {
    const script = scripts.find((file) => file === req.params.file);
    if (script === undefined) return reply.callNotFound();
    return serveUiFile(reply, `${DASHBOARDS_DIR}/${script}`, JS_CONTENT_TYPE);
  });
};

type ChangeSubscribe = ChangeBus<ChangeEvent>['subscribe'];

// Own changes in full; another user's only where they are shared (userId null = bookkeeping, heard by no one).
const entitiesFor = (event: ChangeEvent, userId: string) => {
  if (event.userId === userId) return event.entities;
  return event.userId === null ? [] : event.entities.filter((tag) => SHARED_ENTITY_TAGS.includes(tag));
};

const openEventStream = (reply: FastifyReply): void => {
  reply.hijack();
  reply.raw.writeHead(200, {
    'content-type': SSE_CONTENT_TYPE,
    'cache-control': CACHE_CONTROL_NO_CACHE,
    connection: 'keep-alive',
  });
  // writeHead() alone only sets internal state — Node doesn't put headers on the wire until the
  // first write()/end() or an explicit flush, and a client with nothing yet to publish would
  // otherwise hang waiting for a response that was never actually sent.
  reply.raw.flushHeaders();
};

const forwardChanges = (reply: FastifyReply, subscribe: ChangeSubscribe, userId: string): void => {
  const unsubscribe = subscribe((event) => {
    const entities = entitiesFor(event, userId);
    if (entities.length === 0) return;
    // A publish can race a client disconnect that hasn't reached the 'close' handler below yet
    // — skip the write rather than push data onto a response that's already torn down.
    if (reply.raw.destroyed) return;
    reply.raw.write(`data: ${JSON.stringify({ entities })}\n\n`);
  });
  // reply.raw (not req.raw), matching the other hijacked route in this codebase
  // (diplomat/mcp/route.ts) — this handler owns the response after hijack(), and it's the
  // response's own lifecycle this cleanup is guarding.
  reply.raw.on('close', unsubscribe);
};

// With sessions on, the cookie was checked only when this stream opened. Logout, expiry or a disabled
// user must end it too, or it would keep delivering change notifications to someone no longer signed in.
const endWhenSessionLapses = (req: FastifyRequest, reply: FastifyReply, session: SessionRecheck): void => {
  const recheck = setInterval(() => {
    // Fail closed: a check that cannot be completed ends the stream rather than leaving it authorized.
    void session
      .isActive(req)
      .catch(() => false)
      .then((active) => {
        if (!active) reply.raw.end();
      });
  }, session.everyMs ?? SSE_SESSION_RECHECK_MS);
  recheck.unref();
  reply.raw.on('close', () => clearInterval(recheck));
};

/**
 * Live update (ADR-027 Phase 3): the shell (`ui/app.js`) opens one long-lived `EventSource` here
 * for the life of the page; every message is `{"entities": [...]}` — the entity tags of a batch
 * that just committed, straight from the change bus's `subscribe` (`@rfc0/effect-runner`'s
 * post-commit publish hook). `reply.hijack()` opts out of Fastify's own response lifecycle (its
 * automatic `send()`/timeout/hook handling assumes a response that ends promptly, which an SSE
 * stream deliberately never does) so this handler owns `reply.raw` until the client disconnects.
 * Not a `RouteDefinition` — same reasoning as the rest of this file: a browser-facing stream, not
 * part of the `/api` JSON contract.
 */
const registerUiEventsRoute = (app: FastifyInstance, subscribe: ChangeSubscribe, session?: SessionRecheck): void => {
  app.get(UI_EVENTS_PATH, (req, reply) => {
    // Without a principal, open no stream rather than everyone's events.
    const userId = req.principal?.userId;
    if (userId === undefined) return replyError(reply, authErrors.unauthenticated);
    openEventStream(reply);
    forwardChanges(reply, subscribe, userId);
    if (session) endWhenSessionLapses(req, reply, session);
    return undefined;
  });
};

/**
 * App shell (ADR-027 Phase 1). `GET /ui` and `GET /ui/:name` both serve the same shell —
 * `ui/app.js` resolves `:name` from the URL client-side, fetches the matching fragment
 * (`GET /api/dashboards/:name`, `routes/dashboard.ts`), and injects it into `#content`; the server
 * makes no existence check here, a missing dashboard becomes a client-side not-found state.
 * `/ui/assets/*` serves the shell's own static files. `GET /ui/events` is the live-update stream
 * (ADR-027 Phase 3, see `registerUiEventsRoute`). None of these are `RouteDefinition`s (no OpenAPI
 * entry) — a browser-facing HTML/asset/stream surface, not part of the `/api` JSON contract,
 * mirroring how the dashboard HTML route worked before this module replaced it.
 */
export type SessionRecheck = { isActive: (req: FastifyRequest) => Promise<boolean>; everyMs?: number };

export const registerUiRoutes = (
  app: FastifyInstance,
  subscribeToChanges: ChangeBus<ChangeEvent>['subscribe'],
  options: { version: string; authControls: boolean; session?: SessionRecheck },
): void => {
  // Another site that embeds the shell could navigate the dashboard frame inside it and take the bridge's port, and
  // one that opened it could be sent what a dashboard reads.
  const serveShell = async (_req: unknown, reply: FastifyReply) => {
    const shell = await readCached(SHELL_PATH);
    const html = shell
      .replace(AUTH_CONTROLS_MARKER, options.authControls ? `${TOKENS_CONTROL}${LOGOUT_CONTROL}` : '')
      .replace(VENDOR_HEAD_MARKER, renderVendorHead({ deferScripts: true }))
      .replace(VERSION_MARKER, `<meta name="patty-version" content="${escapeHtml(options.version)}" />`);
    return reply
      .header('cache-control', CACHE_CONTROL_NO_CACHE)
      .header(CSP_HEADER, SHELL_POLICY)
      .headers(SEVERED_OPENER)
      .type(HTML_CONTENT_TYPE)
      .send(html);
  };
  app.get(UI_ROOT_PATH, serveShell);
  app.get(`${UI_ROOT_PATH}/:name`, serveShell);
  app.get(UI_APP_CSS_PATH, async (_req, reply) => serveUiFile(reply, APP_CSS_PATH, CSS_CONTENT_TYPE));
  app.get(UI_APP_SCRIPT_PATH, async (_req, reply) => serveUiFile(reply, APP_JS_PATH, JS_CONTENT_TYPE));
  app.get(UI_MONEY_SCRIPT_PATH, async (_req, reply) => serveUiFile(reply, MONEY_JS_PATH, JS_CONTENT_TYPE));
  app.get(UI_CORE_SCRIPT_PATH, async (_req, reply) => serveUiFile(reply, CORE_JS_PATH, JS_CONTENT_TYPE));
  app.get(UI_FRAME_SCRIPT_PATH, async (_req, reply) => serveUiFile(reply, FRAME_JS_PATH, JS_CONTENT_TYPE));
  app.get(UI_BRIDGE_SCRIPT_PATH, async (_req, reply) => serveUiFile(reply, BRIDGE_JS_PATH, JS_CONTENT_TYPE));
  app.get(UI_BRIDGE_ALLOWLIST_PATH, async (_req, reply) =>
    reply.header('cache-control', CACHE_CONTROL_NO_CACHE).type(JSON_CONTENT_TYPE).send(bridgeConfig()),
  );
  registerVendorRoutes(app);
  registerIconRoutes(app);
  registerDashboardScriptRoute(app);
  app.get(UI_SETUP_SCRIPT_PATH, async (_req, reply) => serveUiFile(reply, SETUP_JS_PATH, JS_CONTENT_TYPE));
  registerUiEventsRoute(app, subscribeToChanges, options.session);
};
