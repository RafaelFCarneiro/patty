import type { AddressInfo } from 'node:net';
import { ok, safeTry, type ResultAsync } from 'neverthrow';
import Fastify, { type FastifyInstance } from 'fastify';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import { boot, type Booted } from './boot.js';
import { registerWriteGuard, type WriteGuard } from '../diplomat/http/hooks/write-guard.js';
import { DatabaseAheadCode } from '../models/database.js';
import { openProxyListener } from './proxy.js';
import { hostingSetupOf } from './hosting.js';
import { HostingVia, LOCAL_HOSTING_SETUP, type HostingSetup } from '../models/hosting.js';
import { httpLoggerOptions, type HttpSurface } from './http-surface.js';
import type { Runtime } from './runtime.js';
import type { ChangeRelay } from '@rfc0/effect-runner';
import { startServingRelay } from './change-log.js';
import { DASHBOARD_PATH, httpOrigin, isPortInUse, LOOPBACK_HOST, portInUseReason } from '../common/net.js';
import { DISABLED_AUTH, type HttpAuth } from '../diplomat/http/context.js';
import { AuthMode } from '../models/auth/mode.js';
import { registerAuthHook } from '../diplomat/http/hooks/auth.js';
import { registerDemoMarkerHook } from '../diplomat/http/hooks/demo-marker.js';
import { registerRoutes } from '../diplomat/http/routes.js';
import { registerMcpRoute } from '../diplomat/mcp/route.js';
import { LOG_PREFIX } from '../models/package.js';
import { EXIT_FAILURE, EXIT_OK, type StartupRefusal } from '../models/startup.js';
import {
  SERVICE_ENV_VAR,
  SERVICE_MAIN_PORT_RETRY_MS,
  SERVICE_RESTART_EXIT_CODE,
  serviceMainPortWaitingMessage,
} from '../models/service.js';
import { waitIfServiceBehind, watchIfService, type ServiceWatch } from './service-watch.js';
import { sleep } from '../common/time.js';
export type HttpOptions = {
  logger?: boolean;
  /** Fastify `trustProxy` (`TRUST_PROXY`): lets rate limiting see the real client IP behind a proxy. */
  trustProxy?: boolean | string;
  auth?: HttpAuth;
  hosting?: HostingSetup;
  writeGuard?: WriteGuard;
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
  registerHttpApp(app, surface, version, opts?.auth, opts?.hosting, opts?.writeGuard);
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
  writeGuard?: WriteGuard,
): void => {
  // Ordering is wiring: the auth hook goes on first, so it runs ahead of every route registered below and
  // also guards a request no route matches.
  registerAuthHook(app, auth);
  registerWriteGuard(app, writeGuard);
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

/** `closing` is set by the shutdown, so a service still waiting for the main port stops waiting. */
type Running = {
  relay: ChangeRelay | null;
  proxy: FastifyInstance | null;
  watch: ServiceWatch | null;
  closing: boolean;
};

/** In the background service, every write on both listeners first asks the watch, which checks the database. */
const serviceWriteGuard = (config: Pick<Config, typeof SERVICE_ENV_VAR>, running: Running): WriteGuard | undefined =>
  config[SERVICE_ENV_VAR] === undefined ? undefined : async () => (await running.watch?.isWriteRefused()) ?? false;

/** A repeated signal (or SIGINT followed by SIGTERM) must not double-close/double-exit. Each stage is logged when it
 *  fails and never skips the next: a relay that fails to stop must not leave a listening socket or the change-log
 *  connection open. */
const shutdownOf = (
  app: FastifyInstance,
  runtime: Pick<Runtime, 'changeLog'>,
  running: Running,
): ((code: number) => void) => {
  let shuttingDown = false;
  const stage = (work: () => Promise<unknown> | undefined): Promise<void> =>
    Promise.resolve()
      .then(work)
      .then(() => undefined)
      .catch((err: unknown) => app.log.error(err));
  return (code: number): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    running.closing = true;
    running.watch?.stop();
    void stage(() => running.relay?.stop())
      .then(() => stage(() => running.proxy?.close()))
      .then(() => stage(() => app.close()))
      .then(() => stage(() => runtime.changeLog.close()))
      .finally(() => process.exit(code));
  };
};

type Prepared = { issueAndAnnounceSetup: (origin: string) => Promise<void> };
type MainPortConfig = Pick<Config, 'PORT' | 'HOST' | typeof SERVICE_ENV_VAR>;

