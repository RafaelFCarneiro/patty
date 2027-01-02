import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { CURRENCIES } from '../../../src/diplomat/db/seed/currencies.js';
import { markupOf, scriptFileOf, scriptPathOf } from './dashboard-sources.js';

// Loads a real dashboard fragment's script next to the real ui/money.js in a node:vm sandbox with
// a permissive DOM stub (every element answers every lookup), the way the other test/unit/ui suites
// do — the fragment is a browser-global script with no module system, so this is the only way to
// run the deployed code instead of a re-implementation.
const MONEY_JS_PATH = fileURLToPath(new URL('../../../ui/money.js', import.meta.url));
const CORE_JS_PATH = fileURLToPath(new URL('../../../ui/patty-core.js', import.meta.url));
const BRIDGE_JS_PATH = fileURLToPath(new URL('../../../ui/bridge.js', import.meta.url));
const APP_JS_PATH = fileURLToPath(new URL('../../../ui/app.js', import.meta.url));

type Listener = (event: { target: StubElement }) => void;

export type StubElement = {
  innerHTML: string;
  textContent: string;
  value: string;
  className: string;
  dataset: Record<string, string>;
  style: { display?: string; color?: string; setProperty: () => void };
  classList: {
    add: (name: string) => void;
    remove: (name: string) => void;
    toggle: (name: string, on?: boolean) => void;
    contains: (name: string) => boolean;
  };
  children: StubElement[];
  options: { value: string; textContent: string }[];
  appendChild: (child: StubElement) => void;
  remove: () => void;
  addEventListener: (type: string, handler: Listener) => void;
  fireEvent: (type: string, event?: object) => void;
  querySelector: () => StubElement;
  querySelectorAll: () => unknown[];
  closest: () => StubElement;
  contains: (node: unknown) => boolean;
  getContext: () => Record<string, unknown>;
  setAttribute: () => void;
  getAttribute: () => string | null;
  reset: () => void;
  focus: () => void;
  [key: string]: unknown;
};

export const makeStubElement = (): StubElement => {
  const listeners: Record<string, Listener[]> = {};
  const el: StubElement = {
    innerHTML: '',
    textContent: '',
    value: '',
    className: '',
    dataset: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    children: [],
    options: [],
    appendChild(child) {
      el.children.push(child);
      el.innerHTML += child.innerHTML;
    },
    remove() {},
    addEventListener(type, handler) {
      (listeners[type] ??= []).push(handler);
    },
    fireEvent(type, event = { target: el }) {
      (listeners[type] ?? []).forEach((handler) => handler(event as { target: StubElement }));
    },
    querySelector: () => makeStubElement(),
    querySelectorAll: () => [],
    closest: () => makeStubElement(),
    contains: () => true,
    getContext: () => ({ clearRect() {}, fillText() {} }),
    setAttribute() {},
    getAttribute: () => null,
    reset() {},
    focus() {},
  };
  return el;
};

// An element of the page's own markup, the way translatePage sees it: its attributes, and the text and
// attributes the page writes into it.
export type MarkupNode = {
  attributes: Record<string, string>;
  textContent: string;
  readonly placeholder: string;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  querySelector: () => null;
};

const markupNodesOf = (html: string): MarkupNode[] =>
  [...html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').matchAll(/<[a-zA-Z][\w-]*\s([^>]*)>/g)].map((tag) => {
    const attributes = Object.fromEntries(
      [...(tag[1] ?? '').matchAll(/([\w-]+)="([^"]*)"/g)].map((attribute) => [attribute[1], attribute[2]]),
    ) as Record<string, string>;
    return {
      attributes,
      textContent: '',
      get placeholder() {
        return attributes.placeholder ?? '';
      },
      getAttribute: (name) => attributes[name] ?? null,
      setAttribute(name, value) {
        attributes[name] = value;
      },
      querySelector: () => null,
    };
  });

