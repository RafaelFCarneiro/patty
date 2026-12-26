import { ok, safeTry, type ResultAsync } from 'neverthrow';
import { version } from '../common/build-version.js';
import type { Config } from '../config.js';
import { proxyListenerHttpOnlyMessage } from '../models/proxy-listener.js';
import { hostingSetupOf } from './hosting.js';
import { connectStdio, type StdioAuth, type StdioConnection } from '../diplomat/mcp/stdio.js';
import { signInOrigin } from '../logic/auth/origin.js';
import { isInstalledOn } from '../logic/service/state.js';
import type { StartupRefusal } from '../models/startup.js';
import { AuthMode } from '../models/auth/mode.js';
import type { PreparedAuth } from './auth.js';
import { boot, type Booted } from './boot.js';
import { serviceManifestReader } from './service.js';
import type { ChangeRelay } from '@rfc0/effect-runner';
import { startServingRelay } from './change-log.js';
import type { HttpSidecar } from './http.js';
import type { Runtime } from './runtime.js';
import { loadHttpModule } from './lazy-modules.js';

type HttpModule = Awaited<ReturnType<typeof loadHttpModule>>;

const signInLink = (config: Config) => {
  let boundOrigin: string | null = null;
  return {
    origin: (): string | null =>
      signInOrigin({
        httpEnabled: config.PATTY_HTTP,
        publicUrl: config.PUBLIC_URL,
        boundOrigin,
        host: config.HOST,
      }),
    bind: (origin: string): void => {
      boundOrigin = origin;
    },
  };
};

const stdioAuthFor = (config: Config, stdio: PreparedAuth['stdio'], linkOrigin: () => string | null): StdioAuth =>
  stdio
    ? {
        mode: AuthMode.enum.required,
        profile: config.PATTY_PROFILE,
        envToken: config.PATTY_TOKEN,
        signIn: (profile) => stdio.signIn(profile, linkOrigin),
      }
    : { mode: AuthMode.enum.disabled };

const closeLogged = (closing: Promise<void>): Promise<void> => closing.catch((err: unknown) => console.error(err));

type OpenedResources = { relay: ChangeRelay | null };

type SidecarWorld = {
  config: Config;
  booted: Pick<Booted, 'runtime' | 'prepared' | 'webPage'>;
  link: ReturnType<typeof signInLink>;
  opened: OpenedResources;
};

const onPageOpen =
  ({ booted: { runtime, prepared }, link, opened }: SidecarWorld) =>
  async (origin: string, closing: AbortSignal): Promise<void> => {
    // Only a process that serves a dashboard listens for the others' writes.
    opened.relay = await startServingRelay(runtime);
    runtime.resetLocales();
    link.bind(origin);
    if (!closing.aborted) await prepared.issueAndAnnounceSetup(origin, undefined, closing);
  };

const startSidecar = ({ startHttpSidecar }: HttpModule, world: SidecarWorld): HttpSidecar => {
  const { config, booted } = world;
  return startHttpSidecar(booted.runtime, version, config.PORT, config.HOST, {
    auth: booted.prepared.auth,
    trustProxy: config.TRUST_PROXY,
    hosting: hostingSetupOf(config, { servesProxyListener: false }),
    report: booted.webPage.set,
    isPortLeftToService: async () => isInstalledOn(await serviceManifestReader(config)(), config.PORT),
    onOpen: onPageOpen(world),
  });
};

const shutdownOf = (
  { server, session }: StdioConnection,
  sidecar: HttpSidecar | null,
  opened: OpenedResources,
  { changeLog }: Pick<Runtime, 'changeLog'>,
): (() => void) => {
  let shuttingDown = false;
  return (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void Promise.allSettled([
      closeLogged(server.close()),
      sidecar ? closeLogged(sidecar.close()) : Promise.resolve(),
      session?.close(),
    ])
      // Writers have stopped: stop listening, then let the last write's queued announcement land.
      .then(() => closeLogged(Promise.resolve(opened.relay?.stop())))
      .then(() => closeLogged(changeLog.close()))
      .finally(() => process.exit(0));
  };
};

const shutDownOnDisconnect = (shutdown: () => void): void => {
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  process.stdin.once('end', shutdown);
  process.stdin.once('close', shutdown);
};

const noteIgnoredProxyListener = (config: Pick<Config, 'PROXY_LISTENER'>): void => {
  if (config.PROXY_LISTENER) console.error(proxyListenerHttpOnlyMessage(config.PROXY_LISTENER.port));
};

export const runStdio = (config: Config): ResultAsync<void, StartupRefusal> =>
  safeTry(async function* () {
    const booted = yield* boot(config);
    const { runtime, prepared } = booted;
    const link = signInLink(config);
    const connection = await connectStdio(
      runtime,
      version,
      stdioAuthFor(config, prepared.stdio, link.origin),
      hostingSetupOf(config, { servesProxyListener: false }),
    );

    noteIgnoredProxyListener(config);
    const opened: OpenedResources = { relay: null };
    const http = config.PATTY_HTTP ? await loadHttpModule() : null;
    const sidecar = http && startSidecar(http, { config, booted, link, opened });
    shutDownOnDisconnect(shutdownOf(connection, sidecar, opened, runtime));
    await sidecar?.firstAttempt;
    return ok(undefined);
  });
