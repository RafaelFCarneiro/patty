import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { DASHBOARDS, markupOf, scriptFileOf } from './dashboard-sources.js';
import { later, makeStubElement } from './fragment-sandbox.js';

// How ui/app.js loads a bundled dashboard's script file: the shell runs in node:vm, and the test plays the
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

type StubAppended = { children: { textContent: string }[] };

const boot = async ({ dashboards = {}, locale }: { dashboards?: Record<string, string>; locale?: string } = {}) => {
  let onReady: (() => void) | undefined;
  const windowHandlers: Record<string, Listener> = {};
  const scripts: ScriptElement[] = [];
  const documentListeners: { type: string; listener: Listener }[] = [];
  const content = contentStub();
  const appended: StubAppended[] = [];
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
      appendChild: (el: StubAppended) => void appended.push(el),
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
    const html = name ? (dashboards[name] ?? `<p>${name} markup</p>`) : '';
    const body = url.startsWith('/api/status') ? { locale } : name ? { name, source: 'file', html } : [];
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

  it('loads the script its markup names, for a bundled page renamed since', async () => {
    const shell = await boot({ dashboards: { orcamento: markupOf('budget') } });
    await shell.visit('orcamento');
    expect(shell.scriptsFor('orcamento')).toHaveLength(0);
    expect(shell.scriptsFor('budget')).toHaveLength(1);

    await shell.arrive('budget');

    expect(shell.started).toEqual(['budget']);
    expect(shell.content.text()).toContain('budget-categories');
  });

  it('starts a page over its markup, and keeps the live-update hook it sets', async () => {
    const shell = await boot();
    const hook = () => {};
    let markupAtStart = '';
    await shell.visit('tags');
    await shell.arrive('tags', () => {
      markupAtStart = shell.content.text();
      shell.sandbox.onAppDataChanged = hook;
    });

    expect(markupAtStart).toContain('tags markup');
    expect(shell.sandbox.onAppDataChanged).toBe(hook);
  });

  it('shows nothing on the new page for a download that fails after the person left', async () => {
    const shell = await boot();
    await shell.visit('tags');
    await shell.visit('budget');
    shell.scriptsFor('tags')[0]?.onerror?.();
    await later(5);

    expect(shell.content.text()).not.toContain('Could not load');
  });

  it('adds one script and starts once when the person comes back before it arrives', async () => {
    const shell = await boot();
    await shell.visit('tags');
    await shell.visit('budget');
    await shell.visit('tags');
    expect(shell.scriptsFor('tags')).toHaveLength(1);

    await shell.arrive('tags');

    expect(shell.started).toEqual(['tags']);
  });

  it.each([
    ['pt', 'o script da página não carregou'],
    ['es', 'el script de la página no se cargó'],
  ])('words a failed script in %s', async (locale, words) => {
    const shell = await boot({ locale });
    await shell.visit('tags');
    shell.scriptsFor('tags')[0]?.onerror?.();
    await later(5);

    expect(shell.content.text()).toContain(words);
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
    expect(shell.appended[0]?.children.map((child) => child.textContent).join('')).toContain('boom at start');
  });

  it.each(DASHBOARDS)('%s names its own script file, which registers the same page', (name) => {
    expect(/^<[a-z]+ data-patty-page="([\w-]+)"/.exec(markupOf(name))?.[1]).toBe(name);
    expect(/window\.PATTY\.definePage\('([\w-]+)'/.exec(scriptFileOf(name) ?? '')?.[1]).toBe(name);
  });
});

describe('PATTY.delegate and PATTY.listenWhileOnScreen (ui/app.js)', () => {
  type Shared = {
    delegate(root: unknown, actions: Record<string, Record<string, (...args: unknown[]) => void>>): void;
    listenWhileOnScreen(type: string, handler: Listener): void;
  };

  it('listens once per event type and runs the action of the nearest control inside its root', async () => {
    const shell = await boot();
    const listeners: Record<string, Listener[]> = {};
    const control = { dataset: { action: 'go' } };
    const root = {
      addEventListener: (type: string, each: Listener) => void (listeners[type] ??= []).push(each),
      contains: (node: unknown) => node === control,
    };
    const calls: unknown[][] = [];
    const record = (...args: unknown[]) => void calls.push(args);
    (shell.sandbox.PATTY as Shared).delegate(root, { click: { go: record, stop: record }, keydown: { go: record } });

    const event = { target: { closest: (selector: string) => (selector === '[data-action]' ? control : null) } };
    listeners.click?.forEach((listener) => listener(event));
    listeners.click?.forEach((listener) => listener({ target: { closest: () => null } }));
    listeners.click?.forEach((listener) => listener({ target: { closest: () => ({ dataset: { action: 'gone' } }) } }));
    listeners.click?.forEach((listener) => listener({ target: { closest: () => ({ dataset: { action: 'go' } }) } }));

    expect(Object.fromEntries(Object.entries(listeners).map(([type, each]) => [type, each.length]))).toEqual({
      click: 1,
      keydown: 1,
    });
    expect(calls).toEqual([[control, event]]);
  });

  it('leaves a disabled control alone, even when the event comes from inside it', async () => {
    const shell = await boot();
    let listener: Listener | undefined;
    const control = { dataset: { action: 'go' }, disabled: true };
    const root = { addEventListener: (_type: string, each: Listener) => void (listener = each), contains: () => true };
    const calls: unknown[] = [];
    (shell.sandbox.PATTY as Shared).delegate(root, { click: { go: () => void calls.push('ran') } });

    listener?.({ target: { closest: () => control } });
    control.disabled = false;
    listener?.({ target: { closest: () => control } });

    expect(calls).toEqual(['ran']);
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
