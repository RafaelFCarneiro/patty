import { okAsync } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../../../src/config.js';

const mocks = vi.hoisted(() => ({
  boot: vi.fn(),
  connectStdio: vi.fn<(...args: unknown[]) => unknown>(),
  startHttpSidecar: vi.fn(),
  startServingRelay: vi.fn(),
  followService: vi.fn(async () => undefined),
}));

vi.mock('../../../src/composition/boot.js', () => ({ boot: mocks.boot }));
vi.mock('../../../src/diplomat/mcp/stdio.js', () => ({ connectStdio: mocks.connectStdio }));
vi.mock('../../../src/composition/http.js', () => ({ startHttpSidecar: mocks.startHttpSidecar }));
vi.mock('../../../src/composition/change-log.js', () => ({ startServingRelay: mocks.startServingRelay }));
vi.mock('../../../src/composition/service.js', () => ({ followService: mocks.followService }));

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
    ...overrides,
  }) as Config;

type Handlers = Record<string, () => void>;
let handlers: Handlers;
let exit: ReturnType<typeof vi.spyOn>;
let order: string[];
let changeLogClose: ReturnType<typeof vi.fn>;
let runtime: { tag: string; changeLog: { close: ReturnType<typeof vi.fn> } };
const DB = { tag: 'db' };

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

const sidecar = (listening: boolean, port = 51737) => {
  const app = {
    close: vi.fn(() => (order.push('sidecar'), Promise.resolve())),
    server: { address: () => ({ port }) },
  };
  mocks.startHttpSidecar.mockResolvedValue({ listening, app });
  return app;
};

const booted = (stdio: unknown = undefined) => {
  const issueAndAnnounceSetup = vi.fn(async () => undefined);
  mocks.boot.mockReturnValue(
    okAsync({ db: DB, runtime, prepared: { auth: { tag: 'auth' }, stdio, issueAndAnnounceSetup } }),
  );
  return issueAndAnnounceSetup;
};

const relay = () => {
  const stop = vi.fn(() => (order.push('relay'), Promise.resolve()));
  mocks.startServingRelay.mockResolvedValue({ stop });
  return stop;
};

beforeEach(() => {
  handlers = {};
  order = [];
  changeLogClose = vi.fn(() => (order.push('change-log'), Promise.resolve()));
  runtime = { tag: 'runtime', changeLog: { close: changeLogClose } };
  mocks.startServingRelay.mockResolvedValue(null);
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

  it('brings an older background service along before booting, so it runs before anything migrates', async () => {
    booted(undefined);
    connection();

    expect((await runStdio(configWith())).isOk()).toBe(true);
    expect(mocks.followService).toHaveBeenCalledExactlyOnceWith(configWith());
    const [followed] = mocks.followService.mock.invocationCallOrder;
    const [bootedAt] = mocks.boot.mock.invocationCallOrder;
    expect(followed).toBeLessThan(bootedAt ?? 0);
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

    expect(mocks.startHttpSidecar).toHaveBeenCalledWith(runtime, expect.any(String), 51737, '127.0.0.1', {
      auth: { tag: 'auth' },
      trustProxy: false,
      hosting: { authRequired: false },
    });
    expect(announce).toHaveBeenCalledWith('http://127.0.0.1:51737');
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

    expect(order).toEqual(['server', 'sidecar', 'session']);
    expect(server.close).toHaveBeenCalledOnce();
    expect(app.close).toHaveBeenCalledOnce();
    expect(session.close).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(exit).not.toHaveBeenCalled();

    serverClosed.resolve();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(order).toEqual(['server', 'sidecar', 'session', 'relay', 'change-log']);
  });

  it('stops the relay, then closes the change log, and exits only after both have finished', async () => {
    booted(undefined);
    const relayStopped = deferred();
    const logClosed = deferred();
    mocks.startServingRelay.mockResolvedValue({ stop: vi.fn(() => (order.push('relay'), relayStopped.promise)) });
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
    expect(order).toEqual(['server', 'sidecar', 'session', 'relay', 'change-log']);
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

  it('closes no sidecar that never bound, and no session when there is none', async () => {
    booted(undefined);
    const { server } = connection();
    mocks.connectStdio.mockResolvedValue({ server, session: undefined });
    const app = sidecar(false);
    await runStdio(configWith({ PATTY_HTTP: true }));

    handlers['process:SIGINT']?.();

    expect(app.close).not.toHaveBeenCalled();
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
