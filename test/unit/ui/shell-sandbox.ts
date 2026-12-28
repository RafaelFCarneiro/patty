import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { later, makeStubElement } from './fragment-sandbox.js';

// ui/app.js booted in node:vm with the scripts it needs. A test supplies what the server answers, the page's address,
// the elements it watches and, when it plays the event stream, the EventSource.
export type ShellListener = (event: unknown) => void;

type ShellOptions = {
  respond: (url: string) => Promise<unknown>;
  location?: object;
  history?: object;
  eventSource?: unknown;
  getElementById?: (id: string) => unknown;
  createElement?: (tag: string) => unknown;
  querySelectorAll?: (selector: string) => unknown[];
  head?: object;
  body?: object;
  version?: string;
};

const read = (file: string) => readFileSync(fileURLToPath(new URL(`../../../ui/${file}`, import.meta.url)), 'utf-8');

const documentStub = (options: ShellOptions) => {
  const listeners: { type: string; listener: ShellListener }[] = [];
  const ready: ShellListener[] = [];
  const document = {
    title: '',
    getElementById: options.getElementById ?? (() => makeStubElement()),
    querySelector: (selector: string) => ({
      ...makeStubElement(),
      getAttribute: () => (selector === 'meta[name="patty-version"]' ? (options.version ?? null) : null),
    }),
    querySelectorAll: options.querySelectorAll ?? (() => []),
    createElement: options.createElement ?? (() => makeStubElement()),
    createTextNode: (text: string) => ({ ...makeStubElement(), textContent: text }),
    documentElement: { lang: 'en' },
    head: options.head,
    body: { ...makeStubElement(), getAttribute: () => null, ...options.body },
    addEventListener: (type: string, listener: ShellListener) => {
      if (type === 'DOMContentLoaded') ready.push(listener);
      else listeners.push({ type, listener });
    },
    removeEventListener: (type: string, listener: ShellListener) => {
      const at = listeners.findIndex((entry) => entry.type === type && entry.listener === listener);
      if (at !== -1) listeners.splice(at, 1);
    },
  };
  return { document, listeners, ready };
};

export const bootShell = async (options: ShellOptions) => {
  const { document, listeners, ready } = documentStub(options);
  const windowHandlers: Record<string, ShellListener> = {};
  const sandbox: Record<string, any> = {
    document,
    console: { ...console, error() {} },
    fetch: options.respond,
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
    EventSource: options.eventSource,
    location: options.location ?? { pathname: '/ui/nothing', search: '' },
    history: options.history ?? { pushState() {} },
    addEventListener: (type: string, listener: ShellListener) => void (windowHandlers[type] = listener),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  ['money.js', 'patty-core.js', 'bridge.js'].forEach((file) => vm.runInContext(read(file), sandbox));
  // The frame host is the bridge's own; a test of the shell only needs what the shell hands it.
  const frame: { services?: any; changed: unknown[]; settings: unknown[] } = { changed: [], settings: [] };
  sandbox.PattyBridge.mountFrame = ({ services }: { services: unknown }) => {
    frame.services = services;
    return {
      close() {},
      settings: (currency: unknown) => void frame.settings.push(currency),
      changed: (entities: unknown) => void frame.changed.push(entities),
    };
  };
  vm.runInContext(read('app.js'), sandbox);
  ready.forEach((listener) => listener(undefined));
  await later(10);
  return { sandbox, windowHandlers, documentListeners: listeners, frame };
};
