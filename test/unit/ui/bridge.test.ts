import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { bridgeConfig } from '../../../src/diplomat/http/bridge-config.js';
import {
  FRAME_API_RULES,
  FRAME_SANDBOX_TOKENS,
  FRAME_STORAGE_CAP_BYTES,
  READ_ALLOWLIST,
} from '../../../src/models/dashboard-bridge.js';

const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../../ui/${name}`, import.meta.url)), 'utf8');

type Listener = (event: unknown) => void;
type Window = {
  PattyBridge: Record<string, (...args: never[]) => unknown>;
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
  FRAME_TEXT: Record<string, Record<string, string>>;
  MAX_CONFIRM_TEXT_LENGTH: number;
  mountFrame: (o: Record<string, unknown>) => { close: () => void };
  isCanonicalPath: (p: unknown) => boolean;
  createReadMatcher: (reads: unknown) => (p: string) => boolean;
  queryString: (q: unknown) => string;
  findUnsupportedApis: (html: string, rules: unknown) => { api: string; replacement: string }[];
  sessionStorageOf: (source: object) => unknown;
  createFrameStorage: (o: unknown) => {
    get: (k: string) => string | null;
    set: (k: string, v: string) => null;
    remove: (k: string) => null;
  };
  createFrameHost: (o: Record<string, unknown>) => {
    close: () => void;
    changed: (entities: string[]) => void;
    settings: (baseCurrency: string) => void;
  };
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
      '//api/accounts',
      '/api/accounts/',
      '/API/accounts',
    ].forEach((path) => expect(matches(path), path).toBe(false));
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

describe('sessionStorageOf', () => {
  it('answers the storage of the window that has one', () => {
    const sessionStorage = memoryStorage();
    expect(B.sessionStorageOf({ sessionStorage })).toBe(sessionStorage);
  });

  it('fails each storage call, and nothing else, where reading the storage throws', () => {
    const blocked = B.sessionStorageOf({
      get sessionStorage(): never {
        throw new Error('SecurityError');
      },
    });
    const storage = B.createFrameStorage({
      storage: blocked,
      prefix: 'patty.',
      dashboard: 'budget',
      capBytes: 64,
      encoder: new TextEncoder(),
    });
    expect(() => storage.get('k')).toThrow('unavailable');
    expect(() => storage.set('k', 'v')).toThrow('unavailable');
    expect(() => storage.remove('k')).toThrow('unavailable');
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
  const SHELL_LINE = (B.FRAME_TEXT['en'] as Record<string, string>)['confirm_prefix'] as string;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const setup = (overrides: Record<string, unknown> = {}) => {
    const listen = target();
    const frame = Object.assign(target(), { contentWindow: { postMessage: vi.fn() } as { postMessage: typeof vi.fn } });
    const options = {
      frame,
      listen,
      isReadAllowed: (p: string) => p === '/api/accounts',
      read: vi.fn(async () => ({ ok: true, status: 200, body: [] })),
      confirm: vi.fn(async () => true),
      confirmPrefix: SHELL_LINE,
      toast: vi.fn(),
      navigate: vi.fn(),
      setQuery: vi.fn(),
      storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onError: vi.fn(),
      onLeft: vi.fn(),
      ...overrides,
    };
    const host = B.createFrameHost(options);
    const channels: MessageChannel[] = [];
    const ready = (event: Record<string, unknown> = {}) => {
      const channel = new MessageChannel();
      channels.push(channel);
      listen.fire('message', {
        source: frame.contentWindow,
        origin,
        data: { patty: core.PROTOCOL_VERSION, type: 'ready' },
        ports: [channel.port2],
        ...event,
      });
    };
    const takenFramePorts = () => channels.filter((channel) => channel.port2.onmessage).map((channel) => channel.port1);
    return { listen, frame, options, host, ready, takenFramePorts };
  };

  it('takes the port the frame it created sends, once, and posts nothing to its window', () => {
    const { frame, ready, takenFramePorts } = setup();
    ready();
    ready();
    expect(takenFramePorts()).toHaveLength(1);
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
    takenFramePorts()[0]?.close();
  });

  it.each([
    ['another window', { source: {} }],
    ['an origin that is not opaque', { origin: 'http://127.0.0.1:3000' }],
    [
      'a message that is not ready',
      { data: { patty: core.PROTOCOL_VERSION, type: 'get', id: 1, path: '/api/accounts' } },
    ],
    ['a wrong protocol version', { data: { patty: 99, type: 'ready' } }],
    ['a ready without a port', { ports: [] }],
    ['a ready with two ports', { ports: [new MessageChannel().port1, new MessageChannel().port1] }],
  ])('takes no port from %s', (_name, event) => {
    const { ready, takenFramePorts } = setup();
    ready(event);
    expect(takenFramePorts()).toEqual([]);
    const sent = 'ports' in event ? (event.ports as MessagePort[]) : [];
    expect(sent.filter((port) => port.onmessage)).toEqual([]);
  });

  it('takes the port when ready lands after the first load, once', () => {
    const { frame, ready, takenFramePorts } = setup();
    frame.fire('load');
    ready();
    expect(takenFramePorts()).toHaveLength(1);
    ready();
    expect(takenFramePorts()).toHaveLength(1);
    takenFramePorts()[0]?.close();
  });

  it('gives no port when ready lands after a second load', () => {
    const { frame, ready, takenFramePorts } = setup();
    frame.fire('load');
    frame.fire('load');
    ready();
    expect(takenFramePorts()).toEqual([]);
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
    const { host, ready, takenFramePorts } = setup();
    host.close();
    ready();
    expect(takenFramePorts()).toEqual([]);
  });

  const open = (overrides: Record<string, unknown> = {}) => {
    const ctx = setup(overrides);
    ctx.ready();
    ctx.frame.fire('load');
    // The host holds port1; the frame holds port2 — port is the one handed to the frame.
    const port = ctx.takenFramePorts()[0] as MessagePort;
    const incoming = new Promise<{ data: Record<string, unknown> }>((resolve) => {
      port.onmessage = resolve as never;
    });
    const send = (message: Record<string, unknown>) => port.postMessage({ patty: core.PROTOCOL_VERSION, ...message });
    return { ...ctx, port, incoming, send };
  };

  // For a message the shell answers: no timer of its own, only the test's timeout bounds the wait.
  const ask = async (message: Record<string, unknown>, overrides: Record<string, unknown> = {}) => {
    const ctx = open(overrides);
    ctx.send(message);
    const { data } = await ctx.incoming;
    ctx.port.close();
    return { ...ctx, reply: data };
  };

  // For a message that must go unanswered: silence can only be shown over a bounded wait.
  const sendExpectingNoReply = async (message: Record<string, unknown>) => {
    const ctx = open();
    ctx.send(message);
    const reply = await Promise.race([
      ctx.incoming,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 50)),
    ]);
    ctx.port.close();
    return { ...ctx, reply: reply?.data ?? null };
  };

  it('answers an allowed read by id with the shell result', async () => {
    const { reply, options } = await ask({ type: 'get', id: 7, path: '/api/accounts', query: { a: 1 } });
    expect(options.read).toHaveBeenCalledWith('/api/accounts', { a: 1 });
    expect(reply).toMatchObject({ type: 'reply', id: 7, result: { ok: true, status: 200 } });
  });

  it('refuses a read outside the allowlist without calling the shell', async () => {
    const { reply, options } = await ask({ type: 'get', id: 8, path: '/api/hosting' });
    expect(options.read).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ type: 'reply', id: 8, error: 'not_allowed' });
  });

  it('ignores a message that does not match a schema, and an unknown type', async () => {
    const bad = await sendExpectingNoReply({ type: 'get', id: 'x', path: 5 });
    expect(bad.options.read).not.toHaveBeenCalled();
    expect(bad.reply).toBeNull();
    const unknown = await sendExpectingNoReply({ type: 'send', id: 1, path: '/api/accounts' });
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
    const { reply } = await ask({ type: 'storage.set', id: 2, key: 'k', value: 'v' }, { storage });
    expect(reply).toMatchObject({ id: 2, error: 'quota_exceeded' });
  });

  it('answers storage.get with the stored value, and storage.remove with null after removing the key', async () => {
    const storage = { get: vi.fn(() => 'kept'), set: vi.fn(), remove: vi.fn(() => null) };
    const got = await ask({ type: 'storage.get', id: 3, key: 'k' }, { storage });
    expect(storage.get).toHaveBeenCalledWith('k');
    expect(got.reply).toMatchObject({ type: 'reply', id: 3, result: 'kept' });
    const removed = await ask({ type: 'storage.remove', id: 4, key: 'k' }, { storage });
    expect(storage.remove).toHaveBeenCalledWith('k');
    expect(removed.reply).toMatchObject({ type: 'reply', id: 4, result: null });
  });

  it('replies to confirm with whether the shell dialog was accepted, and only for a true answer', async () => {
    const accepted = await ask({ type: 'confirm', id: 5, text: 'Delete?' });
    expect(accepted.options.confirm).toHaveBeenCalledWith(`${SHELL_LINE}\n\nDelete?`);
    expect(accepted.reply).toMatchObject({ id: 5, result: true });
    const loose = await ask({ type: 'confirm', id: 6, text: 'Delete?' }, { confirm: vi.fn(async () => 'yes') });
    expect(loose.reply).toMatchObject({ id: 6, result: false });
  });

  it('caps the dashboard text of a confirm below the shell line', async () => {
    const long = 'x'.repeat(B.MAX_CONFIRM_TEXT_LENGTH + 50);
    const { options } = await ask({ type: 'confirm', id: 9, text: long });
    expect(B.MAX_CONFIRM_TEXT_LENGTH).toBe(300);
    expect(options.confirm).toHaveBeenCalledWith(`${SHELL_LINE}\n\n${'x'.repeat(300)}`);
  });

  it.each([
    [300, 300],
    [301, 300],
    [0, 0],
  ])('cuts a confirm text of %i characters to %i', async (length, kept) => {
    const { options } = await ask({ type: 'confirm', id: 9, text: 'y'.repeat(length) });
    expect(options.confirm).toHaveBeenCalledWith(`${SHELL_LINE}\n\n${'y'.repeat(kept)}`);
  });

  it('answers false to a confirm that arrives while one is open, and asks again after it closes', async () => {
    let accept: (value: boolean) => void = () => {};
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => (accept = resolve)));
    const ctx = setup({ confirm });
    ctx.ready();
    ctx.frame.fire('load');
    const port = ctx.takenFramePorts()[0] as MessagePort;
    const received: Record<string, unknown>[] = [];
    port.onmessage = (event) => received.push(event.data as Record<string, unknown>);
    const ask = (id: number) => port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'confirm', id, text: 'Sure?' });
    ask(1);
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    ask(2);
    await vi.waitFor(() => expect(received).toMatchObject([{ id: 2, result: false }]));
    expect(confirm).toHaveBeenCalledTimes(1);
    accept(true);
    await vi.waitFor(() =>
      expect(received).toMatchObject([
        { id: 2, result: false },
        { id: 1, result: true },
      ]),
    );
    ask(3);
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    accept(false);
    await settle();
    port.close();
  });

  it('frees the confirm slot when the dialog throws', async () => {
    const confirm = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(true);
    const first = await ask({ type: 'confirm', id: 1, text: 'a' }, { confirm });
    expect(first.reply).toMatchObject({ id: 1, error: 'boom' });
    const second = await ask({ type: 'confirm', id: 2, text: 'b' }, { confirm });
    expect(second.reply).toMatchObject({ id: 2, result: true });
  });

  describe('before the first load', () => {
    const early = () => {
      const ctx = setup();
      ctx.ready();
      const port = ctx.takenFramePorts()[0] as MessagePort;
      const received: Record<string, unknown>[] = [];
      port.onmessage = (event) => received.push(event.data as Record<string, unknown>);
      return { ...ctx, port, received };
    };

    it('holds a get and a storage request, then answers them after the first load', async () => {
      const { port, frame, options, received } = early();
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'get', id: 1, path: '/api/accounts' });
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'storage.get', id: 2, key: 'k' });
      await settle();
      expect(options.read).not.toHaveBeenCalled();
      expect(options.storage.get).not.toHaveBeenCalled();
      expect(received).toEqual([]);
      frame.fire('load');
      await vi.waitFor(() => expect(received).toMatchObject([{ id: 1, result: { ok: true } }, { id: 2 }]));
      expect(options.read).toHaveBeenCalledTimes(1);
      port.close();
    });

    it('answers nothing held when the frame loads a second time', async () => {
      const { port, frame, options, received } = early();
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'get', id: 1, path: '/api/accounts' });
      await settle();
      frame.fire('load');
      frame.fire('load');
      await settle();
      expect(received).toEqual([]);
      expect(options.onLeft).toHaveBeenCalledTimes(1);
      port.close();
    });

    it('never runs a held request once the host is closed', async () => {
      const { port, frame, host, options } = early();
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'storage.set', id: 1, key: 'k', value: 'v' });
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'get', id: 2, path: '/api/accounts' });
      await settle();
      host.close();
      frame.fire('load');
      await settle();
      expect(options.storage.set).not.toHaveBeenCalled();
      expect(options.read).not.toHaveBeenCalled();
    });

    it('ignores a message already queued behind the one that closed the host', async () => {
      const { port, frame, host, options } = early();
      frame.fire('load');
      options.navigate.mockImplementation(() => host.close());
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'navigate', dashboard: 'overview' });
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'storage.set', id: 1, key: 'k', value: 'v' });
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'navigate', dashboard: 'accounts' });
      await vi.waitFor(() => expect(options.navigate).toHaveBeenCalled());
      await settle();
      expect(options.navigate).toHaveBeenCalledTimes(1);
      expect(options.storage.set).not.toHaveBeenCalled();
    });

    it('drops the reply of a read still in flight when the frame loads a second time', async () => {
      let answer: (value: unknown) => void = () => {};
      const read = vi.fn(() => new Promise((resolve) => (answer = resolve)));
      const ctx = setup({ read });
      ctx.ready();
      ctx.frame.fire('load');
      const port = ctx.takenFramePorts()[0] as MessagePort;
      const received: Record<string, unknown>[] = [];
      port.onmessage = (event) => received.push(event.data as Record<string, unknown>);
      port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'get', id: 1, path: '/api/accounts' });
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      ctx.frame.fire('load');
      answer({ ok: true, status: 200, body: [] });
      await settle();
      expect(received).toEqual([]);
      port.close();
    });
  });

  const sendAndAwaitShell = async (
    message: Record<string, unknown>,
    assertShell: (options: ReturnType<typeof setup>['options']) => void,
  ) => {
    const { port, send, options } = open();
    send(message);
    await vi.waitFor(() => assertShell(options));
    port.close();
  };

  it('hands a toast, a navigation and a query change to the shell', async () => {
    await sendAndAwaitShell({ type: 'toast', message: 'Saved', kind: 'success' }, ({ toast }) =>
      expect(toast).toHaveBeenCalledWith('Saved', 'success'),
    );
    await sendAndAwaitShell({ type: 'navigate', dashboard: 'budget', query: { month: '3' } }, ({ navigate }) =>
      expect(navigate).toHaveBeenCalledWith('budget', { month: '3' }),
    );
    await sendAndAwaitShell({ type: 'navigate', dashboard: 'budget' }, ({ navigate }) =>
      expect(navigate).toHaveBeenCalledWith('budget', {}),
    );
    await sendAndAwaitShell({ type: 'setQuery', query: { month: '4' } }, ({ setQuery }) =>
      expect(setQuery).toHaveBeenCalledWith({ month: '4' }),
    );
  });

  const listenAfterReady = () => {
    const ctx = setup();
    ctx.ready();
    const port = ctx.takenFramePorts()[0] as MessagePort;
    const received: Record<string, unknown>[] = [];
    port.onmessage = (event) => received.push(event.data as Record<string, unknown>);
    return { ...ctx, port, received };
  };

  it('pushes changed entities and a base currency change down to the frame', async () => {
    const { host, port, received } = listenAfterReady();
    host.changed(['account', 'bill']);
    host.settings('EUR');
    await vi.waitFor(() => expect(received.length).toBeGreaterThanOrEqual(2));
    await settle();
    port.close();
    expect(received).toEqual([
      { patty: core.PROTOCOL_VERSION, type: 'changed', entities: ['account', 'bill'] },
      { patty: core.PROTOCOL_VERSION, type: 'settings', baseCurrency: 'EUR' },
    ]);
  });

  it('posts nothing for a read that is answered after the host was closed', async () => {
    let answer: (value: unknown) => void = () => {};
    const read = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    const { host, port, received } = (() => {
      const ctx = setup({ read });
      ctx.ready();
      ctx.frame.fire('load');
      const frameSide = ctx.takenFramePorts()[0] as MessagePort;
      const seen: Record<string, unknown>[] = [];
      frameSide.onmessage = (event) => seen.push(event.data as Record<string, unknown>);
      return { ...ctx, port: frameSide, received: seen };
    })();
    port.postMessage({ patty: core.PROTOCOL_VERSION, type: 'get', id: 1, path: '/api/accounts' });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    host.close();
    answer({ ok: true, status: 200, body: [] });
    await new Promise((resolve) => setTimeout(resolve, 30));
    port.close();
    expect(received).toEqual([]);
  });

  it('forwards an error report to the shell', async () => {
    await sendAndAwaitShell({ type: 'error', kind: 'csp', message: 'blocked' }, ({ onError }) =>
      expect(onError).toHaveBeenCalledWith('csp', 'blocked'),
    );
  });
});

describe('mountFrame', () => {
  type Element = {
    tag: string;
    attributes: Record<string, string>;
    children: Element[];
    classes: string[];
    hidden: boolean;
    textContent: string;
    className: string;
    removed: boolean;
    contentWindow?: { postMessage: ReturnType<typeof vi.fn> };
    listeners: Record<string, Listener[]>;
    fire: (type: string) => void;
    [key: string]: unknown;
  };
  const makeElement = (tag: string): Element => {
    const events = target();
    const element: Element = {
      tag,
      attributes: {},
      children: [],
      classes: [],
      hidden: false,
      textContent: '',
      className: '',
      removed: false,
      listeners: events.listeners,
      fire: events.fire,
      addEventListener: events.addEventListener,
      removeEventListener: events.removeEventListener,
      setAttribute: (key: string, value: string) => void (element.attributes[key] = value),
      appendChild: (child: Element) => {
        child.srcSetBeforeAttach = 'src' in child.attributes;
        element.children.push(child);
      },
      remove: () => void (element.removed = true),
      classList: { add: (name: string) => void element.classes.push(name) },
    };
    if (tag === 'iframe') element.contentWindow = { postMessage: vi.fn() };
    return element;
  };

  const english = B.FRAME_TEXT['en'] as Record<string, string>;
  const text = {
    t: (key: string) => english[key] as string,
    fill: (key: string, values: Record<string, string>) =>
      Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), english[key] as string),
  };

  const mount = (dashboard: { name: string; html: string }, search = '', words = text) => {
    const listen = target();
    const container = makeElement('div');
    const services = { read: vi.fn(), confirm: vi.fn(), toast: vi.fn(), navigate: vi.fn(), setQuery: vi.fn() };
    const host = B.mountFrame({
      document: { createElement: makeElement },
      listen,
      container,
      dashboard,
      search,
      config: bridgeConfig(),
      text: words,
      sessionStorage: memoryStorage(),
      storagePrefix: 'patty.',
      encoder: new TextEncoder(),
      services,
    });
    const [banner, frame] = container.children as [Element, Element];
    // The stub does not clear a node's children when its text is set, so the banner's last list is the drawn one.
    const notes = () =>
      ([...banner.children].reverse().find((child) => child.tag === 'ul')?.children ?? []).map(
        (item) => item.textContent,
      );
    return { listen, container, host, banner, frame, notes, services };
  };

  const reportFromFrame = async (
    ctx: ReturnType<typeof mount>,
    message: Record<string, unknown>,
    assertShell: () => void,
  ) => {
    const channel = new MessageChannel();
    ctx.listen.fire('message', {
      source: ctx.frame.contentWindow,
      origin: 'null',
      data: { patty: core.PROTOCOL_VERSION, type: 'ready' },
      ports: [channel.port2],
    });
    const port = channel.port1;
    port.postMessage({ patty: core.PROTOCOL_VERSION, ...message });
    await vi.waitFor(assertShell);
    port.close();
  };

  it('creates the iframe with exactly the sandbox the model names and no more', () => {
    const { frame } = mount({ name: 'budget', html: '<p>x</p>' });
    expect(frame.tag).toBe('iframe');
    expect(frame.attributes['sandbox']).toBe('allow-scripts');
    expect(frame.attributes['sandbox']).toBe(FRAME_SANDBOX_TOKENS);
    expect(frame.attributes['referrerpolicy']).toBe('no-referrer');
  });

  it('points the frame at its page by encoded name and passes the shell query on', () => {
    expect(mount({ name: 'my dash/é', html: '' }, '?month=3&tag=a').frame.attributes['src']).toBe(
      '/ui/frame/my%20dash%2F%C3%A9?month=3&tag=a',
    );
    expect(mount({ name: 'budget', html: '' }).frame.attributes['src']).toBe('/ui/frame/budget');
  });

  it.each(['en', 'pt', 'es'])(
    'opens a confirm with the shell line in the language of the shell (%s)',
    async (language) => {
      const words = B.FRAME_TEXT[language] as Record<string, string>;
      const translated = { ...text, t: (key: string) => words[key] as string };
      const ctx = mount({ name: 'budget', html: '' }, '', translated);
      ctx.frame.fire('load');
      await reportFromFrame(ctx, { type: 'confirm', id: 1, text: 'Sure?' }, () =>
        expect(ctx.services.confirm).toHaveBeenCalledWith(`${words['confirm_prefix']}\n\nSure?`),
      );
    },
  );

  it.each(['pt', 'es'])('words the note in the language of the shell (%s)', async (language) => {
    const words = B.FRAME_TEXT[language] as Record<string, string>;
    const translated = {
      t: (key: string) => words[key] as string,
      fill: (key: string, values: Record<string, string>) =>
        Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), words[key] as string),
    };
    const ctx = mount({ name: 'old', html: '<script>fetch("/api/a")</script>' }, '', translated);
    expect(ctx.notes()).toEqual([
      translated.fill('frame_uses_api', { api: 'fetch', replacement: 'PATTY.get(path, query)' }),
    ]);
    expect(ctx.notes()[0]).not.toBe(
      text.fill('frame_uses_api', { api: 'fetch', replacement: 'PATTY.get(path, query)' }),
    );
  });

  it('sets the frame source before it is attached, so no blank load is counted', () => {
    const { container, frame } = mount({ name: 'budget', html: '' });
    expect(container.children[1]).toBe(frame);
    expect(frame.attributes['src']).toBe('/ui/frame/budget');
    expect(frame.srcSetBeforeAttach).toBe(true);
  });

  it('puts the hidden banner before the frame in a container marked as hosting one', () => {
    const { container, banner, frame } = mount({ name: 'budget', html: '<script>PATTY.get("/api/accounts")</script>' });
    expect(container.children).toEqual([banner, frame]);
    expect(container.classes).toContain('hosts-frame');
    expect(banner.hidden).toBe(true);
    expect(banner.attributes['role']).toBe('alert');
  });

  it('shows one note per unsupported api, however often and wherever a script uses it', () => {
    const html =
      '<script>fetch("/api/a"); fetch("/api/b")</script><script>fetch("/api/c"); new XMLHttpRequest()</script>';
    const { banner, notes } = mount({ name: 'old', html });
    expect(banner.hidden).toBe(false);
    expect(notes()).toHaveLength(2);
    expect(notes()[0]).toContain('fetch');
    expect(notes()[0]).toContain('PATTY.get(path, query)');
    expect(notes()[1]).toContain('XMLHttpRequest');
  });

  it('adds the CSP note once, however many times the frame reports a block', async () => {
    const ctx = mount({ name: 'budget', html: '' });
    await reportFromFrame(ctx, { type: 'error', kind: 'csp', message: 'blocked connect-src' }, () => {
      expect(ctx.banner.hidden).toBe(false);
      expect(ctx.notes()).toEqual([text.fill('frame_blocked', { message: 'blocked connect-src' })]);
    });
  });

  it('removes the frame and says so when it leaves its page', () => {
    const { frame, banner, notes } = mount({ name: 'budget', html: '' });
    frame.fire('load');
    expect(frame.removed).toBe(false);
    frame.fire('load');
    expect(frame.removed).toBe(true);
    expect(banner.hidden).toBe(false);
    expect(notes()).toEqual([english['frame_left']]);
  });
});

describe('the banner words (FRAME_TEXT)', () => {
  const placeholdersOf = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  const en = B.FRAME_TEXT['en'] as Record<string, string>;
  const others = ['pt', 'es'] as const;

  it('has the same keys in en, pt and es', () => {
    others.forEach((language) =>
      expect(Object.keys(B.FRAME_TEXT[language] as object).sort()).toEqual(Object.keys(en).sort()),
    );
  });

  it('keeps the placeholders of every message in every language', () => {
    expect(placeholdersOf(en['frame_uses_api'] as string)).toEqual(['api', 'replacement']);
    expect(placeholdersOf(en['frame_blocked'] as string)).toEqual(['message']);
    Object.keys(en).forEach((key) =>
      others.forEach((language) =>
        expect(
          placeholdersOf((B.FRAME_TEXT[language] as Record<string, string>)[key] as string),
          `${language}.${key}`,
        ).toEqual(placeholdersOf(en[key] as string)),
      ),
    );
  });

  it('translates every message: pt and es differ from en', () => {
    Object.keys(en).forEach((key) =>
      others.forEach((language) =>
        expect((B.FRAME_TEXT[language] as Record<string, string>)[key], `${language}.${key}`).not.toBe(en[key]),
      ),
    );
  });
});

describe('the protocol of a frame', () => {
  const messageTypes = core as unknown as {
    MESSAGE_TYPE: Record<string, string>;
    ERROR_KIND: Record<string, string>;
    FRAME_TO_SHELL: Record<string, unknown>;
    SHELL_TO_FRAME: Record<string, unknown>;
  };

  it('names every message type of both tables once, in frozen constants', () => {
    const named = Object.values(messageTypes.MESSAGE_TYPE).sort();
    expect(named).toEqual(
      [...Object.keys(messageTypes.FRAME_TO_SHELL), ...Object.keys(messageTypes.SHELL_TO_FRAME)].sort(),
    );
    expect(Object.isFrozen(messageTypes.MESSAGE_TYPE)).toBe(true);
    expect(Object.isFrozen(messageTypes.ERROR_KIND)).toBe(true);
  });

  it('speaks the protocol version the model names', async () => {
    const { BRIDGE_PROTOCOL_VERSION } = await import('../../../src/models/dashboard-bridge.js');
    expect(core.PROTOCOL_VERSION).toBe(BRIDGE_PROTOCOL_VERSION);
  });
});
