import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Server, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { okAsync } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreparedAuth } from '../../../src/composition/auth.js';
import type * as httpComposition from '../../../src/composition/http.js';
import type { SidecarOptions } from '../../../src/composition/http.js';
import type * as time from '../../../src/common/time.js';
import type { Config } from '../../../src/config.js';
import { WebPageCause } from '../../../src/models/web-page.js';
import { serviceStore } from '../../../src/diplomat/service/store.js';
import { manifestWith } from '../fixtures/service.js';

const mocks = vi.hoisted(() => ({
  boot: vi.fn(),
  connectStdio: vi.fn<(...args: unknown[]) => unknown>(),
  startHttpSidecar: vi.fn<(...args: unknown[]) => unknown>(),
  startServingRelay: vi.fn(),
}));

vi.mock('../../../src/composition/boot.js', () => ({ boot: mocks.boot }));
vi.mock('../../../src/diplomat/mcp/stdio.js', () => ({ connectStdio: mocks.connectStdio }));
vi.mock('../../../src/composition/http.js', () => ({ startHttpSidecar: mocks.startHttpSidecar }));
vi.mock('../../../src/composition/change-log.js', () => ({ startServingRelay: mocks.startServingRelay }));
// For the test that runs the real sidecar: no routes of its own, and a short wait between attempts.
vi.mock('../../../src/diplomat/http/hooks/auth.js', () => ({ registerAuthHook: vi.fn() }));
vi.mock('../../../src/diplomat/http/hooks/demo-marker.js', () => ({ registerDemoMarkerHook: vi.fn() }));
vi.mock('../../../src/diplomat/http/routes.js', () => ({ registerRoutes: vi.fn() }));
vi.mock('../../../src/diplomat/mcp/route.js', () => ({ registerMcpRoute: vi.fn() }));
vi.mock('../../../src/common/time.js', async (importOriginal) => {
  const { sleep } = await importOriginal<typeof time>();
  return { sleep: (_ms: number, signal?: AbortSignal) => sleep(10, signal) };
});

const { holdWebPage } = await import('../../../src/composition/web-page.js');
const { runStdio } = await import('../../../src/composition/stdio.js');

const configWith = (overrides: Partial<Config> = {}): Config =>
  ({
    PATTY_HTTP: false,
    PUBLIC_URL: undefined,
    HOST: '127.0.0.1',
    PORT: 3001,
    TRUST_PROXY: false,
    PATTY_PROFILE: 'work',
    PATTY_TOKEN: 'ptk_env',
    SERVICE_DIRECTORY: serviceDirectory,
    ...overrides,
  }) as Config;

type Handlers = Record<string, () => void>;
let handlers: Handlers;
let exit: ReturnType<typeof vi.spyOn>;
let order: string[];
let changeLogClose: ReturnType<typeof vi.fn>;
let runtime: {
  tag: string;
  changeLog: { close: ReturnType<typeof vi.fn> };
  resetLocales: ReturnType<typeof vi.fn>;
  service: ReturnType<typeof vi.fn>;
};
let webPage: ReturnType<typeof holdWebPage>;
const DB = { tag: 'db' };
let serviceDirectory: string;

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};

const connection = (closing: { server?: Promise<void>; session?: Promise<void> } = {}) => {
  const server = { close: vi.fn(() => (order.push('server'), closing.server ?? Promise.resolve())) };
  const session = { close: vi.fn(() => (order.push('session'), closing.session ?? Promise.resolve())) };
  mocks.connectStdio.mockResolvedValue({ server, session });
  return { server, session };
};

const sidecarOptions = (): Required<SidecarOptions> =>
  mocks.startHttpSidecar.mock.calls[0]?.[4] as Required<SidecarOptions>;

