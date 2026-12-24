import { connect, Server, type AddressInfo } from 'node:net';
import { errAsync, ok, okAsync } from 'neverthrow';
import { databaseErrors } from '../../../src/models/database.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../../../src/config.js';
import {
  SERVICE_ENV_VAR,
  SERVICE_RESTART_EXIT_CODE,
  ServicePlatform,
  serviceMainPortWaitingMessage,
} from '../../../src/models/service.js';
import { WebPageStanding } from '../../../src/models/web-page.js';

const mocks = vi.hoisted(() => ({
  boot: vi.fn(),
  startServingRelay: vi.fn(),
  openProxyListener: vi.fn(),
  watchIfService: vi.fn<(...args: unknown[]) => unknown>(() => null),
  waitIfServiceBehind: vi.fn<(config: Config) => boolean>((config) => config.PATTY_SERVICE !== undefined),
}));

vi.mock('../../../src/composition/boot.js', () => ({ boot: mocks.boot }));
vi.mock('../../../src/composition/change-log.js', () => ({ startServingRelay: mocks.startServingRelay }));
vi.mock('../../../src/composition/proxy.js', () => ({ openProxyListener: mocks.openProxyListener }));
vi.mock('../../../src/composition/service-watch.js', () => ({
  watchIfService: mocks.watchIfService,
  waitIfServiceBehind: mocks.waitIfServiceBehind,
}));
// Routes, hooks and the MCP route are the edges' business; this suite is about the process lifecycle around them.
vi.mock('../../../src/diplomat/http/hooks/auth.js', () => ({ registerAuthHook: vi.fn() }));
vi.mock('../../../src/diplomat/http/hooks/demo-marker.js', () => ({ registerDemoMarkerHook: vi.fn() }));
vi.mock('../../../src/diplomat/http/routes.js', () => ({ registerRoutes: vi.fn() }));
vi.mock('../../../src/diplomat/mcp/route.js', () => ({ registerMcpRoute: vi.fn() }));
// The service's wait for the main port, shortened: the retry is what is under test, not its interval.
vi.mock('../../../src/common/time.js', () => ({ sleep: () => new Promise((resume) => setTimeout(resume, 10)) }));

const { holdWebPage } = await import('../../../src/composition/web-page.js');
const { runHttp, startHttpSidecar } = await import('../../../src/composition/http.js');

const CONFIG = { HOST: '127.0.0.1', PORT: 0, TRUST_PROXY: false } as Config;

type Handlers = Record<string, () => void>;
let handlers: Handlers;
let order: string[];
let exit: ReturnType<typeof vi.spyOn>;

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};

const booted = (closeLog: () => Promise<void>) => {
  const runtime = { changeLog: { close: vi.fn(closeLog) }, changeBus: { subscribe: vi.fn() } };
  const issueAndAnnounceSetup = vi.fn(async () => undefined);
  const webPage = holdWebPage(WebPageStanding.enum.opening);
  mocks.boot.mockReturnValue(
    okAsync({ runtime, webPage, prepared: { auth: { mode: 'disabled' }, issueAndAnnounceSetup } }),
  );
  return { runtime, issueAndAnnounceSetup, webPage };
};

