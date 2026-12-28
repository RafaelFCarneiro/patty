import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { later, makeStubElement } from './fragment-sandbox.js';
import { bootShell, type ShellListener } from './shell-sandbox.js';

// Which pages the menu bar holds and which the "…" menu does (ui/app.js).
type Node = ReturnType<typeof makeStubElement> & { attributes: Record<string, string>; firstChild?: unknown };

const DASHBOARDS = ['activity', 'overview', 'accounts', 'cards', 'categories', 'dashboards', 'tags'];

const makeNode = (): Node => {
  const node = { ...makeStubElement(), attributes: {} } as Node;
  node.children = [];
  node.appendChild = (child) => void node.children.push(child);
  Object.defineProperty(node, 'firstChild', { get: () => node.children[0] });
  Object.assign(node, {
    removeChild: () => void node.children.shift(),
    setAttribute: (name: string, value: string) => void (node.attributes[name] = value),
  });
  return node;
};

const boot = async (locale: string) => {
  const elements = new Map<string, Node>();
  const handlers: Record<string, Record<string, ShellListener>> = {};
  const element = (id: string) => {
    const node = elements.get(id) ?? makeNode();
    node.addEventListener = (type: string, listener: unknown) =>
      void ((handlers[id] ??= {})[type] = listener as ShellListener);
    return elements.set(id, node).get(id) as Node;
  };
  const fetched: string[] = [];
  const pushed: string[] = [];
  const respond = (url: string) => {
    fetched.push(url);
    const bodies: Record<string, unknown> = {
      '/api/status': { locale },
      '/api/dashboards': DASHBOARDS.map((name) => ({ name, source: 'file' })),
    };
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(bodies[url] ?? {}) });
  };
  await bootShell({
    respond,
    getElementById: element,
    createElement: makeNode,
    history: { pushState: (_state: unknown, _title: string, address: string) => void pushed.push(address) },
  });
  const addresses = (id: string) => element(id).children.map((link) => (link as unknown as Node).attributes.href);
  return { element, handlers, fetched, pushed, addresses };
};

describe('the menu (ui/app.js)', () => {
  it.each(['en', 'pt', 'es'])('keeps Activity out of the bar and first in the "…" menu, in %s', async (locale) => {
    const shell = await boot(locale);

    expect(shell.addresses('dashboard-menu')).toEqual(['/ui/overview', '/ui/accounts', '/ui/cards']);
    expect(shell.addresses('more-dropdown')).toEqual([
      '/ui/activity',
      '/ui/categories',
      '/ui/tags',
      '/ui/dashboards',
    ]);
  });

  it('opens Activity from the "…" menu', async () => {
    const shell = await boot('en');
    const link = { getAttribute: () => '/ui/activity' };
    shell.handlers['more-dropdown']?.click?.({ preventDefault() {}, target: { closest: () => link } });
    await later(5);

    expect(shell.pushed).toEqual(['/ui/activity']);
    expect(shell.fetched.some((url) => url.startsWith('/api/dashboards/activity?'))).toBe(true);
  });

  it('highlights the "…" button while a page of its menu is open', () => {
    const css = readFileSync(fileURLToPath(new URL('../../../ui/app.css', import.meta.url)), 'utf-8');

    expect(css).toContain('.sidebar-more-container:has(a.active) .sidebar-more-btn {');
  });
});