const makeStubDocument = (nodes: MarkupNode[] = []) => {
  const elements = new Map<string, StubElement>();
  return {
    getElementById(id: string): StubElement {
      if (!elements.has(id)) elements.set(id, Object.assign(makeStubElement(), { id }));
      return elements.get(id) as StubElement;
    },
    createElement: () => makeStubElement(),
    addEventListener(..._listenerArguments: unknown[]) {},
    removeEventListener(..._listenerArguments: unknown[]) {},
    querySelector: () => makeStubElement(),
    querySelectorAll: (selector: string) =>
      nodes.filter((node) => `[${selector.slice(1, -1)}]` === selector && selector.slice(1, -1) in node.attributes),
    title: '',
  };
};

export type Toast = { message: string; kind: string };

export type Translator = {
  t(key: string): string;
  fill(key: string, values: Record<string, unknown>): string;
  translate(root?: unknown): void;
};
export type ShellHelpers = {
  delegate(root: unknown, actions: unknown): void;
  listenWhileOnScreen(type: string, handler: (event: unknown) => void): void;
  i18n(table: unknown): Translator;
  escapeHtml(text: unknown): string;
  errorCode: Record<string, string>;
  refusal(res: unknown, options: { words?: Record<string, (error: any) => string>; fallback: string }): Promise<string>;
  deleteAfterPreview(
    url: string,
    request: { method: string; body?: object },
    approve: (wouldDelete: any) => boolean | Promise<boolean>,
  ): Promise<unknown>;
  toast(message: string, kind?: string): void;
  formatNumber(value: unknown, opts?: Record<string, unknown>): string;
  formatDate(value: unknown, opts?: Record<string, unknown>): string;
  locale: string;
};

const LANGUAGE_BY_TAG: Record<string, string> = { 'pt-BR': 'pt', es: 'es', 'en-US': 'en' };
const TOAST_CONTAINER_ID = 'shell-toast-container';
const HTML_ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'" };

// The page that is toasting right now: the shell's one container hands each toast to the sandbox that called it.
let toastSink: Toast[] = [];
// The page whose delete the shell is sending right now: the shell's requests go out through that page's fetch.
let fetchSink: ((url: string, init?: unknown) => unknown) | null = null;

const toastOf = (element: StubElement): Toast => ({
  message: (/<span>([\s\S]*)<\/span>/.exec(element.innerHTML)?.[1] ?? '').replace(
    /&(?:amp|lt|gt|quot|#039);/g,
    (entity) => HTML_ENTITIES[entity] ?? entity,
  ),
  kind: element.className.replace('toast ', ''),
});

// A function of ui/app.js's own scope, as it is written there.
const shellFunctionSource = (name: string): string => {
  const source = new RegExp(`^  function ${name}\\([\\s\\S]*?^  \\}$`, 'm').exec(
    readFileSync(APP_JS_PATH, 'utf-8'),
  )?.[0];
  if (source === undefined) throw new Error(`ui/app.js defines no ${name}`);
  return source;
};

// The helpers the shell hands every dashboard (i18n, escapeHtml, toast) are the ones of the real ui/app.js, booted
// once per language against stubbed endpoints, so a page is tested against the shell it ships with.
export const bootShellHelpers = async (
  language: string,
  {
    container = { ...makeStubElement(), appendChild: (child: StubElement) => void toastSink.push(toastOf(child)) },
    timer = setTimeout,
    sessionStorage,
    documentListeners = {},
    fetch,
  }: {
    container?: StubElement | null;
    timer?: (callback: () => void, ms: number) => unknown;
    sessionStorage?: unknown;
    documentListeners?: Record<string, Array<(event: unknown) => void>>;
    fetch?: (url: string, init?: unknown) => unknown;
  } = {},
): Promise<ShellHelpers> => {
  let onReady: ((event: unknown) => void) | undefined;
  const elements = new Map<string, StubElement>();
  const document = {
    title: '',
    getElementById: (id: string) =>
      id === TOAST_CONTAINER_ID ? container : (elements.get(id) ?? elements.set(id, makeStubElement()).get(id)),
    querySelector: () => makeStubElement(),
    querySelectorAll: () => [],
    createElement: () => makeStubElement(),
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      if (type === 'DOMContentLoaded') onReady = handler;
      (documentListeners[type] ??= []).push(handler);
    },
    body: { ...makeStubElement(), getAttribute: () => null },
    documentElement: { lang: 'en' },
  };
  const bodies: Record<string, unknown> = { '/api/status': { locale: language }, '/api/currencies': [] };
  const sandbox: Record<string, unknown> = {
    document,
    console: { ...console, error() {} },
    fetch: (url: string, init?: unknown) =>
      (fetchSink ?? fetch)?.(url, init) ??
      Promise.resolve({ ok: true, json: () => Promise.resolve(bodies[url.split('?')[0] ?? ''] ?? []) }),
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
    setTimeout: timer,
    clearTimeout,
    location: { pathname: '/ui/overview', search: '' },
    history: { pushState() {} },
    addEventListener() {},
    sessionStorage,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(MONEY_JS_PATH, 'utf-8'), sandbox);
  vm.runInContext(readFileSync(CORE_JS_PATH, 'utf-8'), sandbox);
  vm.runInContext(readFileSync(BRIDGE_JS_PATH, 'utf-8'), sandbox);
  vm.runInContext(readFileSync(APP_JS_PATH, 'utf-8'), sandbox);
  onReady?.(undefined);
  await new Promise((resolve) => setTimeout(resolve, 20));
  return sandbox.PATTY as ShellHelpers;
};

