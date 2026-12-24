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
import { SERVICE_ENV_VAR, SERVICE_RESTART_EXIT_CODE, serviceMainPortWaitingMessage } from '../models/service.js';
import { waitIfServiceBehind, watchIfService, type ServiceWatch } from './service-watch.js';
import { sleep } from '../common/time.js';
import { PORT_RETRY_MS, WebPageCause } from '../models/web-page.js';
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

const originOf = (app: FastifyInstance, host: string): string =>
  // The port may be 0 (OS-assigned): read back the address actually bound.
  httpOrigin(host, (app.server.address() as AddressInfo).port);

const bindUnlessHeld = async (app: FastifyInstance, port: number, host: string): Promise<boolean> => {
  try {
    await app.listen({ port, host });
    return true;
  } catch (e) {
    if (!isPortInUse(e)) throw e;
    return false;
  }
};

/** Answers `undefined` once `closing` begins, without waiting for `check`, whose late failure is then dropped. */
const unlessClosing = <T>(check: Promise<T>, closing: AbortSignal): Promise<T | undefined> =>
  new Promise((resolve, reject) => {
    const abandon = (): void => resolve(undefined);
    closing.addEventListener('abort', abandon, { once: true });
    void check.finally(() => closing.removeEventListener('abort', abandon)).then(resolve, reject);
    if (closing.aborted) abandon();
  });

/** Asks `settle` until it answers true; answers false when `closing` ended the wait first. */
const retryUntil = async (settle: () => Promise<boolean>, closing: AbortSignal): Promise<boolean> => {
  while (!closing.aborted) {
    await sleep(PORT_RETRY_MS, closing);
    if (!closing.aborted && (await settle())) return true;
  }
  return false;
};

type SidecarAppOptions = Pick<HttpOptions, 'trustProxy' | 'auth' | 'hosting'>;

export type SidecarOptions = SidecarAppOptions & {
  report?: (cause: WebPageCause) => void;
  isPortLeftToService?: () => Promise<boolean>;
  onOpen?: (origin: string, closing: AbortSignal) => Promise<void>;
};

export type HttpSidecar = { app: FastifyInstance; firstAttempt: Promise<void>; close: () => Promise<void> };

type Sidecar = {
  app: FastifyInstance;
  port: number;
  host: string;
  options: Required<Omit<SidecarOptions, keyof SidecarAppOptions>>;
  closing: AbortSignal;
};

const SIDECAR_LOG = `${LOG_PREFIX} HTTP sidecar`;
const MCP_GOES_ON = 'MCP over stdio keeps working.';
const FOLLOW_UP_FAILED = 'a follow-up step failed after the page opened';
const UNAVAILABLE_THIS_RUN = `Dashboards/REST are unavailable this run; ${MCP_GOES_ON}`;

const disableSidecar = ({ options }: Sidecar, cause: WebPageCause, reason: string): void => {
  options.report(cause);
  console.error(`${SIDECAR_LOG} disabled — ${reason}`);
};

const openSidecar = async ({ app, host, options, closing }: Sidecar): Promise<void> => {
  const origin = originOf(app, host);
  options.report(WebPageCause.enum.open);
  console.error(`${SIDECAR_LOG} up — REST ${origin}/api · MCP ${origin}/mcp · dashboard ${origin}${DASHBOARD_PATH}`);
  await options.onOpen(origin, closing);
};

/** Answers false only while the port is held; any other failure is reported here and never tried again. */
const tryOpening = async (sidecar: Sidecar): Promise<boolean> => {
  try {
    if (!(await bindUnlessHeld(sidecar.app, sidecar.port, sidecar.host))) return false;
  } catch (e) {
    disableSidecar(sidecar, WebPageCause.enum.failed, `${String(e)}. ${UNAVAILABLE_THIS_RUN}`);
    return true;
  }
  if (!sidecar.closing.aborted) await openSidecar(sidecar);
  return true;
};

/** True ends the wait: the shutdown began, or the port may be the service's to take, as when it cannot be checked. */
const stopIfLeftToService = async (sidecar: Sidecar): Promise<boolean> => {
  const held = portInUseReason(sidecar.port);
  try {
    const isLeft = await unlessClosing(sidecar.options.isPortLeftToService(), sidecar.closing);
    if (sidecar.closing.aborted) return true;
    if (!isLeft) return false;
    disableSidecar(
      sidecar,
      WebPageCause.enum.background_service,
      `${held}. The port is left to the background service; ${MCP_GOES_ON}`,
    );
  } catch (e) {
    if (sidecar.closing.aborted) return true;
    const reason = `${held}, and the background service could not be checked: ${String(e)}. ${UNAVAILABLE_THIS_RUN}`;
    disableSidecar(sidecar, WebPageCause.enum.failed, reason);
  }
  return true;
};

