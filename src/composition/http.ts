import type { AddressInfo } from 'node:net';
import { ok, safeTry, type ResultAsync } from 'neverthrow';
import Fastify, { type FastifyInstance } from 'fastify';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import { boot } from './boot.js';
import { openProxyListener } from './proxy.js';
import { hostingSetupOf } from './hosting.js';
import { HostingVia, LOCAL_HOSTING_SETUP, type HostingSetup } from '../models/hosting.js';
import { httpLoggerOptions, type HttpSurface } from './http-surface.js';
import type { Runtime } from './runtime.js';
import type { ChangeRelay } from '@rfc0/effect-runner';
import { startServingRelay } from './change-log.js';
import { DASHBOARD_PATH, httpOrigin, isPortInUse, LOOPBACK_HOST, portInUseReason } from '../common/net.js';
import { DISABLED_AUTH, type HttpAuth } from '../diplomat/http/context.js';
import type { StartupRefusal } from '../models/startup.js';
import { AuthMode } from '../models/auth/mode.js';
import { registerAuthHook } from '../diplomat/http/hooks/auth.js';
import { registerDemoMarkerHook } from '../diplomat/http/hooks/demo-marker.js';
import { registerRoutes } from '../diplomat/http/routes.js';
import { registerMcpRoute } from '../diplomat/mcp/route.js';
import { LOG_PREFIX } from '../models/package.js';
export type HttpOptions = {
  logger?: boolean;
  /** Fastify `trustProxy` (`TRUST_PROXY`): lets rate limiting see the real client IP behind a proxy. */
  trustProxy?: boolean | string;
  auth?: HttpAuth;
  hosting?: HostingSetup;
};

/**
 * Composition root for the HTTP surface (REST + streamable-HTTP MCP): wires the two
 * diplomat edges onto one Fastify instance. Lives outside diplomat/http and diplomat/mcp
 * so neither edge depends on the other (docs/architecture.md dependency table) — only the
 * composition root is allowed to know about both.
 */
export const buildHttpApp = (surface: HttpSurface, version: string, opts?: HttpOptions): FastifyInstance => {
  // ADR-027 Phase 3: GET /ui/events is a genuinely long-lived connection (SSE) — without this,
  // fastify.close() waits for it to end on its own, which it never does, hanging shutdown for as
  // long as any browser tab has a dashboard open.
  const app = Fastify({
    logger: httpLoggerOptions(opts?.logger ?? true),
    trustProxy: opts?.trustProxy,
    forceCloseConnections: true,
  });
  registerHttpApp(app, surface, version, opts?.auth, opts?.hosting);
  return app;
};

/** Everything `buildHttpApp` adds to a bare Fastify instance, in the one order that matters: the auth hook
 *  first, so it guards every route registered after it (and any request no route matches). Exported so a
 *  test can attach an `onRoute` listener to the instance before the routes exist. */
export const registerHttpApp = (
  app: FastifyInstance,
  surface: HttpSurface,
  version: string,
  auth: HttpAuth = DISABLED_AUTH,
  hosting: HostingSetup = LOCAL_HOSTING_SETUP,
): void => {
  // Ordering is wiring: the auth hook goes on first, so it runs ahead of every route registered below and
  // also guards a request no route matches.
  registerAuthHook(app, auth);
  registerDemoMarkerHook(app, surface);
  registerRoutes(app, { ...surface, version, hosting }, surface.changeBus.subscribe, auth);
  registerMcpRoute(app, surface, version, {
    publicUrl: auth.mode === AuthMode.enum.required ? auth.publicUrl : undefined,
    via: HostingVia.enum.main,
    hosting,
  });
};

export type HttpSidecar = { app: FastifyInstance; listening: boolean };

/**
 * Best-effort HTTP sidecar alongside stdio MCP (ADR-013 Decision 7). A bind failure is
 * caught here and never propagates: the stdio MCP connection this runs beside is the
 * resilient primary and must keep working even when the port is taken. All output goes to
 * stderr — stdout carries the MCP protocol in stdio mode (ADR-007) — and the Fastify
 * request logger is disabled for the same reason.
 */
export const startHttpSidecar = async (
  surface: HttpSurface,
  version: string,
  port: number,
  host: string = LOOPBACK_HOST,
  opts?: Pick<HttpOptions, 'trustProxy' | 'auth' | 'hosting'>,
): Promise<HttpSidecar> => {
  const app = buildHttpApp(surface, version, { ...opts, logger: false });
  try {
    await app.listen({ port, host });
    // `port` may be 0 (OS-assigned); read back the address actually bound for the banner.
    const boundPort = (app.server.address() as AddressInfo).port;
    const origin = httpOrigin(host, boundPort);
    console.error(
      `${LOG_PREFIX} HTTP sidecar up — REST ${origin}/api · MCP ${origin}/mcp · dashboard ${origin}${DASHBOARD_PATH}`,
    );
    return { app, listening: true };
  } catch (e) {
    const reason = isPortInUse(e) ? portInUseReason(port) : String(e);
    console.error(
      `${LOG_PREFIX} HTTP sidecar disabled — ${reason}. Dashboards/REST are unavailable this run; MCP over stdio ` +
        `keeps working. Free the port (or set PORT=<other> and restart) to enable it.`,
    );
    return { app, listening: false };
  }
};

type Running = { relay: ChangeRelay | null; proxy: FastifyInstance | null };

/** A repeated signal (or SIGINT followed by SIGTERM) must not double-close/double-exit. Each stage is logged when it
 *  fails and never skips the next: a relay that fails to stop must not leave a listening socket or the change-log
 *  connection open. */
const shutdownOf = (app: FastifyInstance, runtime: Pick<Runtime, 'changeLog'>, running: Running): (() => void) => {
  let shuttingDown = false;
  const stage = (work: () => Promise<unknown> | undefined): Promise<void> =>
    Promise.resolve()
      .then(work)
      .then(() => undefined)
      .catch((err: unknown) => app.log.error(err));
  return (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void stage(() => running.relay?.stop())
      .then(() => stage(() => running.proxy?.close()))
      .then(() => stage(() => app.close()))
      .then(() => stage(() => runtime.changeLog.close()))
      .finally(() => process.exit(0));
  };
};

/**
 * The pure-HTTP start (`MCP_TRANSPORT=http`): Fastify with REST + streamable HTTP MCP. Unlike the sidecar, this is the
 * only surface running — a bind failure here is fatal by design (there is no stdio fallback to keep the process alive),
 * handled by the entrypoint.
 */
export const runHttp = (config: Config): ResultAsync<void, StartupRefusal> =>
  safeTry(async function* () {
    const { runtime, prepared } = yield* boot(config);
    const app = buildHttpApp(runtime, version, {
      auth: prepared.auth,
      trustProxy: config.TRUST_PROXY,
      hosting: hostingSetupOf(config),
    });

    const running: Running = { relay: null, proxy: null };
    const shutdown = shutdownOf(app, runtime, running);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    await app.listen({ port: config.PORT, host: config.HOST });
    running.relay = await startServingRelay(runtime);
    // config.PORT may be 0 (OS-assigned); read back the address actually bound for the banner.
    const boundPort = (app.server.address() as AddressInfo).port;
    const origin = httpOrigin(config.HOST, boundPort);
    // eslint-disable-next-line no-console -- HTTP-mode banner; stdout safe.
    console.log(`${LOG_PREFIX} REST ${origin}/api · MCP ${origin}/mcp`);
    running.proxy = yield* await openProxyListener(runtime, version, prepared.auth, config, origin);
    await prepared.issueAndAnnounceSetup(origin);
    return ok(undefined);
  });