const sidecar = (opensAtStartup: boolean, port = 51737, firstAttempt?: Promise<void>) => {
  const closing = new AbortController();
  const close = vi.fn(() => (closing.abort(), order.push('sidecar'), Promise.resolve()));
  const open = (): Promise<void> => sidecarOptions().onOpen(`http://127.0.0.1:${port}`, closing.signal);
  mocks.startHttpSidecar.mockImplementation(() => ({
    close,
    firstAttempt: firstAttempt ?? Promise.resolve().then(() => (opensAtStartup ? open() : undefined)),
  }));
  return { close, open };
};

const booted = (stdio: unknown = undefined) => {
  const issueAndAnnounceSetup = vi.fn<PreparedAuth['issueAndAnnounceSetup']>(async () => undefined);
  mocks.boot.mockReturnValue(
    okAsync({ db: DB, runtime, webPage, prepared: { auth: { tag: 'auth' }, stdio, issueAndAnnounceSetup } }),
  );
  return issueAndAnnounceSetup;
};

const relay = () => {
  const stop = vi.fn(() => (order.push('relay'), Promise.resolve()));
  mocks.startServingRelay.mockImplementation(async () => (order.push('relay-start'), { stop }));
  return stop;
};

beforeEach(() => {
  serviceDirectory = mkdtempSync(join(tmpdir(), 'patty-stdio-service-'));
  handlers = {};
  order = [];
  changeLogClose = vi.fn(() => (order.push('change-log'), Promise.resolve()));
  webPage = holdWebPage(WebPageCause.enum.opening);
  runtime = {
    tag: 'runtime',
    changeLog: { close: changeLogClose },
    resetLocales: vi.fn(() => order.push('reset-locales')),
    service: vi.fn(async () => ({ installed: false })),
  };
  mocks.startServingRelay.mockImplementation(async () => (order.push('relay-start'), null));
  vi.spyOn(process, 'once').mockImplementation(((event: string, handler: () => void) => {
    handlers[`process:${event}`] = handler;
    return process;
  }) as never);
  vi.spyOn(process.stdin, 'once').mockImplementation(((event: string, handler: () => void) => {
    handlers[`stdin:${event}`] = handler;
    return process.stdin;
  }) as never);
  exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  rmSync(serviceDirectory, { recursive: true, force: true });
});

