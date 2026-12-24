import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { later, makeStubElement } from './fragment-sandbox.js';

// How ui/app.js loads a bundled dashboard whose script is a file: the shell runs in node:vm, and the test plays the
// browser's part of each <script> it adds (load, then register; or fail).
const read = (file: string) => readFileSync(fileURLToPath(new URL(`../../../ui/${file}`, import.meta.url)), 'utf-8');

type ScriptElement = { src: string; onload?: () => void; onerror?: () => void; removed: boolean };
type Patty = {
  definePage(name: string, start: () => void): void;
};
type Listener = (event: unknown) => void;

const contentStub = () => {
  const children: { text: string }[] = [];
  return {
    ...makeStubElement(),
    get firstChild() {
      return children[0] ?? null;
    },
    removeChild: () => void children.shift(),
    appendChild: (child: { textContent?: string; text?: string; detach?: () => void }) => {
      children.push({ text: child.text ?? child.textContent ?? '' });
      child.detach?.();
    },
    text: () => children.map((child) => child.text).join(''),
  };
};

// The <div> the shell parses a fragment in: its markup is one child, which leaves it when appended elsewhere.
const parserStub = () => {
  const children: { text: string; detach(): void }[] = [];
  const element = {
    ...makeStubElement(),
    get firstChild() {
      return children[0] ?? null;
    },
  };
  Object.defineProperty(element, 'innerHTML', {
    set: (text: string) => void children.push({ text, detach: () => void children.shift() }),
  });
  return element;
};