const shellHelpers = new Map(
  await Promise.all(
    Object.values(LANGUAGE_BY_TAG).map(async (language) => [language, await bootShellHelpers(language)] as const),
  ),
);

// The shell's window.PATTY.locale tag and the table key a fragment maps it to.
export const LANGUAGES = [
  ['en-US', 'en'],
  ['pt-BR', 'pt'],
  ['es', 'es'],
] as const;

export const currencyMetadata = Object.fromEntries(CURRENCIES.map((currency) => [currency.code, currency]));

const SCOPE_ACCESSOR = '__pageScope';
const SCOPE_VALUE = '__pageScopeValue';
const definitionOpening = (page: string) => `window.PATTY.definePage('${page}', function () {`;

export type FragmentSandbox = {
  // The window the fragment runs in: what the shell provides, and what the page exposes on its own object.
  sandbox: Record<string, any>;
  // The page's private tables, state and functions, read and set by name (see scopeOf).
  scope: Record<string, any>;
  document: ReturnType<typeof makeStubDocument>;
  // Runs the fragment's script again in the same window, as the shell does when the page is navigated back to.
  reload(): void;
  // Starts another load of the dashboard, as the shell does: functions from PATTY.current() taken before turn false.
  supersede(): void;
  // Navigates to another dashboard, as the shell does: the other fragment's script runs in the same window while this
  // page's own requests are still in flight.
  replaceWith(other: string): void;
  // The page's own elements, when loaded with `markup: true`: the shell's translate writes its texts into them.
  markupNodes: MarkupNode[];
  // The id of every element the page handed PATTY.delegate, in every visit, oldest first.
  delegatedRoots: string[];
  // The messages the page showed through the shell, oldest first.
  toasts: Toast[];
  flatpickrCalls: unknown[][];
  // The charts drawn so far, and those of them not destroyed since (what is on screen).
  liveCharts: () => FragmentSandbox['charts'];
  charts: { type: string; data: { labels: string[]; datasets: { data: number[]; label?: string }[] } }[];
};

export type SessionStorageStub = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export const makeSessionStorage = (): SessionStorageStub => {
  const items = new Map<string, string>();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
};

