import { connect, Server, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as time from '../../../src/common/time.js';
import { WebPageCause } from '../../../src/models/web-page.js';

// Routes, hooks and the MCP route are the edges' business; this suite is about the sidecar's wait for its port.
vi.mock('../../../src/diplomat/http/hooks/auth.js', () => ({ registerAuthHook: vi.fn() }));
vi.mock('../../../src/diplomat/http/hooks/demo-marker.js', () => ({ registerDemoMarkerHook: vi.fn() }));
vi.mock('../../../src/diplomat/http/routes.js', () => ({ registerRoutes: vi.fn() }));
vi.mock('../../../src/diplomat/mcp/route.js', () => ({ registerMcpRoute: vi.fn() }));
// The real interruptible sleep, with the interval under each test's control.
const interval = vi.hoisted(() => ({ ms: 10 }));
vi.mock('../../../src/common/time.js', async (importOriginal) => {
  const { sleep } = await importOriginal<typeof time>();
  return { sleep: (_ms: number, signal?: AbortSignal) => sleep(interval.ms, signal) };
});

const { startHttpSidecar } = await import('../../../src/composition/http.js');

const HOST = '127.0.0.1';
/** An address of the documentation range: no interface has it, so binding it fails for a reason other than use. */
const UNASSIGNABLE_HOST = '192.0.2.1';
const SURFACE = { changeBus: { subscribe: vi.fn() } } as never;

let logged: ReturnType<typeof vi.spyOn>;
let printed: ReturnType<typeof vi.spyOn>;
let cleanups: Array<() => Promise<void>>;

beforeEach(() => {
  interval.ms = 10;
  cleanups = [];
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  printed = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(async () => {
  for (const cleanup of cleanups) await cleanup();
  vi.restoreAllMocks();
});

const holdPort = async (): Promise<{ port: number; release: () => Promise<void> }> => {
  const holder = new Server();
  await new Promise<void>((resolve) => holder.listen(0, HOST, resolve));
  const release = (): Promise<void> => new Promise((resolve) => holder.close(() => resolve()));
  cleanups.push(release);
  return { port: (holder.address() as AddressInfo).port, release };
};

const freePort = async (): Promise<number> => {
  const { port, release } = await holdPort();
  await release();
  return port;
};

const isListeningOn = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = connect(port, HOST);
    probe.once('connect', () => (probe.destroy(), resolve(true)));
    probe.once('error', () => resolve(false));
  });

type Options = NonNullable<Parameters<typeof startHttpSidecar>[4]>;

const started = (port: number, options: Options = {}, host = HOST) => {
  const report = vi.fn<(cause: WebPageCause) => void>();
  const onOpen = vi.fn(async (_origin: string, _closing: AbortSignal) => undefined);
  const sidecar = startHttpSidecar(SURFACE, '1.0.0', port, host, { report, onOpen, ...options });
  const listen = vi.spyOn(sidecar.app, 'listen');
  cleanups.unshift(sidecar.close);
  return { sidecar, report, onOpen, listen };
};

const lines = (): string[] => logged.mock.calls.map((call: unknown[]) => String(call[0]));
const pause = (ms = 60) => new Promise((resume) => setTimeout(resume, ms));
const leftToService = async () => true;

describe('startHttpSidecar — a held port', () => {
  it('waits, then opens by itself once the port is free, one line for each change and none on stdout', async () => {
    const held = await holdPort();
    const { sidecar, report, onOpen, listen } = started(held.port);
    await sidecar.firstAttempt;
    await vi.waitFor(() => expect(listen.mock.calls.length).toBeGreaterThan(2));
    expect(report.mock.calls).toEqual([[WebPageCause.enum.port_in_use]]);
    expect(onOpen).not.toHaveBeenCalled();

    await held.release();
    await vi.waitFor(() => expect(onOpen).toHaveBeenCalled());

    expect(onOpen).toHaveBeenCalledExactlyOnceWith(`http://${HOST}:${held.port}`, expect.any(AbortSignal));
    expect(report).toHaveBeenLastCalledWith(WebPageCause.enum.open);
    expect(await isListeningOn(held.port)).toBe(true);
    expect(lines()).toEqual([
      expect.stringContaining('Dashboards will open when the port is free'),
      expect.stringContaining('HTTP sidecar up'),
    ]);
    expect(printed).not.toHaveBeenCalled();
  });

  it('ends the wait at once on close, however long the interval, and never takes the port', async () => {
    interval.ms = 60_000;
    const held = await holdPort();
    const { sidecar } = started(held.port);
    await sidecar.firstAttempt;
    await vi.waitFor(() => expect(lines()).toHaveLength(1));

    await sidecar.close();
    await held.release();

    expect(await isListeningOn(held.port)).toBe(false);
  });

  it('leaves nothing listening when closed while the port is being bound, and opens nothing', async () => {
    const port = await freePort();
    const { sidecar, onOpen } = started(port);

    await sidecar.close();

    expect(await isListeningOn(port)).toBe(false);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('closes only after what opening started has finished', async () => {
    const order: string[] = [];
    let finish: () => void = () => undefined;
    const onOpen = () => new Promise<void>((done) => (finish = () => (order.push('opened'), done())));
    const { sidecar, report } = started(await freePort(), { onOpen });
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(WebPageCause.enum.open));

    const closed = sidecar.close().then(() => order.push('closed'));
    await pause();
    expect(order).toEqual([]);
    finish();
    await closed;

    expect(order).toEqual(['opened', 'closed']);
  });

  it('also closes only after what a late opening started has finished', async () => {
    const order: string[] = [];
    let finish: () => void = () => undefined;
    const onOpen = () => new Promise<void>((done) => (finish = () => (order.push('opened'), done())));
    const held = await holdPort();
    const { sidecar, report } = started(held.port, { onOpen });
    await sidecar.firstAttempt;
    await held.release();
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(WebPageCause.enum.open));

    const closed = sidecar.close().then(() => order.push('closed'));
    await pause();
    expect(order).toEqual([]);
    finish();
    await closed;

    expect(order).toEqual(['opened', 'closed']);
  });
});

describe('startHttpSidecar — what is not waited for', () => {
  it('reports a failure other than a held port once, and does not try again', async () => {
    const { sidecar, report, listen, onOpen } = started(0, {}, UNASSIGNABLE_HOST);
    await sidecar.firstAttempt;
    await pause();

    expect(report.mock.calls).toEqual([[WebPageCause.enum.failed]]);
    expect(listen).not.toHaveBeenCalled();
    expect(lines()).toEqual([expect.stringContaining('HTTP sidecar disabled')]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('leaves a held port to the installed background service', async () => {
    const held = await holdPort();
    const { sidecar, report } = started(held.port, { isPortLeftToService: leftToService });
    await sidecar.firstAttempt;
    await held.release();
    await pause();

    expect(report.mock.calls).toEqual([[WebPageCause.enum.background_service]]);
    expect(lines()).toEqual([expect.stringContaining('left to the background service')]);
    expect(await isListeningOn(held.port)).toBe(false);
  });

  it('asks before every retry, so a service installed during the wait ends it', async () => {
    const held = await holdPort();
    const isPortLeftToService = vi.fn(async () => false);
    const { sidecar, report } = started(held.port, { isPortLeftToService });
    await sidecar.firstAttempt;
    await vi.waitFor(() => expect(isPortLeftToService.mock.calls.length).toBeGreaterThan(2));

    isPortLeftToService.mockResolvedValue(true);
    await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith(WebPageCause.enum.background_service));
    await held.release();
    await pause();

    expect(await isListeningOn(held.port)).toBe(false);
    expect(lines()).toHaveLength(2);
  });

  it('does not make a shutdown wait for a service check, and binds, reports and logs nothing after it', async () => {
    const held = await holdPort();
    const isPortLeftToService = vi.fn(() => new Promise<boolean>(() => undefined));
    const { sidecar, report, onOpen } = started(held.port, { isPortLeftToService });
    await sidecar.firstAttempt;
    await vi.waitFor(() => expect(isPortLeftToService).toHaveBeenCalled());

    await sidecar.close();
    await held.release();
    await pause();

    expect(await isListeningOn(held.port)).toBe(false);
    expect(report).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(lines()).toEqual([]);
  });

  it('binds nothing when closed during the check before a retry', async () => {
    const held = await holdPort();
    const isPortLeftToService = vi
      .fn(() => new Promise<boolean>(() => undefined))
      .mockImplementationOnce(async () => false);
    const { sidecar, listen } = started(held.port, { isPortLeftToService });
    await sidecar.firstAttempt;
    await vi.waitFor(() => expect(isPortLeftToService).toHaveBeenCalledTimes(2));
    await held.release();
    listen.mockClear();

    await sidecar.close();

    expect(listen).not.toHaveBeenCalled();
  });

  it('does not wait for a check asked after the shutdown began', async () => {
    const held = await holdPort();
    const isPortLeftToService = () => new Promise<boolean>(() => undefined);
    const { sidecar, report } = started(held.port, { isPortLeftToService });

    await sidecar.close();

    expect(report).not.toHaveBeenCalled();
    expect(lines()).toEqual([]);
  });

  it('stays silent when an abandoned service check fails after the shutdown', async () => {
    const held = await holdPort();
    let fail: (reason: Error) => void = () => undefined;
    const isPortLeftToService = vi.fn(() => new Promise<boolean>((_, reject) => (fail = reject)));
    const { sidecar, report } = started(held.port, { isPortLeftToService });
    await sidecar.firstAttempt;
    await vi.waitFor(() => expect(isPortLeftToService).toHaveBeenCalled());

    await sidecar.close();
    fail(new Error('the check timed out'));
    await pause();

    expect(report).not.toHaveBeenCalled();
    expect(lines()).toEqual([]);
  });

  it('does not wait when the service cannot be checked, and says why on stderr', async () => {
    const held = await holdPort();
    const isPortLeftToService = vi.fn(async () => Promise.reject(new Error('no manifest access')));
    const { sidecar, report } = started(held.port, { isPortLeftToService });
    await sidecar.firstAttempt;
    await pause();

    expect(report.mock.calls).toEqual([[WebPageCause.enum.failed]]);
    expect(isPortLeftToService).toHaveBeenCalledOnce();
    expect(lines()).toEqual([expect.stringContaining('no manifest access')]);
  });
});

describe('startHttpSidecar — a failure while opening', () => {
  const failure = new Error('announcement failed');
  const onOpen = async () => Promise.reject(failure);

  it('rejects `firstAttempt` when the page opened at startup', async () => {
    const { sidecar } = started(await freePort(), { onOpen });

    await expect(sidecar.firstAttempt).rejects.toBe(failure);
  });

  it('only logs it when the page opened late', async () => {
    const held = await holdPort();
    const { sidecar } = started(held.port, { onOpen });
    await sidecar.firstAttempt;

    await held.release();

    await vi.waitFor(() =>
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('a follow-up step failed'), failure),
    );
    expect(await isListeningOn(held.port)).toBe(true);
  });
});
