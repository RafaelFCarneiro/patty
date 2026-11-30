import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { CURRENCIES } from '../../../src/diplomat/db/seed/currencies.js';

// Loads a real dashboard fragment's <script> next to the real ui/money.js in a node:vm sandbox with
// a permissive DOM stub (every element answers every lookup), the way the other test/unit/ui suites
// do — the fragment is a browser-global script with no module system, so this is the only way to
// run the deployed code instead of a re-implementation.
const MONEY_JS_PATH = fileURLToPath(new URL('../../../ui/money.js', import.meta.url));
const dashboardPath = (name: string) => fileURLToPath(new URL(`../../../ui/dashboards/${name}.html`, import.meta.url));

type Listener = (event: { target: StubElement }) => void;

export type StubElement = {
  innerHTML: string;
  textContent: string;
  value: string;
  className: string;
  dataset: Record<string, string>;
  style: { display?: string; color?: string; setProperty: () => void };
  classList: { add: () => void; remove: () => void; toggle: () => void; contains: () => boolean };
  children: StubElement[];
  options: never[];
  appendChild: (child: StubElement) => void;
  remove: () => void;
  addEventListener: (type: string, handler: Listener) => void;
  fireEvent: (type: string) => void;
  querySelector: () => StubElement;
  querySelectorAll: () => never[];
  closest: () => StubElement;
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
    fireEvent(type) {
      (listeners[type] ?? []).forEach((handler) => handler({ target: el }));
    },
    querySelector: () => makeStubElement(),
    querySelectorAll: () => [],
    closest: () => makeStubElement(),
    getContext: () => ({}),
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
  placeholder: string;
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
      placeholder: '',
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
      if (!elements.has(id)) elements.set(id, makeStubElement());
      return elements.get(id) as StubElement;
    },
    createElement: () => makeStubElement(),
    addEventListener() {},
    querySelector: () => makeStubElement(),
    querySelectorAll: (selector: string) =>
      nodes.filter((node) => `[${selector.slice(1, -1)}]` === selector && selector.slice(1, -1) in node.attributes),
    title: '',
  };
};

export const currencyMetadata = Object.fromEntries(CURRENCIES.map((currency) => [currency.code, currency]));

export type FragmentSandbox = {
  // A browser-global script's top-level names, read and driven by the tests.
  sandbox: Record<string, any>;
  document: ReturnType<typeof makeStubDocument>;
  // Runs the fragment's script again in the same window, as the shell does when the page is navigated back to.
  reload(): void;
  // Starts another load of the dashboard, as the shell does: functions from PATTY.current() taken before turn false.
  supersede(): void;
  // Navigates to another dashboard, as the shell does: the other fragment's script runs in the same window, so its
  // globals (t, TRANSLATIONS, showToast, …) replace this fragment's.
  replaceWith(other: string): void;
  // The page's own elements, when loaded with `markup: true`: translatePage writes its texts into them.
  markupNodes: MarkupNode[];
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
  }: { baseCurrency?: string; sessionStorage?: SessionStorageStub; locale?: string; markup?: boolean } = {},
): FragmentSandbox => {
  const markupNodes = markup ? markupNodesOf(readFileSync(dashboardPath(name), 'utf-8')) : [];
  const document = makeStubDocument(markupNodes);
  const charts: FragmentSandbox['charts'] = [];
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
    setTimeout,
    clearTimeout,
    fetch: () => new Promise(() => {}),
    flatpickr() {},
    MutationObserver: class {
      observe() {}
    },
    Chart: class {
      constructor(_ctx: unknown, config: FragmentSandbox['charts'][number]) {
        charts.push(config);
      }
      destroy() {}
    },
  };
  if (sessionStorage) sandbox.sessionStorage = sessionStorage;
  sandbox.window = sandbox;
  sandbox.location = { pathname: `/ui/${name}`, search: '' };
  sandbox.history = { pushState() {} };
  sandbox.__appCurrencies = currencyMetadata;
  // The shell's window.PATTY: the language a fragment reads once at render (a BCP-47 tag) and current(), a function
  // that stays true while the load that took it is the one on screen.
  let loadTicket = 0;
  sandbox.PATTY = {
    locale,
    // Stands in for the shell's Intl formatter: a recognizable text that differs from toLocaleString.
    formatDateTime: (value: string) => `[${locale}] ${value}`,
    current: () => {
      const ticket = loadTicket;
      return () => ticket === loadTicket;
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(readFileSync(MONEY_JS_PATH, 'utf-8'), sandbox, { filename: MONEY_JS_PATH });
  if (baseCurrency) (sandbox.setBaseCurrency as (code: string) => void)(baseCurrency);

  const html = readFileSync(dashboardPath(name), 'utf-8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  const scriptOf = (page: string) =>
    readFileSync(dashboardPath(page), 'utf-8').match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  const reload = () => void vm.runInContext(script, sandbox, { filename: dashboardPath(name) });
  reload();
  return {
    sandbox,
    document,
    charts,
    markupNodes,
    reload: () => {
      loadTicket += 1;
      reload();
    },
    supersede: () => void (loadTicket += 1),
    replaceWith: (other) => {
      loadTicket += 1;
      vm.runInContext(scriptOf(other), sandbox, { filename: dashboardPath(other) });
    },
  };
};
