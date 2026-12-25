import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { later, makeStubElement } from './fragment-sandbox.js';

// A tab left open while PATTY was updated holds the old shell and page scripts: once the reconnected stream's status
// call shows another version, the next change of page is a page load (ui/app.js).
const read = (file: string) => readFileSync(fileURLToPath(new URL(`../../../ui/${file}`, import.meta.url)), 'utf-8');

type Listener = (event: unknown) => void;
type FrameServices = { navigate(name: string, query: Record<string, string>): void };
type Status = { version?: string; locale?: string } | 'failed';

const OLD = '1.0.0';
const NEW = '1.1.0';

class FakeSource {
  onopen?: () => void;
  onerror?: () => void;
  readyState = 0;
}

const boot = async (first: Status = { version: OLD, locale: 'en' }) => {
  let status = first;
  let onReady: (() => void) | undefined;
  let source: FakeSource | undefined;
  const windowHandlers: Record<string, Listener> = {};
  const documentHandlers: Record<string, Listener> = {};
  const elementHandlers: Record<string, Record<string, Listener>> = {};
  const elements = new Map<string, ReturnType<typeof makeStubElement>>();
  const element = (id: string) => {
    const stub = elements.get(id) ?? makeStubElement();
    stub.addEventListener = (type: string, listener: unknown) =>
      void ((elementHandlers[id] ??= {})[type] = listener as Listener);
    return elements.set(id, stub).get(id) as ReturnType<typeof makeStubElement>;
  };
  const loads = { assigned: [] as string[], reloads: 0 };
  const location = {
    pathname: '/ui/first',
    search: '',
    assign: (address: string) => void loads.assigned.push(address),
    reload: () => void (loads.reloads += 1),
  };
  const fetched: string[] = [];
  const pushed: string[] = [];
  const respond = (url: string) => {
    fetched.push(url);
    if (url === '/api/status' && status === 'failed') return Promise.reject(new Error('offline'));
    const name = /^\/api\/dashboards\/([\w-]+)/.exec(url)?.[1];
    const dashboard = name ? { name, source: 'inline', html: '' } : undefined;
    const body = url === '/api/status' ? status : url === '/api/dashboards' ? [] : (dashboard ?? {});
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  };
  const sandbox: Record<string, any> = {
    document: {
      title: '',
      getElementById: element,
      querySelector: () => makeStubElement(),
      querySelectorAll: () => [],
      createElement: () => makeStubElement(),
      addEventListener: (type: string, listener: Listener) => {
        if (type === 'DOMContentLoaded') onReady = listener as () => void;
        else documentHandlers[type] = listener;
      },
      body: { ...makeStubElement(), getAttribute: () => null },
      documentElement: { lang: 'en' },
    },
    console: { ...console, error() {} },
    fetch: respond,
    Intl,
    Number,
    Object,
    Math,
    Array,
    Promise,
    Date,
    String,
    JSON,
    TextEncoder,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    EventSource: class extends FakeSource {
      constructor() {
        super();
        source = this;
      }
    },
    location,
    history: { pushState: (_state: unknown, _title: string, address: string) => void pushed.push(address) },
    addEventListener: (type: string, listener: Listener) => void (windowHandlers[type] = listener),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  ['money.js', 'patty-core.js', 'bridge.js'].forEach((file) => vm.runInContext(read(file), sandbox));
  let frame: FrameServices | undefined;
  sandbox.PattyBridge.mountFrame = ({ services }: { services: FrameServices }) => {
    frame = services;
    return { close() {}, settings() {}, changed() {} };
  };
  vm.runInContext(read('app.js'), sandbox);
  onReady?.();
  await later(10);

  const reconnect = async (answer: Status) => {
    status = answer;
    source?.onerror?.();
    source?.onopen?.();
    await later(10);
  };
  const click = async (container: string, name: string) => {
    const link = { getAttribute: () => `/ui/${name}` };
    elementHandlers[container]?.click?.({ preventDefault() {}, target: { closest: () => link } });
    await later(5);
  };
  const back = async (name: string) => {
    location.pathname = `/ui/${name}`;
    windowHandlers.popstate?.({});
    await later(5);
  };
  const navigateFromFrame = async (name: string, query: Record<string, string>) => {
    frame?.navigate(name, query);
    await later(5);
  };
  const signOut = () =>
    documentHandlers.submit?.({ target: { classList: { contains: (name: string) => name === 'sidebar-logout' } } });
  const loaded = (name: string) => fetched.some((url) => url.startsWith(`/api/dashboards/${name}?`));
  return { reconnect, click, back, navigateFromFrame, signOut, loaded, loads, pushed, fetched };
};

describe('a tab left open during an update (ui/app.js)', () => {
  it.each(['dashboard-menu', 'more-dropdown'])('loads the page in full from the %s', async (container) => {
    const shell = await boot();
    await shell.reconnect({ version: NEW });
    await shell.click(container, 'tags');

    expect(shell.loads).toEqual({ assigned: ['/ui/tags'], reloads: 0 });
    expect(shell.pushed).toEqual([]);
    expect(shell.loaded('tags')).toBe(false);
  });

  it('reloads the address Back or Forward already moved to', async () => {
    const shell = await boot();
    await shell.reconnect({ version: NEW });
    await shell.back('tags');

    expect(shell.loads).toEqual({ assigned: [], reloads: 1 });
    expect(shell.loaded('tags')).toBe(false);
  });

  it("loads a frame's navigation in full, query included", async () => {
    const shell = await boot();
    await shell.reconnect({ version: NEW });
    await shell.navigateFromFrame('budget', { month: '3', year: '2026' });

    expect(shell.loads.assigned).toEqual(['/ui/budget?month=3&year=2026']);
  });

  it('never loads anything while the person stays, not even when the language changed with the version', async () => {
    const shell = await boot();
    const dashboardReads = () => shell.fetched.filter((url) => url.startsWith('/api/dashboards/first?')).length;
    await shell.reconnect({ version: NEW, locale: 'pt' });

    expect(dashboardReads()).toBe(2);
    expect(shell.loads).toEqual({ assigned: [], reloads: 0 });
  });

  it.each<[string, Status, Status?]>([
    ['the same version', { version: OLD }],
    ['a failed status call', 'failed'],
    ['a reply without a version', {}],
    ['a failed call at load, then any version', { version: NEW }, 'failed'],
  ])('swaps the page as usual after %s', async (_case, answer, first) => {
    const shell = await boot(first);
    await shell.reconnect(answer);
    await shell.click('dashboard-menu', 'tags');

    expect(shell.loads).toEqual({ assigned: [], reloads: 0 });
    expect(shell.pushed).toEqual(['/ui/tags']);
    expect(shell.loaded('tags')).toBe(true);
  });

  it('keeps knowing it is outdated when a later status call fails', async () => {
    const shell = await boot();
    await shell.reconnect({ version: NEW });
    await shell.reconnect('failed');
    await shell.click('dashboard-menu', 'tags');

    expect(shell.loads.assigned).toEqual(['/ui/tags']);
  });

  it('starts no page load while signing out, which would cancel the sign-out', async () => {
    const shell = await boot();
    await shell.reconnect({ version: NEW });
    shell.signOut();
    await shell.click('dashboard-menu', 'tags');
    await shell.back('budget');

    expect(shell.loads).toEqual({ assigned: [], reloads: 0 });
  });
});