export const loadFragment = (
  name: string,
  {
    baseCurrency,
    sessionStorage,
    locale,
    markup,
    beforeRun,
    search = '',
  }: {
    baseCurrency?: string;
    sessionStorage?: SessionStorageStub;
    locale?: string;
    markup?: boolean;
    // Called with the page's document before its script first runs.
    beforeRun?: (document: ReturnType<typeof makeStubDocument>) => void;
    // The query string of the page's address.
    search?: string;
  } = {},
): FragmentSandbox => {
  const markupNodes = markup ? markupNodesOf(markupOf(name)) : [];
  const document = makeStubDocument(markupNodes);
  const charts: FragmentSandbox['charts'] = [];
  const destroyed = new Set<FragmentSandbox['charts'][number]>();
  const flatpickrCalls: unknown[][] = [];
  const sandbox: Record<string, unknown> = {
    document,
    console: { ...console, log() {} },
    Date,
    Math,
    Number,
    String,
    Array,
    JSON,
    Set,
    Map,
    Promise,
    RegExp,
    Object,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    URLSearchParams,
    Intl,
    AbortSignal,
    setTimeout,
    clearTimeout,
    fetch: () => new Promise(() => {}),
    flatpickr: (...args: unknown[]) => void flatpickrCalls.push(args),
    MutationObserver: class {
      observe() {}
    },
    Chart: class {
      static defaults = { color: '#9ca3af', font: { size: 12, family: 'sans-serif' } };
      constructor(_ctx: unknown, config: FragmentSandbox['charts'][number]) {
        this.config = config;
        charts.push(config);
      }
      config: FragmentSandbox['charts'][number];
      destroy() {
        destroyed.add(this.config);
      }
    },
  };
  if (sessionStorage) sandbox.sessionStorage = sessionStorage;
  sandbox.window = sandbox;
  sandbox.location = { pathname: `/ui/${name}`, search };
  sandbox.history = { pushState() {}, replaceState() {} };
  sandbox.__appCurrencies = currencyMetadata;
  // The shell's window.PATTY: the language a fragment reads once at render (a BCP-47 tag), current() — a function that
  // stays true while the load that took it is the one on screen — and the shell's own i18n, escapeHtml and toast.
  let loadTicket = 0;
  const toasts: Toast[] = [];
  const delegatedRoots: string[] = [];
  const helpers = shellHelpers.get(LANGUAGE_BY_TAG[locale ?? ''] ?? 'en') as ShellHelpers;
  sandbox.PATTY = {
    locale: helpers.locale,
    i18n: (table: unknown) => {
      const translator = helpers.i18n(table);
      return { ...translator, translate: (root: unknown = document) => translator.translate(root) };
    },
    escapeHtml: helpers.escapeHtml,
    errorCode: helpers.errorCode,
    refusal: helpers.refusal,
    deleteAfterPreview: (
      url: string,
      request: { method: string; body?: object },
      approve: (w: any) => boolean | Promise<boolean>,
    ) => {
      fetchSink = (target, init) => (sandbox.fetch as (u: string, i?: unknown) => unknown)(target, init);
      return helpers.deleteAfterPreview(url, request, approve).finally(() => {
        fetchSink = null;
      });
    },
    toast: (message: string, kind?: string) => {
      toastSink = toasts;
      helpers.toast(message, kind);
    },
    // The shell's money formatter over this window's own ui/money.js, read at call time so a test can replace it.
    formatMoney: (value: unknown, code: string, opts?: Record<string, unknown>) =>
      value === null || value === undefined || Number.isNaN(Number(value))
        ? '—'
        : (sandbox.formatMoney as (...args: unknown[]) => string)(value, code, { locale: helpers.locale, ...opts }),
    formatNumber: helpers.formatNumber,
    formatDate: helpers.formatDate,
    get baseCurrency() {
      return (sandbox.BASE_CURRENCY ?? sandbox.DEFAULT_CURRENCY) as string;
    },
    // Stands in for the shell's Intl formatter: a recognizable text that differs from toLocaleString.
    formatDateTime: (value: string) => `[${locale}] ${value}`,
    current: () => {
      const ticket = loadTicket;
      return () => ticket === loadTicket;
    },
    // Starts the page at once, as the shell does when its script has arrived for the load on screen.
    definePage: (_name: string, start: () => void) => start(),
    delegate: (root: { id: string }, actions: Parameters<ShellHelpers['delegate']>[1]) => {
      delegatedRoots.push(root.id);
      helpers.delegate(root as never, actions);
    },
  };

  vm.createContext(sandbox);
  // The shell's own functions, rebound to this window so that they use this page's document.
  const pageListeners = vm.runInContext(
    `(() => {
      const pageDocumentListeners = [];
      ${shellFunctionSource('listenWhileOnScreen')}
      ${shellFunctionSource('removePageDocumentListeners')}
      return { listenWhileOnScreen, removePageDocumentListeners };
    })()`,
    sandbox,
  ) as { listenWhileOnScreen: ShellHelpers['listenWhileOnScreen']; removePageDocumentListeners: () => void };
  Object.assign(sandbox.PATTY as object, { listenWhileOnScreen: pageListeners.listenWhileOnScreen });
  const supersede = () => {
    pageListeners.removePageDocumentListeners();
    loadTicket += 1;
  };
  vm.runInContext(readFileSync(MONEY_JS_PATH, 'utf-8'), sandbox, { filename: MONEY_JS_PATH });
  if (baseCurrency) (sandbox.setBaseCurrency as (code: string) => void)(baseCurrency);

  // A page keeps its tables, state and functions inside one function; the test reaches them through a direct eval
  // planted at the end of that scope, so the shipped files stay as they are and a test can still read or set state.
  const scopeOf = (page: string) => {
    const script = scriptFileOf(page) ?? '';
    const opening = definitionOpening(page);
    const close = script.lastIndexOf('});');
    const body = script.replace(/^\/\* global [^\n]*\*\/\n/, '').trimStart();
    if (!body.startsWith(opening) || close === -1) {
      throw new Error(`${page} does not wrap its script in ${opening} ... });`);
    }
    return `${script.slice(0, close)}window.${SCOPE_ACCESSOR} = (source) => eval(source);\n${script.slice(close)}`;
  };
  let evaluate: (source: string) => unknown = () => undefined;
  const run = (page: string) => {
    vm.runInContext(scopeOf(page), sandbox, { filename: scriptPathOf(page) });
    const published = sandbox[`${page}Page`];
    if (published !== undefined && published !== scope) throw new Error(`${page} defines window.${page}Page`);
    evaluate = sandbox[SCOPE_ACCESSOR] as typeof evaluate;
    // A page exposes no object; a test reaches a function by name through this stand-in.
    sandbox[`${page}Page`] = scope;
  };
  const scope = new Proxy({} as Record<string, any>, {
    get: (_target, key: string) => evaluate(key),
    set: (_target, key: string, value) => {
      sandbox[SCOPE_VALUE] = value;
      evaluate(`${key} = window.${SCOPE_VALUE}`);
      return true;
    },
  });
  beforeRun?.(document);
  run(name);
  return {
    delegatedRoots,
    sandbox,
    scope,
    document,
    charts,
    liveCharts: () => charts.filter((chart) => !destroyed.has(chart)),
    flatpickrCalls,
    markupNodes,
    toasts,
    reload: () => {
      supersede();
      run(name);
    },
    supersede,
    replaceWith: (other) => {
      supersede();
      const own = evaluate;
      run(other);
      evaluate = own;
    },
  };
};

export type Fragment = ReturnType<typeof loadFragment>;

// What a page test does the same way for every dashboard.
export const submit = { preventDefault() {} };

export const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const tableOf = (fragment: Fragment, key: string) => fragment.scope.TRANSLATIONS[key] as Record<string, string>;

export const messagesOf = (fragment: Fragment) => fragment.toasts.map((toast) => toast.message);

export const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, () => String(value)), template);

/** A dashboard loaded in a language, its `fetch` the one of `api`. */
export const loadPage = <Api extends { fetch: (url: string, init?: any) => Promise<unknown> }>(
  name: string,
  locale: string,
  api: Api,
) => {
  const fragment = loadFragment(name, { locale });
  fragment.sandbox.fetch = api.fetch;
  return { fragment, api };
};