describe('runStdio — startup', () => {
  it('keeps the MCP session with PATTY_PROXY_PORT set, opening no proxy listener and saying so once', async () => {
    booted(undefined);
    connection();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const started = await runStdio(
      configWith({
        PROXY_LISTENER: { port: 51738, publicUrl: 'https://patty.tailnet.ts.net', trustProxy: 'loopback' },
      }),
    );

    expect(started.isOk()).toBe(true);
    expect(mocks.connectStdio).toHaveBeenCalled();
    expect(logged.mock.calls.flat().filter((line) => String(line).includes('PATTY_PROXY_PORT=51738'))).toHaveLength(1);
    logged.mockRestore();
  });

  it('under PATTY_AUTH=disabled connects as the owner, binds no sidecar and announces nothing', async () => {
    const announce = booted(undefined);
    connection();

    const started = await runStdio(configWith());

    expect(started.isOk()).toBe(true);
    expect(mocks.connectStdio).toHaveBeenCalledWith(
      runtime,
      expect.any(String),
      { mode: 'disabled' },
      expect.anything(),
    );
    expect(mocks.startHttpSidecar).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
  });

  it('with a sign-in prepared, connects with the profile and env token and signs in through that sign-in', async () => {
    const signIn = vi.fn((..._args: unknown[]) => 'interpreter');
    booted({ signIn });
    connection();
    sidecar(false);

    await runStdio(configWith({ PUBLIC_URL: 'https://fin.example', PATTY_HTTP: true }));
    const auth = mocks.connectStdio.mock.calls[0]?.[2] as { signIn: (profile: string) => unknown };

    expect(auth).toMatchObject({ mode: 'required', profile: 'work', envToken: 'ptk_env' });
    expect(auth.signIn('work')).toBe('interpreter');
    expect(signIn).toHaveBeenCalledWith('work', expect.any(Function));
    expect((signIn.mock.calls[0]?.[1] as () => string)()).toBe('https://fin.example');
  });

  it('starts the sidecar with the runtime and auth, then announces the setup code at the bound origin', async () => {
    const announce = booted(undefined);
    connection();
    sidecar(true, 51737);

    await runStdio(configWith({ PATTY_HTTP: true, PORT: 51737 }));

    expect(mocks.startHttpSidecar).toHaveBeenCalledWith(
      runtime,
      expect.any(String),
      51737,
      '127.0.0.1',
      expect.objectContaining({ auth: { tag: 'auth' }, trustProxy: false, hosting: { authRequired: false } }),
    );
    expect(announce).toHaveBeenCalledWith('http://127.0.0.1:51737', undefined, expect.any(AbortSignal));
  });

  it('names the bound origin in sign-in links only once the sidecar has bound', async () => {
    const signIn = vi.fn((..._args: unknown[]) => 'interpreter');
    booted({ signIn });
    connection();
    sidecar(true, 4242);

    await runStdio(configWith({ PATTY_HTTP: true }));
    (mocks.connectStdio.mock.calls[0]?.[2] as { signIn: (profile: string) => unknown }).signIn('work');

    expect((signIn.mock.calls[0]?.[1] as () => string)()).toBe('http://127.0.0.1:4242');
  });

  it('announces no setup code when the sidecar did not bind (another process owns the port and its code)', async () => {
    const announce = booted(undefined);
    connection();
    sidecar(false);

    await runStdio(configWith({ PATTY_HTTP: true }));

    expect(announce).not.toHaveBeenCalled();
  });

  it('starts the change relay on the database and runtime once the sidecar has bound (ADR-036 §3)', async () => {
    booted(undefined);
    connection();
    sidecar(true);

    await runStdio(configWith({ PATTY_HTTP: true }));

    expect(mocks.startServingRelay).toHaveBeenCalledWith(runtime);
  });

  it('starts no change relay where no dashboard is served: sidecar disabled or port taken', async () => {
    booted(undefined);
    connection();

    await runStdio(configWith({ PATTY_HTTP: false }));
    sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));

    expect(mocks.startServingRelay).not.toHaveBeenCalled();
  });

  it('does everything a startup opening does when the page opens later', async () => {
    const signIn = vi.fn((..._args: unknown[]) => 'interpreter');
    const announce = booted({ signIn });
    connection();
    const app = sidecar(false, 4242);
    await runStdio(configWith({ PATTY_HTTP: true }));
    (mocks.connectStdio.mock.calls[0]?.[2] as { signIn: (profile: string) => unknown }).signIn('work');
    const linkOrigin = signIn.mock.calls[0]?.[1] as () => string | null;
    expect(linkOrigin()).toBeNull();

    await app.open();

    expect(mocks.startServingRelay).toHaveBeenCalledExactlyOnceWith(runtime);
    expect(order).toEqual(['relay-start', 'reset-locales']);
    expect(linkOrigin()).toBe('http://127.0.0.1:4242');
    expect(announce).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:4242', undefined, expect.any(AbortSignal));
  });

  it('gives the sidecar the page holder to report to', async () => {
    booted(undefined);
    connection();
    sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));

    sidecarOptions().report(WebPageCause.enum.port_in_use);

    expect(webPage.read()).toBe(WebPageCause.enum.port_in_use);
  });

  const installedOn = (port: number) => () => serviceStore(serviceDirectory).writeManifest(manifestWith({ port }));
  const proxiedOn = (proxyPort: number) => () =>
    serviceStore(serviceDirectory).writeManifest(manifestWith({ proxyPort }));
  const unreadable = async () => writeFileSync(join(serviceDirectory, 'manifest.json'), 'not JSON');

  it.each([
    ['no service', async () => undefined, false],
    ['a service on this port', installedOn(51737), true],
    ['a service with its proxy listener on this port', proxiedOn(51737), true],
    ['a service on other ports', installedOn(51739), false],
    ['a service whose manifest cannot be read', unreadable, true],
  ])('with %s, answers from the manifest whether the held port is left to it', async (_case, install, left) => {
    await install();
    booted(undefined);
    connection();
    sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true, PORT: 51737 }));

    expect(await sidecarOptions().isPortLeftToService()).toBe(left);
    expect(runtime.service).not.toHaveBeenCalled();
  });

  it('reads no manifest where the platform has no service', async () => {
    await unreadable();
    booted(undefined);
    connection();
    sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));
    vi.spyOn(process, 'platform', 'get').mockReturnValue('freebsd');

    expect(await sidecarOptions().isPortLeftToService()).toBe(false);
  });

  /** `runStdio` with the real sidecar, on a port another server holds until `release`. */
  const startOnHeldPort = async (install: (port: number) => Promise<unknown> = async () => undefined) => {
    const holder = new Server();
    await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve));
    const release = () => new Promise((resolve) => holder.close(resolve));
    const { port } = holder.address() as AddressInfo;
    await install(port);
    const announce = booted(undefined);
    connection();
    Object.assign(runtime, { changeBus: { subscribe: vi.fn() } });
    const real = await vi.importActual<typeof httpComposition>('../../../src/composition/http.js');
    mocks.startHttpSidecar.mockImplementation((...args) =>
      real.startHttpSidecar(...(args as Parameters<typeof real.startHttpSidecar>)),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const stop = async () => {
      if (holder.listening) await release();
      handlers['stdin:end']?.();
      await vi.waitFor(() => expect(exit).toHaveBeenCalled());
    };
    return { port, announce, release, stop, start: () => runStdio(configWith({ PATTY_HTTP: true, PORT: port })) };
  };

  it.each([
    ['never answers', () => new Promise<never>(() => undefined)],
    ['fails', () => Promise.reject(new Error('systemctl is gone'))],
  ])('opens the page once the port is free while the full service observation %s', async (_case, observation) => {
    const { port, announce, release, stop, start } = await startOnHeldPort();
    runtime.service.mockImplementation(observation);

    try {
      await start();
      await vi.waitFor(() => expect(webPage.read()).toBe(WebPageCause.enum.port_in_use));
      await release();
      await vi.waitFor(() =>
        expect(announce).toHaveBeenCalledWith(`http://127.0.0.1:${port}`, undefined, expect.any(AbortSignal)),
      );

      expect(webPage.read()).toBe(WebPageCause.enum.open);
      expect(runtime.service).not.toHaveBeenCalled();
    } finally {
      await stop();
    }
  });

  it("leaves a held port that is the service's proxy port to it, and does not open once it is free", async () => {
    const { announce, release, stop, start } = await startOnHeldPort(async (held) => proxiedOn(held)());

    try {
      await start();
      await vi.waitFor(() => expect(webPage.read()).toBe(WebPageCause.enum.background_service));
      await release();
      // Many times the shortened wait between attempts.
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(webPage.read()).toBe(WebPageCause.enum.background_service);
      expect(announce).not.toHaveBeenCalled();
    } finally {
      await stop();
    }
  });

  it('handles a shutdown that arrives during the first attempt', async () => {
    booted(undefined);
    connection();
    const attempt = deferred();
    const app = sidecar(true, 51737, attempt.promise);
    const running = runStdio(configWith({ PATTY_HTTP: true }));
    await vi.waitFor(() => expect(handlers['stdin:end']).toBeDefined());

    handlers['stdin:end']?.();

    expect(app.close).toHaveBeenCalledOnce();
    attempt.resolve();
    await running;
  });

  it('issues no setup code once the shutdown has begun', async () => {
    const announce = booted(undefined);
    connection();
    const app = sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));

    handlers['stdin:end']?.();
    await app.open();

    expect(announce).not.toHaveBeenCalled();
  });

  it('issues no setup code when the shutdown lands while the change relay is starting', async () => {
    const announce = booted(undefined);
    connection();
    const relayStart = deferred();
    mocks.startServingRelay.mockImplementation(() => relayStart.promise.then(() => null));
    const app = sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));
    const opening = app.open();

    handlers['stdin:end']?.();
    relayStart.resolve();
    await opening;

    expect(announce).not.toHaveBeenCalled();
  });

  it('aborts the signal the announcer holds when the shutdown lands while it is pending', async () => {
    const announce = booted(undefined);
    const announced = deferred();
    announce.mockReturnValue(announced.promise);
    connection();
    const app = sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));
    const opening = app.open();
    await vi.waitFor(() => expect(announce).toHaveBeenCalledOnce());
    const signal = announce.mock.calls[0]?.[2];
    expect(signal?.aborted).toBe(false);

    handlers['stdin:end']?.();

    expect(signal?.aborted).toBe(true);
    announced.resolve();
    await opening;
  });

  it('shuts down on SIGINT, SIGTERM and when stdin ends or closes', async () => {
    booted(undefined);
    connection();

    await runStdio(configWith());

    expect(Object.keys(handlers).sort()).toEqual(['process:SIGINT', 'process:SIGTERM', 'stdin:close', 'stdin:end']);
  });
});