beforeEach(() => {
  handlers = {};
  order = [];
  vi.spyOn(process, 'on').mockImplementation(((event: string, handler: () => void) => {
    handlers[event] = handler;
    return process;
  }) as never);
  exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  // The listening socket's close is the server shutting down: observe it in the same order as the other stages.
  const closeServer = Server.prototype.close;
  vi.spyOn(Server.prototype, 'close').mockImplementation(function (this: Server, ...args: Parameters<Server['close']>) {
    order.push('server');
    return closeServer.apply(this, args);
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.openProxyListener.mockResolvedValue(ok(null));
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.values(mocks).forEach((mock) => mock.mockReset());
});

describe('runHttp — change relay lifecycle (ADR-036)', () => {
  it('starts the change relay on the runtime once listening, before announcing the setup code', async () => {
    const { runtime, issueAndAnnounceSetup } = booted(async () => undefined);
    mocks.startServingRelay.mockImplementation(async () => (order.push('relay-start'), { stop: vi.fn() }));
    issueAndAnnounceSetup.mockImplementation(async () => void order.push('announce'));

    const started = await runHttp(CONFIG);

    expect(started.isOk()).toBe(true);
    expect(mocks.startServingRelay).toHaveBeenCalledExactlyOnceWith(runtime);
    expect(order).toEqual(['relay-start', 'announce']);
    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
  });

  it('on a signal stops the relay, then the server, then the change log, and exits only after all three', async () => {
    const relayStopped = deferred();
    const logClosed = deferred();
    booted(() => (order.push('change-log'), logClosed.promise));
    mocks.startServingRelay.mockResolvedValue({ stop: vi.fn(() => (order.push('relay'), relayStopped.promise)) });
    await runHttp(CONFIG);

    handlers.SIGINT?.();
    await vi.waitFor(() => expect(order).toEqual(['relay']));
    expect(exit).not.toHaveBeenCalled();

    relayStopped.resolve();
    await vi.waitFor(() => expect(order).toEqual(['relay', 'server', 'change-log']));
    expect(exit).not.toHaveBeenCalled();

    logClosed.resolve();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(order).toEqual(['relay', 'server', 'change-log']);
  });

  it('still closes the server and the change log, and exits, when the relay fails to stop', async () => {
    const failure = new Error('relay would not stop');
    const { runtime } = booted(async () => void order.push('change-log'));
    mocks.startServingRelay.mockResolvedValue({ stop: vi.fn(async () => Promise.reject(failure)) });
    await runHttp(CONFIG);

    handlers.SIGTERM?.();

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(order).toEqual(['server', 'change-log']);
    expect(runtime.changeLog.close).toHaveBeenCalledOnce();
  });

  it('shuts down once however many signals arrive', async () => {
    const { runtime } = booted(async () => undefined);
    mocks.startServingRelay.mockResolvedValue({ stop: vi.fn(async () => undefined) });
    await runHttp(CONFIG);

    handlers.SIGINT?.();
    handlers.SIGTERM?.();
    handlers.SIGINT?.();

    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
    expect(runtime.changeLog.close).toHaveBeenCalledOnce();
  });

  it('shuts down without a relay when it could not start', async () => {
    const { runtime } = booted(async () => undefined);
    mocks.startServingRelay.mockResolvedValue(null);
    await runHttp(CONFIG);

    handlers.SIGTERM?.();

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(runtime.changeLog.close).toHaveBeenCalledOnce();
  });
});

describe('runHttp — proxy listener lifecycle', () => {
  const proxyApp = (close: () => Promise<void>) => {
    const app = { close: vi.fn(close) };
    mocks.openProxyListener.mockResolvedValue(ok(app));
    return app;
  };

  it('on a signal closes the proxy listener, then the server, then the change log, then exits', async () => {
    const { runtime } = booted(async () => void order.push('change-log'));
    mocks.startServingRelay.mockResolvedValue(null);
    const proxy = proxyApp(async () => void order.push('proxy'));
    await runHttp(CONFIG);

    handlers.SIGTERM?.();

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(order).toEqual(['proxy', 'server', 'change-log']);
    expect(proxy.close).toHaveBeenCalledOnce();
    expect(runtime.changeLog.close).toHaveBeenCalledOnce();
  });

  it('still closes the change log and exits when the proxy listener fails to close', async () => {
    const { runtime } = booted(async () => void order.push('change-log'));
    mocks.startServingRelay.mockResolvedValue(null);
    proxyApp(async () => Promise.reject(new Error('proxy would not close')));
    await runHttp(CONFIG);

    handlers.SIGTERM?.();

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(order).toEqual(['server', 'change-log']);
    expect(runtime.changeLog.close).toHaveBeenCalledOnce();
  });
});

/** A port another process holds, as a stdio sidecar would hold the main port. */
const holdPort = async (): Promise<{ port: number; release: () => Promise<void> }> => {
  const holder = new Server();
  await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve));
  const port = (holder.address() as AddressInfo).port;
  return { port, release: () => new Promise((resolve) => holder.close(() => resolve())) };
};

const isListeningOn = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = connect(port, '127.0.0.1');
    probe.once('connect', () => (probe.destroy(), resolve(true)));
    probe.once('error', () => resolve(false));
  });