const waitForSidecarPort = async (sidecar: Sidecar): Promise<void> => {
  if ((await stopIfLeftToService(sidecar)) || sidecar.closing.aborted) return;
  sidecar.options.report(WebPageCause.enum.port_in_use);
  console.error(
    `${SIDECAR_LOG} waiting — ${portInUseReason(sidecar.port)}. Dashboards will open when the port is free; ` +
      MCP_GOES_ON,
  );
  const settle = async (): Promise<boolean> => (await stopIfLeftToService(sidecar)) || tryOpening(sidecar);
  await retryUntil(settle, sidecar.closing);
};

/**
 * Best-effort HTTP sidecar alongside stdio MCP. A bind failure never propagates: the stdio connection it runs beside
 * must keep working, so a held port is waited for in the background. All output goes to stderr, and the Fastify
 * request logger is off, because stdout carries the MCP protocol.
 */
export const startHttpSidecar = (
  surface: HttpSurface,
  version: string,
  port: number,
  host: string = LOOPBACK_HOST,
  { report, isPortLeftToService, onOpen, ...appOptions }: SidecarOptions = {},
): HttpSidecar => {
  const app = buildHttpApp(surface, version, { ...appOptions, logger: false });
  const closing = new AbortController();
  const options = {
    report: report ?? (() => undefined),
    isPortLeftToService: isPortLeftToService ?? (async () => false),
    onOpen: onOpen ?? (async () => undefined),
  };
  const sidecar: Sidecar = { app, port, host, options, closing: closing.signal };
  const first = tryOpening(sidecar);
  // A failure at startup is `firstAttempt`'s to report; one that comes later must never end the stdio session.
  const settled = first.then(
    (done) =>
      done
        ? undefined
        : waitForSidecarPort(sidecar).catch((e: unknown) => console.error(`${SIDECAR_LOG}: ${FOLLOW_UP_FAILED}`, e)),
    () => undefined,
  );
  const close = async (): Promise<void> => {
    closing.abort();
    await settled;
    await app.close();
  };
  return { app, firstAttempt: first.then(() => undefined), close };
};

/** `closing` is aborted by the shutdown, so a service still waiting for the main port stops waiting. */
type Running = {
  relay: ChangeRelay | null;
  proxy: FastifyInstance | null;
  watch: ServiceWatch | null;
  closing: AbortController;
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
    running.closing.abort();
    running.watch?.stop();
    void stage(() => running.relay?.stop())
      .then(() => stage(() => running.proxy?.close()))
      .then(() => stage(() => app.close()))
      .then(() => stage(() => runtime.changeLog.close()))
      .finally(() => process.exit(code));
  };
};

type MainPortConfig = Pick<Config, 'PORT' | 'HOST' | typeof SERVICE_ENV_VAR>;

/** Binds the main port. A background service that finds it held by a stdio sidecar answers `false` and waits for
 *  it; any other start keeps a taken port fatal. */
const bindMainPort = async (app: FastifyInstance, config: MainPortConfig): Promise<boolean> => {
  if (config[SERVICE_ENV_VAR] !== undefined) return bindUnlessHeld(app, config.PORT, config.HOST);
  await app.listen({ port: config.PORT, host: config.HOST });
  return true;
};

const serveMainPort = async (app: FastifyInstance, { prepared, webPage }: Booted, host: string) => {
  webPage.set(WebPageCause.enum.open);
  const origin = originOf(app, host);
  // eslint-disable-next-line no-console -- HTTP-mode banner; stdout safe.
  console.log(`${LOG_PREFIX} REST ${origin}/api · MCP ${origin}/mcp`);
  await prepared.issueAndAnnounceSetup(origin);
};

const openMainPort = async (app: FastifyInstance, config: MainPortConfig, booted: Booted): Promise<boolean> => {
  const bound = await bindMainPort(app, config);
  if (bound) await serveMainPort(app, booted, config.HOST);
  else {
    booted.webPage.set(WebPageCause.enum.port_in_use);
    console.error(serviceMainPortWaitingMessage(config.PORT));
  }
  return bound;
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
  void retryUntil(() => bindMainPort(app, config), running.closing.signal)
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

const serveHttp = (config: Config, booted: Booted): ResultAsync<void, StartupRefusal> =>
  safeTry(async function* () {
    const { db, runtime, prepared } = booted;
    const running: Running = { relay: null, proxy: null, watch: null, closing: new AbortController() };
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
    const bound = await openMainPort(app, config, booted);
    // Unbound, the main port is the configured one: a service never asks for port 0.
    const mainOrigin = bound ? originOf(app, config.HOST) : httpOrigin(config.HOST, config.PORT);
    running.proxy = yield* await openProxyListener(runtime, version, prepared.auth, config, mainOrigin, writeGuard);
    if (!bound) waitForMainPort(app, config, running, () => serveMainPort(app, booted, config.HOST));
    return ok(undefined);
  });
