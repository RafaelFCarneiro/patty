import { describe, expect, it } from 'vitest';
import { later, makeStubElement } from './fragment-sandbox.js';
import { bootShell, type ShellListener } from './shell-sandbox.js';

// A tab left open while PATTY was updated holds the old shell and page scripts: once the reconnected stream's status
// call shows another version, the next change of page is a page load (ui/app.js).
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
  let source: FakeSource | undefined;
  const elementHandlers: Record<string, Record<string, ShellListener>> = {};
  const elements = new Map<string, ReturnType<typeof makeStubElement>>();
  const element = (id: string) => {
    const stub = elements.get(id) ?? makeStubElement();
    stub.addEventListener = (type: string, listener: unknown) =>
      void ((elementHandlers[id] ??= {})[type] = listener as ShellListener);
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
  const shell = await bootShell({
    version: OLD,
    respond,
    location,
    getElementById: element,
    history: { pushState: (_state: unknown, _title: string, address: string) => void pushed.push(address) },
    eventSource: class extends FakeSource {
      constructor() {
        super();
        source = this;
      }
    },
  });

  const reconnect = async (answer: Status) => {
    status = answer;
    source?.onerror?.();
    source?.onopen?.();
    await later(10);
  };
  const openStream = async (answer: Status) => {
    status = answer;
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
    shell.windowHandlers.popstate?.({});
    await later(5);
  };
  const navigateFromFrame = async (name: string, query: Record<string, string>) => {
    shell.frame.services?.navigate(name, query);
    await later(5);
  };
  const signOut = () => {
    const event = { target: { classList: { contains: (name: string) => name === 'sidebar-logout' } } };
    shell.documentListeners.filter(({ type }) => type === 'submit').forEach(({ listener }) => listener(event));
  };
  const loaded = (name: string) => fetched.some((url) => url.startsWith(`/api/dashboards/${name}?`));
  return { ...shell, reconnect, openStream, click, back, navigateFromFrame, signOut, loaded, loads, pushed, fetched };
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

  const readsOfTheOpenPage = (fetched: string[]) =>
    fetched.filter((url) => url.startsWith('/api/dashboards/first?')).length;

  it.each([
    ['outdated', NEW, 1],
    ['up to date', OLD, 2],
  ])('after a language change, a tab that is %s asks for its page %i time(s)', async (_case, version, reads) => {
    const shell = await boot();
    const heard: string[][] = [];
    shell.sandbox.onAppDataChanged = (entities: string[]) => void heard.push(entities);
    await shell.reconnect({ version, locale: 'pt' });

    expect(readsOfTheOpenPage(shell.fetched)).toBe(reads);
    expect(shell.loads).toEqual({ assigned: [], reloads: 0 });
    // A reloaded page starts over, so only the one left in place hears the event.
    expect(heard.map((entities) => entities.includes('userSettings'))).toEqual(version === NEW ? [true] : []);
    expect(shell.frame.changed).toHaveLength(version === NEW ? 1 : 0);
  });

  it.each<[string, Status, Status?]>([
    ['the same version', { version: OLD }],
    ['a failed status call', 'failed'],
    ['a reply without a version', {}],
    ['a failed call at load, then the same version', { version: OLD }, 'failed'],
  ])('swaps the page as usual after %s', async (_case, answer, first) => {
    const shell = await boot(first);
    await shell.reconnect(answer);
    await shell.click('dashboard-menu', 'tags');

    expect(shell.loads).toEqual({ assigned: [], reloads: 0 });
    expect(shell.pushed).toEqual(['/ui/tags']);
    expect(shell.loaded('tags')).toBe(true);
  });

  it.each<[string, Status, Status?]>([
    ['landed while the page was loading', { version: NEW }],
    ['came after a failed status call at load', 'failed', { version: NEW }],
  ])('loads the page in full when the update %s', async (_case, first, answer) => {
    const shell = await boot(first);
    if (answer) await shell.reconnect(answer);
    await shell.click('dashboard-menu', 'tags');

    expect(shell.loads.assigned).toEqual(['/ui/tags']);
  });

  it('loads the page in full when the update landed before the event stream first opened', async () => {
    const shell = await boot();
    await shell.openStream({ version: NEW });
    await shell.click('dashboard-menu', 'tags');

    expect(shell.loads.assigned).toEqual(['/ui/tags']);
  });

  it('swaps the page as usual when the status call of the first stream open fails', async () => {
    const shell = await boot();
    await shell.openStream('failed');
    await shell.click('dashboard-menu', 'tags');

    expect(shell.loads).toEqual({ assigned: [], reloads: 0 });
    expect(shell.loaded('tags')).toBe(true);
  });

  it('keeps knowing it is outdated when an older status answer arrives late', async () => {
    const shell = await boot();
    await shell.reconnect({ version: NEW });
    await shell.openStream({ version: OLD });
    await shell.click('dashboard-menu', 'tags');

    expect(shell.loads.assigned).toEqual(['/ui/tags']);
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
