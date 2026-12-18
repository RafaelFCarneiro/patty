import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { FRAME_STORAGE_CAP_BYTES, READ_ALLOWLIST, FRAME_API_RULES } from '../../../src/models/dashboard-bridge.js';

const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../../ui/${name}`, import.meta.url)), 'utf8');

type Listener = (event: unknown) => void;
type Window = {
  PattyBridge: Record<string, (...args: never[]) => unknown> & { FRAME_SANDBOX: string };
  PattyCore: { PROTOCOL_VERSION: number };
};

const load = (): Window => {
  const window: Record<string, unknown> = { document: {} };
  const context = vm.createContext({ window, URL, URLSearchParams, MessageChannel, Promise, Object, Array, Error });
  vm.runInContext(read('patty-core.js'), context);
  vm.runInContext(read('bridge.js'), context);
  return window as unknown as Window;
};

const bridge = load();
const core = bridge.PattyCore;
const B = bridge.PattyBridge as unknown as {
  FRAME_SANDBOX: string;
  isCanonicalPath: (p: unknown) => boolean;
  createReadMatcher: (reads: unknown) => (p: string) => boolean;
  queryString: (q: unknown) => string;
  findUnsupportedApis: (html: string, rules: unknown) => { api: string; replacement: string }[];
  createFrameStorage: (o: unknown) => {
    get: (k: string) => string | null;
    set: (k: string, v: string) => null;
    remove: (k: string) => null;
  };
  createFrameHost: (o: Record<string, unknown>) => { close: () => void };
};

const target = () => {
  const listeners: Record<string, Listener[]> = {};
  return {
    listeners,
    addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
    removeEventListener: (type: string, fn: Listener) => {
      listeners[type] = (listeners[type] ?? []).filter((l) => l !== fn);
    },
    fire: (type: string, event: unknown = {}) => [...(listeners[type] ?? [])].forEach((l) => l(event)),
  };
};

const memoryStorage = () => {
  const data = new Map<string, string>();
  return new Proxy(
    {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    } as Record<string, unknown>,
    {
      ownKeys: () => [...data.keys()],
      getOwnPropertyDescriptor: (_t, k) => (data.has(String(k)) ? { enumerable: true, configurable: true } : undefined),
      get: (t, k) => (typeof k === 'string' && data.has(k) ? data.get(k) : t[k as string]),
    },
  );
};

describe('the read matcher', () => {
  const matches = B.createReadMatcher(READ_ALLOWLIST);

  it('admits every allowlisted route, filling its parameters', () => {
    expect(matches('/api/accounts')).toBe(true);
    expect(matches('/api/transactions')).toBe(true);
    expect(matches('/api/budgets/status')).toBe(true);
  });

  it('refuses a route that is not listed, a deeper path and a sensitive one', () => {
    expect(matches('/api/hosting')).toBe(false);
    expect(matches('/api/dashboards/overview')).toBe(false);
    expect(matches('/api/auth/me')).toBe(false);
    expect(matches('/api/accounts/extra/deep/path')).toBe(false);
  });

  it('refuses a path the URL parser would rewrite or that carries a query', () => {
    [
      '/api/../api/hosting',
      '/api/%2e%2e/hosting',
      '/api/accounts?x=1',
      '/api/accounts#x',
      '/api/ accounts',
      'api/accounts',
      '\\api',
    ].forEach((path) => expect(B.isCanonicalPath(path) && matches(path)).toBe(false));
    expect(B.isCanonicalPath(42)).toBe(false);
  });

  it('builds a query string from scalars and repeated keys', () => {
    expect(B.queryString({ month: 3, tag: ['a', 'b'] })).toBe('month=3&tag=a&tag=b');
    expect(B.queryString(undefined)).toBe('');
  });
});

describe('findUnsupportedApis', () => {
  const rules = FRAME_API_RULES.map((rule) => ({
    api: rule.api,
    pattern: rule.pattern.source,
    replacement: rule.replacement,
  }));

  it('names each blocked call a script uses', () => {
    const html = '<script>fetch("/api/x"); document.cookie; window.top.location</script>';
    expect(B.findUnsupportedApis(html, rules).map((use) => use.api)).toEqual(
      expect.arrayContaining(['fetch', 'document.cookie', 'top']),
    );
  });

  it('ignores markup and names outside script bodies', () => {
    expect(B.findUnsupportedApis('<p>fetch the parent</p><script>rect.top; el.parentElement</script>', rules)).toEqual(
      [],
    );
  });
});

describe('createFrameStorage', () => {
  const make = (storage = memoryStorage(), dashboard = 'overview', capBytes = FRAME_STORAGE_CAP_BYTES) =>
    B.createFrameStorage({ storage, prefix: 'patty.', dashboard, capBytes, encoder: new TextEncoder() });

  it('keeps a dashboard under its own prefix, apart from another and from the shell', () => {
    const storage = memoryStorage();
    make(storage, 'a:b').set('k', 'v');
    expect((storage as unknown as { getItem: (k: string) => string }).getItem('patty.a%3Ab:k')).toBe('v');
    expect(make(storage, 'a').get('b:k')).toBeNull();
    expect(make(storage, 'a:b').get('k')).toBe('v');
  });

  it('removes a key', () => {
    const storage = make();
    storage.set('k', 'v');
    storage.remove('k');
    expect(storage.get('k')).toBeNull();
  });

  it('refuses a write over the cap, counting bytes and releasing the replaced value', () => {
    const storage = make(memoryStorage(), 'o', 40);
    storage.set('k', 'x'.repeat(10));
    expect(() => storage.set('other', 'y'.repeat(30))).toThrow('quota_exceeded');
    expect(() => storage.set('k', 'z'.repeat(15))).not.toThrow();
    expect(() => make(memoryStorage(), 'o', 40).set('k', 'é'.repeat(30))).toThrow('quota_exceeded');
  });
});

describe('createFrameHost', () => {
  const origin = 'null';
  const setup = (overrides: Record<string, unknown> = {}) => {
    const listen = target();
    const frame = Object.assign(target(), { contentWindow: { postMessage: vi.fn() } as { postMessage: typeof vi.fn } });
    const options = {
      frame,
      listen,
      isReadAllowed: (p: string) => p === '/api/accounts',
      read: vi.fn(async () => ({ ok: true, status: 200, body: [] })),
      confirm: vi.fn(async () => true),
      toast: vi.fn(),
      navigate: vi.fn(),
      setQuery: vi.fn(),
      storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onError: vi.fn(),
      onLeft: vi.fn(),
      ...overrides,
    };
    const host = B.createFrameHost(options);
    const ready = (event: Record<string, unknown> = {}) =>
      listen.fire('message', {
        source: frame.contentWindow,
        origin,
        data: { patty: core.PROTOCOL_VERSION, type: 'ready' },
        ...event,
      });
    return { listen, frame, options, host, ready };
  };
  const portOf = (frame: { contentWindow: { postMessage: unknown } }) => {
    const calls = (frame.contentWindow.postMessage as { mock: { calls: unknown[][] } }).mock.calls;
    return calls.map((call) => (call[2] as MessagePort[] | undefined)?.[0]).filter(Boolean) as MessagePort[];
  };

  it('hands the port to the frame it created, once, naming the protocol', () => {
    const { frame, ready } = setup();
    ready();
    expect(frame.contentWindow.postMessage).toHaveBeenCalledWith({ patty: core.PROTOCOL_VERSION, type: 'port' }, '*', [
      expect.anything(),
    ]);
    ready();
    expect(portOf(frame)).toHaveLength(1);
    portOf(frame)[0]?.close();
  });

  it.each([
    ['another window', { source: {} }],
    ['an origin that is not opaque', { origin: 'http://127.0.0.1:3000' }],
    [
      'a message that is not ready',
      { data: { patty: core.PROTOCOL_VERSION, type: 'get', id: 1, path: '/api/accounts' } },
    ],
    ['a wrong protocol version', { data: { patty: 99, type: 'ready' } }],
  ])('gives no port to %s', (_name, event) => {
    const { frame, ready } = setup();
    ready(event);
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
  });

  it('gives no port after the frame has loaded', () => {
    const { frame, ready } = setup();
    frame.fire('load');
    ready();
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
  });

  it('closes and reports when the frame loads a second time', () => {
    const { frame, options, listen } = setup();
    frame.fire('load');
    expect(options.onLeft).not.toHaveBeenCalled();
    frame.fire('load');
    expect(options.onLeft).toHaveBeenCalledTimes(1);
    expect(listen.listeners['message']).toEqual([]);
    expect(frame.listeners['load']).toEqual([]);
  });

  it('stops listening once closed', () => {
    const { frame, host, ready } = setup();
    host.close();
    ready();
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
  });

  const converse = async (message: Record<string, unknown>, overrides: Record<string, unknown> = {}) => {
    const ctx = setup(overrides);
    ctx.ready();
    const port = portOf(ctx.frame)[0] as MessagePort;
    const incoming = new Promise<{ data: Record<string, unknown> }>((resolve) => {
      port.onmessage = resolve as never;
    });
    // The host holds port1; the frame holds port2 — port is the one handed to the frame.
    port.postMessage({ patty: core.PROTOCOL_VERSION, ...message });
    const reply = await Promise.race([incoming, new Promise<null>((resolve) => setTimeout(() => resolve(null), 50))]);
    port.close();
    return { ...ctx, reply: reply?.data ?? null };
  };

  it('answers an allowed read by id with the shell result', async () => {
    const { reply, options } = await converse({ type: 'get', id: 7, path: '/api/accounts', query: { a: 1 } });
    expect(options.read).toHaveBeenCalledWith('/api/accounts', { a: 1 });
    expect(reply).toMatchObject({ type: 'reply', id: 7, result: { ok: true, status: 200 } });
  });

  it('refuses a read outside the allowlist without calling the shell', async () => {
    const { reply, options } = await converse({ type: 'get', id: 8, path: '/api/hosting' });
    expect(options.read).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ type: 'reply', id: 8, error: 'not_allowed' });
  });

  it('ignores a message that does not match a schema, and an unknown type', async () => {
    const bad = await converse({ type: 'get', id: 'x', path: 5 });
    expect(bad.options.read).not.toHaveBeenCalled();
    const unknown = await converse({ type: 'send', id: 1, path: '/api/accounts' });
    expect(unknown.reply).toBeNull();
  });

  it('reports a storage failure as the error of the reply', async () => {
    const storage = {
      get: vi.fn(),
      set: vi.fn(() => {
        throw new Error('quota_exceeded');
      }),
      remove: vi.fn(),
    };
    const { reply } = await converse({ type: 'storage.set', id: 2, key: 'k', value: 'v' }, { storage });
    expect(reply).toMatchObject({ id: 2, error: 'quota_exceeded' });
  });

  it('forwards an error report to the shell', async () => {
    const { options } = await converse({ type: 'error', kind: 'csp', message: 'blocked' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(options.onError).toHaveBeenCalledWith('csp', 'blocked');
  });
});

describe('the sandbox of a frame', () => {
  it('grants allow-scripts and nothing else, never allow-same-origin', () => {
    expect(B.FRAME_SANDBOX).toBe('allow-scripts');
    expect(B.FRAME_SANDBOX).not.toContain('same-origin');
  });

  it('speaks the protocol version the model names', async () => {
    const { BRIDGE_PROTOCOL_VERSION } = await import('../../../src/models/dashboard-bridge.js');
    expect(core.PROTOCOL_VERSION).toBe(BRIDGE_PROTOCOL_VERSION);
  });
});