describe('runStdio — shutdown', () => {
  it('closes server, sidecar, session, relay and change log in order, then exits 0 once all settled', async () => {
    booted(undefined);
    relay();
    const serverClosed = deferred();
    const { server, session } = connection({ server: serverClosed.promise });
    const app = sidecar(true);
    await runStdio(configWith({ PATTY_HTTP: true }));

    handlers['stdin:end']?.();

    expect(order).toEqual(['relay-start', 'reset-locales', 'server', 'sidecar', 'session']);
    expect(server.close).toHaveBeenCalledOnce();
    expect(app.close).toHaveBeenCalledOnce();
    expect(session.close).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(exit).not.toHaveBeenCalled();

    serverClosed.resolve();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(order).toEqual(['relay-start', 'reset-locales', 'server', 'sidecar', 'session', 'relay', 'change-log']);
  });

  it('stops the relay, then closes the change log, and exits only after both have finished', async () => {
    booted(undefined);
    const relayStopped = deferred();
    const logClosed = deferred();
    const stop = vi.fn(() => (order.push('relay'), relayStopped.promise));
    mocks.startServingRelay.mockImplementation(async () => (order.push('relay-start'), { stop }));
    changeLogClose.mockImplementation(() => (order.push('change-log'), logClosed.promise));
    connection();
    sidecar(true);
    await runStdio(configWith({ PATTY_HTTP: true }));

    handlers['stdin:end']?.();
    await vi.waitFor(() => expect(order).toContain('relay'));
    expect(order).not.toContain('change-log');
    expect(exit).not.toHaveBeenCalled();

    relayStopped.resolve();
    await vi.waitFor(() => expect(order).toContain('change-log'));
    expect(exit).not.toHaveBeenCalled();

    logClosed.resolve();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(order).toEqual(['relay-start', 'reset-locales', 'server', 'sidecar', 'session', 'relay', 'change-log']);
  });

  it('shuts down once however many of the signals arrive', async () => {
    booted(undefined);
    const { server } = connection();
    await runStdio(configWith());

    handlers['stdin:end']?.();
    handlers['stdin:close']?.();
    handlers['process:SIGTERM']?.();

    expect(server.close).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
  });

  it('ends a sidecar still waiting for its port, and closes no session when there is none', async () => {
    booted(undefined);
    const { server } = connection();
    mocks.connectStdio.mockResolvedValue({ server, session: undefined });
    const app = sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));

    handlers['process:SIGINT']?.();

    expect(app.close).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  it('logs a server or sidecar that fails to close and still exits 0', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    booted(undefined);
    const failure = new Error('close failed');
    const { server } = connection();
    server.close.mockRejectedValue(failure);
    await runStdio(configWith());

    handlers['process:SIGTERM']?.();

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(report).toHaveBeenCalledWith(failure);
  });
});