describe('runHttp — as the background service (ADR-040 §4)', () => {
  const SERVICE = { ...CONFIG, [SERVICE_ENV_VAR]: ServicePlatform.enum.systemd } as Config;

  it('opens the proxy listener and the relay at once while a sidecar holds the main port', async () => {
    booted(async () => undefined);
    mocks.startServingRelay.mockImplementation(async () => (order.push('relay-start'), null));
    mocks.openProxyListener.mockImplementation(async () => (order.push('proxy'), ok(null)));
    const sidecar = await holdPort();

    expect((await runHttp({ ...SERVICE, PORT: sidecar.port })).isOk()).toBe(true);
    expect(order).toEqual(['relay-start', 'proxy']);
    expect(console.error).toHaveBeenCalledWith(serviceMainPortWaitingMessage(sidecar.port));

    // The sidecar's socket closing shows in the order too: the service takes the port only after it.
    await sidecar.release();
    await vi.waitFor(async () => expect(await isListeningOn(sidecar.port)).toBe(true), { timeout: 5000 });
    expect(order).toEqual(['relay-start', 'proxy', 'server']);
    expect(mocks.startServingRelay).toHaveBeenCalledOnce();
    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  it('reports its page waiting while the main port is held, and open once it has it', async () => {
    const { webPage } = booted(async () => undefined);
    const sidecar = await holdPort();
    await runHttp({ ...SERVICE, PORT: sidecar.port });
    expect(webPage.read()).toBe(WebPageStanding.enum.port_in_use);

    await sidecar.release();

    await vi.waitFor(() => expect(webPage.read()).toBe(WebPageStanding.enum.open), { timeout: 5000 });
    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  it('stops waiting for the main port on shutdown, exiting cleanly once', async () => {
    booted(async () => undefined);
    const sidecar = await holdPort();
    await runHttp({ ...SERVICE, PORT: sidecar.port });

    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    await sidecar.release();
    await new Promise((resume) => setTimeout(resume, 50));
    expect(exit.mock.calls).toEqual([[0]]);
    expect(mocks.startServingRelay).toHaveBeenCalledOnce();
  });

  it('hands over to the unit when the watch asks: watch stopped, proxy closed first, the restart code', async () => {
    booted(async () => undefined);
    const stop = vi.fn(() => order.push('watch'));
    mocks.watchIfService.mockReturnValue({ stop });
    mocks.openProxyListener.mockResolvedValue(ok({ close: async () => order.push('proxy-close') }));
    await runHttp(SERVICE);
    const [, , restart] = mocks.watchIfService.mock.calls[0] as [unknown, unknown, () => void];

    restart();
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
    expect(exit.mock.calls).toEqual([[SERVICE_RESTART_EXIT_CODE]]);
    expect(order).toEqual(['watch', 'proxy-close', 'server']);
    expect(stop).toHaveBeenCalledOnce();
  });

  it('starts the watch before either listener binds, so the first write is already checked', async () => {
    booted(async () => undefined);
    mocks.watchIfService.mockImplementation(() => (order.push('watch-start'), { stop: vi.fn() }));
    mocks.startServingRelay.mockImplementation(async () => (order.push('relay'), null));
    mocks.openProxyListener.mockImplementation(async () => (order.push('proxy-open'), ok(null)));
    await runHttp({ ...SERVICE, PORT: 0 });
    expect(order).toEqual(['watch-start', 'relay', 'proxy-open']);
    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
  });

  it('waits for a newer version instead of exiting when its database is ahead, opening no listener', async () => {
    mocks.boot.mockReturnValue(errAsync(databaseErrors.ahead('2.0.0')));
    expect((await runHttp(SERVICE)).isOk()).toBe(true);
    expect(mocks.waitIfServiceBehind).toHaveBeenCalledExactlyOnceWith(SERVICE);
    expect(mocks.openProxyListener).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('guards writes on the proxy listener in the service only, through the watch', async () => {
    booted(async () => undefined);
    const isWriteRefused = vi.fn(async () => true);
    mocks.watchIfService.mockReturnValue({ stop: vi.fn(), isWriteRefused });
    await runHttp({ ...SERVICE, PORT: 0 });
    const guard = mocks.openProxyListener.mock.calls[0]?.[5] as () => Promise<boolean>;
    expect(await guard()).toBe(true);
    expect(isWriteRefused).toHaveBeenCalledOnce();
    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());

    mocks.openProxyListener.mockClear();
    exit.mockClear();
    await runHttp({ ...CONFIG, PORT: 0 });
    expect(mocks.openProxyListener.mock.calls[0]?.[5]).toBeUndefined();
    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
  });

  it('refuses a database ahead outside the service, as before', async () => {
    mocks.boot.mockReturnValue(errAsync(databaseErrors.ahead('2.0.0')));
    expect((await runHttp(CONFIG))._unsafeUnwrapErr()).toEqual(databaseErrors.ahead('2.0.0'));
  });

  it('is still fatal on a taken port outside the service', async () => {
    booted(async () => undefined);
    const held = await holdPort();
    await expect(runHttp({ ...CONFIG, PORT: held.port })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(mocks.openProxyListener).not.toHaveBeenCalled();
    await held.release();
  });

  it('keeps the main port from a stdio sidecar started after it: the sidecar yields', async () => {
    const { runtime } = booted(async () => undefined);
    mocks.startServingRelay.mockResolvedValue(null);
    const free = await holdPort();
    await free.release();
    await runHttp({ ...SERVICE, PORT: free.port });

    const sidecar = startHttpSidecar(runtime as never, '1.0.0', free.port);
    await sidecar.started;
    expect(sidecar.app.server.listening).toBe(false);
    expect(await isListeningOn(free.port)).toBe(true);
    await sidecar.close();
    handlers.SIGTERM?.();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });
});
