import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../../ui/${name}`, import.meta.url)), 'utf8');

type Listener = (event: unknown) => void;
type Port = { postMessage: ReturnType<typeof vi.fn>; onmessage: Listener | null };
type Api = {
  get: (path: string, query?: unknown) => Promise<unknown>;
  storage: { set: (key: string, value: unknown) => Promise<unknown> };
  confirm: (text: string) => Promise<boolean>;
  onChange: (handler: (entities: string[]) => void) => () => void;
  navigate: (name: string, query: unknown) => void;
  setQuery: (query: unknown) => void;
  toast: (message: string, kind?: string) => void;
  current: () => () => boolean;
  refusal: (result: unknown, options: unknown) => Promise<unknown>;
  formatMoney: (value: number, currency?: string) => string;
  locale: string;
};

const INIT = {
  protocol: 1,
  dashboard: 'overview',
  locale: 'pt',
  baseCurrency: 'BRL',
  currencies: [{ code: 'BRL', symbol: 'R$', decimals: 2 }],
  theme: 'dark',
};

const boot = () => {
  const listeners: Record<string, Listener[]> = {};
  const documentListeners: Record<string, Listener[]> = {};
  const parent = { postMessage: vi.fn() };
  const window: Record<string, unknown> = {
    parent,
    addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
  };
  const document = {
    documentElement: { lang: '' },
    getElementById: () => ({ textContent: JSON.stringify(INIT) }),
    addEventListener: (type: string, fn: Listener) => (documentListeners[type] ??= []).push(fn),
  };
  const port: Port = { postMessage: vi.fn(), onmessage: null };
  const otherEnd = {};
  class FakeChannel {
    port1 = port;
    port2 = otherEnd;
  }
  const context = vm.createContext({
    MessageChannel: FakeChannel,
    window,
    document,
    URLSearchParams,
    Intl,
    Promise,
    JSON,
    Object,
    Array,
    Error,
    String,
    Date,
    Number,
  });
  ['money.js', 'patty-core.js', 'patty.js'].forEach((file) => vm.runInContext(read(file), context));
  const fire = (type: string, event: unknown) => (listeners[type] ?? []).forEach((l) => l(event));
  return {
    window,
    document,
    parent,
    port,
    otherEnd,
    fire,
    api: window['PATTY'] as Api,
    fireDocument: (type: string, event: unknown) => (documentListeners[type] ?? []).forEach((l) => l(event)),
  };
};

describe('PATTY in the frame', () => {
  it('announces itself to its parent with the other end of the channel it made', () => {
    const { parent, otherEnd } = boot();
    expect(parent.postMessage).toHaveBeenCalledWith({ patty: 1, type: 'ready' }, '*', [otherEnd]);
  });

  it('formats from the init block without a request', () => {
    const { api, parent } = boot();
    expect(api.locale).toBe('pt-BR');
    expect(api.formatMoney(1234.5, 'BRL')).toContain('1.234,50');
    expect(parent.postMessage).toHaveBeenCalledTimes(1);
  });

  it('sends requests on its channel, in order with ids', () => {
    const { api, port } = boot();
    void api.get('/api/accounts', { a: 1 });
    void api.storage.set('k', 5);
    expect(port.postMessage.mock.calls.map((call) => call[0])).toEqual([
      { patty: 1, type: 'get', id: 0, path: '/api/accounts', query: { a: 1 } },
      { patty: 1, type: 'storage.set', id: 1, key: 'k', value: '5' },
    ]);
  });

  it('leaves unset query values out, in a read and in a navigation', () => {
    const { api, port } = boot();
    void api.get('/api/accounts', { a: undefined, b: null, c: [1, undefined], d: 0 });
    void api.get('/api/accounts', null);
    api.navigate('other', { month: undefined });
    api.setQuery({ month: undefined, year: 2026 });
    const queries = port.postMessage.mock.calls.map((call) => call[0].query);
    expect(queries).toEqual([{ c: [1], d: 0 }, undefined, {}, { year: 2026 }]);
  });

  it.each([
    ['a storage key over 200 characters', (api: Api) => api.storage.set('k'.repeat(201), 'v')],
    ['a query value that is not a scalar', (api: Api) => api.get('/api/accounts', { a: {} })],
    ['a query given as a string', (api: Api) => api.get('/api/accounts', 'month=3')],
    ['a query given as URLSearchParams', (api: Api) => api.get('/api/accounts', new URLSearchParams('month=3'))],
    ['a query given as an array', (api: Api) => api.get('/api/accounts', ['month'])],
  ])('refuses %s instead of leaving its promise pending', async (_name, ask) => {
    const { api, port } = boot();
    await expect(ask(api)).rejects.toThrow('invalid_request');
    expect(port.postMessage).not.toHaveBeenCalled();
  });

  it('cuts a confirm and a toast to the longest text the shell reads', () => {
    const { api, port } = boot();
    void api.confirm('c'.repeat(1001));
    api.toast('t'.repeat(1001));
    const sent = port.postMessage.mock.calls.map((call) => call[0]);
    expect(sent[0].text).toBe('c'.repeat(1000));
    expect(sent[1].message).toBe('t'.repeat(1000));
  });

  it('answers false to a second confirm while one is open, and asks again once it is answered', async () => {
    const { api, port } = boot();
    const first = api.confirm('one?');
    await expect(api.confirm('two?')).resolves.toBe(false);
    expect(port.postMessage).toHaveBeenCalledTimes(1);
    port.onmessage?.({ data: { patty: 1, type: 'reply', id: 0, result: true } });
    await expect(first).resolves.toBe(true);
    const third = api.confirm('three?');
    expect(port.postMessage).toHaveBeenCalledTimes(2);
    port.onmessage?.({ data: { patty: 1, type: 'reply', id: 1, error: 'unavailable' } });
    await expect(third).rejects.toThrow('unavailable');
    void api.confirm('four?');
    expect(port.postMessage).toHaveBeenCalledTimes(3);
  });

  it('settles a request by the id of its reply, with the result or the error', async () => {
    const { api, port } = boot();
    const ok = api.get('/api/accounts');
    const refused = api.get('/api/hosting');
    port.onmessage?.({ data: { patty: 1, type: 'reply', id: 0, result: { ok: true, status: 200, body: [1] } } });
    port.onmessage?.({ data: { patty: 1, type: 'reply', id: 1, error: 'not_allowed' } });
    await expect(ok).resolves.toEqual({ ok: true, status: 200, body: [1] });
    await expect(refused).rejects.toThrow('not_allowed');
  });

  it('ignores a reply with an id it never sent and a second reply to a request already settled', async () => {
    const { api, port } = boot();
    const read = api.get('/api/accounts');
    port.onmessage?.({ data: { patty: 1, type: 'reply', id: 99, result: { ok: true, status: 200, body: 'stray' } } });
    port.onmessage?.({ data: { patty: 1, type: 'reply', id: 0, result: { ok: true, status: 200, body: 'first' } } });
    port.onmessage?.({ data: { patty: 1, type: 'reply', id: 0, result: { ok: true, status: 200, body: 'second' } } });
    await expect(read).resolves.toEqual({ ok: true, status: 200, body: 'first' });
  });

  it('drops a message of another protocol version', () => {
    const { api, port } = boot();
    const handler = vi.fn();
    api.onChange(handler);
    port.onmessage?.({ data: { patty: 2, type: 'changed', entities: ['account'] } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('calls onChange handlers and the legacy slot, and stops after the unsubscribe', () => {
    const { api, port, window } = boot();
    const handler = vi.fn();
    const legacy = vi.fn();
    window['onAppDataChanged'] = legacy;
    const off = api.onChange(handler);
    port.onmessage?.({ data: { patty: 1, type: 'changed', entities: ['account'] } });
    off();
    port.onmessage?.({ data: { patty: 1, type: 'changed', entities: ['tag'] } });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(['account']);
    expect(legacy).toHaveBeenCalledTimes(2);
  });

  it('ignores a malformed message from the shell', () => {
    const { api, port } = boot();
    const handler = vi.fn();
    api.onChange(handler);
    port.onmessage?.({ data: { patty: 1, type: 'changed', entities: 'x' } });
    port.onmessage?.({ data: { type: 'unknown' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('sends toast, navigate and confirm as messages, and stays current', () => {
    const { api, port } = boot();
    api.toast('hi');
    api.navigate('other', { month: 3 });
    void api.confirm('sure?');
    expect(port.postMessage.mock.calls.map((call) => call[0])).toEqual([
      { patty: 1, type: 'toast', message: 'hi', kind: 'success' },
      { patty: 1, type: 'navigate', dashboard: 'other', query: { month: 3 } },
      { patty: 1, type: 'confirm', id: 0, text: 'sure?' },
    ]);
    expect(api.current()()).toBe(true);
  });

  it('reports a script error and a blocked request to the shell', () => {
    const { port, fire, fireDocument } = boot();
    fire('error', { message: 'boom' });
    fireDocument('securitypolicyviolation', { violatedDirective: 'connect-src', blockedURI: 'https://x.invalid' });
    expect(port.postMessage.mock.calls.map((call) => call[0])).toEqual([
      { patty: 1, type: 'error', kind: 'runtime', message: 'boom' },
      { patty: 1, type: 'error', kind: 'csp', message: 'connect-src https://x.invalid' },
    ]);
  });

  it('describes a refused read from the result it was given', async () => {
    const { api } = boot();
    const refused = { ok: false, status: 400, body: { error: { code: 'validation', issues: ['month is required'] } } };
    await expect(api.refusal(refused, { fallback: 'failed' })).resolves.toBe('month is required');
    await expect(api.refusal({ ok: false, status: 500 }, { fallback: 'failed' })).resolves.toBe('failed');
  });
});