const boot = async () => {
  let onReady: (() => void) | undefined;
  const windowHandlers: Record<string, Listener> = {};
  const scripts: ScriptElement[] = [];
  const documentListeners: { type: string; listener: Listener }[] = [];
  const content = contentStub();
  const appended: string[] = [];
  const location = { pathname: '/ui/nothing', search: '' };
  const document = {
    title: '',
    getElementById: (id: string) =>
      id === 'content' ? content : id === 'shell-diagnostic-error' ? null : makeStubElement(),
    querySelector: () => makeStubElement(),
    querySelectorAll: () => [],
    createElement: (tag: string) => {
      if (tag === 'div') return parserStub();
      if (tag !== 'script') return makeStubElement();
      const script: ScriptElement & { remove(): void } = {
        src: '',
        removed: false,
        remove: () => void (script.removed = true),
      };
      return script;
    },
    documentElement: { lang: 'en' },
    head: { appendChild: (script: ScriptElement) => void scripts.push(script) },
    body: {
      ...makeStubElement(),
      getAttribute: () => null,
      appendChild: (el: { textContent: string }) => void appended.push(el.textContent),
    },
    addEventListener: (type: string, listener: Listener) => {
      if (type === 'DOMContentLoaded') onReady = listener as () => void;
      else documentListeners.push({ type, listener });
    },
    removeEventListener: (type: string, listener: Listener) => {
      const at = documentListeners.findIndex((entry) => entry.type === type && entry.listener === listener);
      if (at !== -1) documentListeners.splice(at, 1);
    },
  };
  const respond = (url: string) => {
    const name = /^\/api\/dashboards\/([\w-]+)/.exec(url)?.[1];
    const body = name ? { name, source: 'file', html: `<p>${name} markup</p>` } : [];
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  };
  const sandbox: Record<string, unknown> = {
    document,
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
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    location,
    history: { pushState() {} },
    addEventListener: (type: string, listener: Listener) => void (windowHandlers[type] = listener),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  ['money.js', 'patty-core.js', 'bridge.js', 'app.js'].forEach((file) => vm.runInContext(read(file), sandbox));
  onReady?.();
  await later(10);
  const started: string[] = [];
  const patty = sandbox.PATTY as Patty;
  const visit = async (name: string) => {
    location.pathname = `/ui/${name}`;
    windowHandlers.popstate?.({});
    await later(5);
  };
  // What the browser does when a script arrives: it runs (registering its page), then `load` fires.
  const arrive = async (name: string, start: () => void = () => void started.push(name)) => {
    const script = scripts.filter((each) => each.src.endsWith(`/${name}.js`)).at(-1);
    patty.definePage(name, start);
    script?.onload?.();
    await later(5);
  };
  const scriptsFor = (name: string) => scripts.filter((each) => each.src === `/ui/assets/dashboards/${name}.js`);
  // The first load of the shell is the default dashboard.
  await visit('nothing');
  return { sandbox, content, started, visit, arrive, scriptsFor, appended, documentListeners };
};

describe('shell page scripts (ui/app.js)', () => {
  it('puts the markup in place and starts the page only once its script has arrived', async () => {
    const shell = await boot();
    await shell.visit('tags');
    expect(shell.content.text()).not.toContain('tags markup');

    await shell.arrive('tags');

    expect(shell.content.text()).toContain('tags markup');
    expect(shell.started).toEqual(['tags']);
  });

  it('never starts the page the person left before its script arrived', async () => {
    const shell = await boot();
    await shell.visit('tags');
    await shell.visit('budget');

    await shell.arrive('tags');
    expect(shell.started).toEqual([]);
    expect(shell.content.text()).not.toContain('tags markup');

    await shell.arrive('budget');
    expect(shell.started).toEqual(['budget']);
    expect(shell.content.text()).toContain('budget markup');
  });

  it('starts a page again on every visit, asking for its script once', async () => {
    const shell = await boot();
    await shell.visit('tags');
    await shell.arrive('tags');
    await shell.visit('budget');
    await shell.visit('tags');

    expect(shell.started).toEqual(['tags', 'tags']);
    expect(shell.scriptsFor('tags')).toHaveLength(1);
  });

  it.each([
    ['fails to download', (script: ScriptElement) => script.onerror?.()],
    ['registers nothing', (script: ScriptElement) => script.onload?.()],
  ])('shows the dashboard error for a script that %s, and asks again on the next visit', async (_case, fail) => {
    const shell = await boot();
    await shell.visit('tags');
    const [first] = shell.scriptsFor('tags');
    fail(first as ScriptElement);
    await later(5);

    expect(shell.content.text()).toBe('Could not load: the page script did not load');
    expect(first?.removed).toBe(true);

    await shell.visit('tags');
    expect(shell.scriptsFor('tags')).toHaveLength(2);
    await shell.arrive('tags');
    expect(shell.started).toEqual(['tags']);
    expect(shell.content.text()).toContain('tags markup');
  });

  it('reports a page that throws while starting in the diagnostic box, leaving the page as it is', async () => {
    const shell = await boot();
    await shell.visit('tags');
    await shell.arrive('tags', () => {
      throw new Error('boom at start');
    });

    expect(shell.content.text()).toContain('tags markup');
    expect(shell.content.text()).not.toContain('Could not load');
    expect(shell.appended).toHaveLength(1);
  });
});

describe('PATTY.delegate and PATTY.listenWhileOnScreen (ui/app.js)', () => {
  type Shared = {
    delegate(root: unknown, actions: Record<string, Record<string, (...args: unknown[]) => void>>): void;
    listenWhileOnScreen(type: string, handler: Listener): void;
  };

  it('listens once per event type and hands the nearest control and the event to its action', async () => {
    const shell = await boot();
    const listeners: Record<string, Listener[]> = {};
    const root = { addEventListener: (type: string, each: Listener) => void (listeners[type] ??= []).push(each) };
    const calls: unknown[][] = [];
    const record = (...args: unknown[]) => void calls.push(args);
    (shell.sandbox.PATTY as Shared).delegate(root, { click: { go: record, stop: record }, keydown: { go: record } });

    const control = { dataset: { action: 'go' } };
    const event = { target: { closest: (selector: string) => (selector === '[data-action]' ? control : null) } };
    listeners.click?.forEach((listener) => listener(event));
    listeners.click?.forEach((listener) => listener({ target: { closest: () => null } }));
    listeners.click?.forEach((listener) => listener({ target: { closest: () => ({ dataset: { action: 'gone' } }) } }));

    expect(Object.fromEntries(Object.entries(listeners).map(([type, each]) => [type, each.length]))).toEqual({
      click: 1,
      keydown: 1,
    });
    expect(calls).toEqual([[control, event]]);
  });

  it('keeps one document listener however often a page is visited', async () => {
    const shell = await boot();
    const heard: number[] = [];
    let visits = 0;
    const start = () => {
      const visit = (visits += 1);
      (shell.sandbox.PATTY as Shared).listenWhileOnScreen('keydown', () => void heard.push(visit));
    };
    const before = shell.documentListeners.length;
    await shell.visit('tags');
    await shell.arrive('tags', start);
    for (const name of ['budget', 'tags', 'budget', 'tags', 'budget', 'tags', 'budget', 'tags']) {
      await shell.visit(name);
    }
    const fire = () => shell.documentListeners.slice(before).forEach(({ listener }) => listener({}));
    fire();
    heard.length = 0;
    fire();

    expect(visits).toBe(5);
    expect(shell.documentListeners.slice(before)).toHaveLength(1);
    expect(heard).toEqual([5]);
  });
});