const originOf = (app: FastifyInstance, host: string): string =>
  // The port may be 0 (OS-assigned): read back the address actually bound.
  httpOrigin(host, (app.server.address() as AddressInfo).port);

/** Binds the main port. A background service that finds it held by a stdio sidecar answers `false` and waits for
 *  it; any other start keeps a taken port fatal. */
const bindMainPort = async (app: FastifyInstance, config: MainPortConfig): Promise<boolean> => {
  try {
    await app.listen({ port: config.PORT, host: config.HOST });
    return true;
  } catch (e) {
    if (config[SERVICE_ENV_VAR] === undefined || !isPortInUse(e)) throw e;
    return false;
  }
};

/** Answers whether it bound: a shutdown while it waits ends the wait unbound. */
const retryMainPort = async (app: FastifyInstance, config: MainPortConfig, running: Running): Promise<boolean> => {
  while (!running.closing) {
    await sleep(SERVICE_MAIN_PORT_RETRY_MS);
    if (!running.closing && (await bindMainPort(app, config))) return true;
  }
  return false;
};

const serveMainPort = async (app: FastifyInstance, prepared: Prepared, host: string) => {
  const origin = originOf(app, host);
  // eslint-disable-next-line no-console -- HTTP-mode banner; stdout safe.
  console.log(`${LOG_PREFIX} REST ${origin}/api · MCP ${origin}/mcp`);
  await prepared.issueAndAnnounceSetup(origin);
};

const failStart = (e: unknown): never => {
  console.error(e);
  process.exit(EXIT_FAILURE);
};

/** In the background: once the sidecar lets the main port go, serve it; a failure other than a held port ends the
 *  process, since the service has nothing to fall back to. */
const waitForMainPort = (
  app: FastifyInstance,
  config: MainPortConfig,
  running: Running,
  serve: () => Promise<void>,
): void => {
  void retryMainPort(app, config, running)
    .then((bound) => (bound ? serve() : undefined))
    .catch(failStart);
};

/**
 * The pure-HTTP start (`MCP_TRANSPORT=http`): Fastify with REST + streamable HTTP MCP. Unlike the sidecar, this is the
 * only surface running — a bind failure here is fatal by design (there is no stdio fallback to keep the process alive),
 * handled by the entrypoint. The one exception is a background service, which opens the proxy listener at once and
 * takes the main port when a stdio sidecar lets it go.
 */
export const runHttp = (config: Config): ResultAsync<void, StartupRefusal> =>
  safeTry(async function* () {
    const booted = await boot(config);
    if (booted.isErr() && booted.error.code === DatabaseAheadCode.enum.database_ahead && waitIfServiceBehind(config)) {
      return ok(undefined);
    }
    return serveHttp(config, yield* booted);
  });

const serveHttp = (config: Config, { db, runtime, prepared }: Booted): ResultAsync<void, StartupRefusal> =>
  safeTry(async function* () {
    const running: Running = { relay: null, proxy: null, watch: null, closing: false };
    const writeGuard = serviceWriteGuard(config, running);
    const app = buildHttpApp(runtime, version, {
      auth: prepared.auth,
      trustProxy: config.TRUST_PROXY,
      hosting: hostingSetupOf(config, { servesProxyListener: true }),
      writeGuard,
    });

    const shutdown = shutdownOf(app, runtime, running);
    process.on('SIGINT', () => shutdown(EXIT_OK));
    process.on('SIGTERM', () => shutdown(EXIT_OK));
    // The watch starts before either listener binds, so the first write is already checked.
    running.watch = watchIfService(config, db, () => shutdown(SERVICE_RESTART_EXIT_CODE));

    // Both listeners serve this runtime, so its caches follow other processes' writes from the start.
    running.relay = await startServingRelay(runtime);
    const bound = await bindMainPort(app, config);
    if (bound) await serveMainPort(app, prepared, config.HOST);
    else console.error(serviceMainPortWaitingMessage(config.PORT));
    // Unbound, the main port is the configured one: a service never asks for port 0.
    const mainOrigin = bound ? originOf(app, config.HOST) : httpOrigin(config.HOST, config.PORT);
    running.proxy = yield* await openProxyListener(runtime, version, prepared.auth, config, mainOrigin, writeGuard);
    if (!bound) waitForMainPort(app, config, running, () => serveMainPort(app, prepared, config.HOST));
    return ok(undefined);
  });
