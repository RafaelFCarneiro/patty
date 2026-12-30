import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { later, makeStubElement } from './fragment-sandbox.js';
import { bootShell, type ShellListener } from './shell-sandbox.js';

type Node = ReturnType<typeof makeStubElement> & { attributes: Record<string, string>; classes: Set<string> };

const DASHBOARDS = ['activity', 'overview', 'accounts', 'cards', 'categories', 'dashboards', 'tags'];
const ACTIVITY = '/ui/activity';
const PACKAGE = JSON.parse(readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf-8')) as {
  repository: { url: string };
};
// The repository the package names, as a browser address: `git+https://…/patty.git` → `https://…/patty`.
const REPOSITORY = PACKAGE.repository.url.replace(/^git\+/, '').replace(/\.git$/, '');

const makeNode = (): Node => {
  const attributes: Record<string, string> = {};
  const classes = new Set<string>();
  const node = { ...makeStubElement(), attributes, classes } as Node;
  node.children = [];
  node.appendChild = (child) => void node.children.push(child);
  node.classList = {
    add: (name: string) => void classes.add(name),
    remove: (name: string) => void classes.delete(name),
    toggle: (name: string, on?: boolean) => void (on ? classes.add(name) : classes.delete(name)),
    contains: (name: string) => classes.has(name),
  };
  Object.defineProperty(node, 'firstChild', { get: () => node.children[0] });
  Object.assign(node, {
    removeChild: () => void node.children.shift(),
    setAttribute: (name: string, value: string) => void (attributes[name] = value),
    removeAttribute: (name: string) => void delete attributes[name],
    getAttribute: (name: string) => attributes[name] ?? null,
  });
  return node;
};

const boot = async ({ locale = 'en', path = '/ui/overview' } = {}) => {
  const elements = new Map<string, Node>();
  const handlers: Record<string, Record<string, ShellListener>> = {};
  const element = (id: string) => {
    const known = elements.get(id);
    if (known) return known;
    const node = makeNode();
    node.addEventListener = (type: string, listener: unknown) =>
      void ((handlers[id] ??= {})[type] = listener as ShellListener);
    elements.set(id, node);
    return node;
  };
  const links = (id: string) => element(id).children as unknown as Node[];
  const fetched: string[] = [];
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
    location: { pathname: path, search: '' },
    // As '#dashboard-menu a, #more-dropdown a:not([target])' selects: no divider, no link that opens a new tab.
    querySelectorAll: () =>
      [...links('dashboard-menu'), ...links('more-dropdown')].filter(
        (node) => node.attributes.href !== undefined && node.attributes.target === undefined,
      ),
  });
  const addresses = (id: string) =>
    links(id)
      .map((link) => link.attributes.href)
      .filter((href) => href !== undefined);
  const open = async (container: string, address: string) => {
    const link = links(container).find((candidate) => candidate.attributes.href === address);
    let kept = true;
    handlers[container]?.click?.({ preventDefault: () => void (kept = false), target: { closest: () => link } });
    await later(5);
    return { followedByBrowser: kept };
  };
  const current = () =>
    [...links('dashboard-menu'), ...links('more-dropdown')]
      .filter((link) => link.classes.has('active') && link.attributes['aria-current'] === 'page')
      .map((link) => link.attributes.href);
  return { links, addresses, open, current, fetched };
};

describe('the menu (ui/app.js)', () => {
  it.each([
    ['en', ' Activity'],
    ['pt', ' Atividade'],
    ['es', ' Actividad'],
  ])('keeps Activity out of the bar and first in the "…" menu, in %s', async (locale, label) => {
    const shell = await boot({ locale });

    expect(shell.addresses('dashboard-menu')).toEqual(['/ui/overview', '/ui/accounts', '/ui/cards']);
    expect(shell.addresses('more-dropdown')).toEqual([
      ACTIVITY,
      '/ui/categories',
      '/ui/tags',
      '/ui/dashboards',
      REPOSITORY,
    ]);
    expect((shell.links('more-dropdown')[0]?.children[1] as { textContent: string }).textContent).toBe(label);
  });

  it.each([
    ['en', ' Source code'],
    ['pt', ' Código-fonte'],
    ['es', ' Código fuente'],
  ])('ends the "…" menu with a "Source code" link to the repository, in a new tab, in %s', async (locale, label) => {
    const shell = await boot({ locale });
    const link = shell.links('more-dropdown').at(-1);

    expect(link?.attributes).toMatchObject({ href: REPOSITORY, target: '_blank', rel: 'noopener noreferrer' });
    expect((link?.children[1] as { textContent: string }).textContent).toBe(label);
  });

  it('leaves the "Source code" link to the browser and loads no page for it', async () => {
    const shell = await boot();
    const loads = shell.fetched.length;

    expect(await shell.open('more-dropdown', REPOSITORY)).toEqual({ followedByBrowser: true });
    expect(shell.fetched.length).toBe(loads);
    expect(shell.current()).toEqual(['/ui/overview']);
  });

  it('opens Activity from the "…" menu and marks it as the current page', async () => {
    const shell = await boot();
    await shell.open('more-dropdown', ACTIVITY);

    expect(shell.fetched.some((url) => url.startsWith('/api/dashboards/activity?'))).toBe(true);
    expect(shell.current()).toEqual([ACTIVITY]);

    await shell.open('dashboard-menu', '/ui/overview');
    expect(shell.current()).toEqual(['/ui/overview']);
  });

  it('marks Activity as the current page when the app opens on it', async () => {
    const shell = await boot({ path: ACTIVITY });

    expect(shell.current()).toEqual([ACTIVITY]);
  });

  it('highlights the "…" button while a page of its menu is current', () => {
    const read = (file: string) =>
      readFileSync(fileURLToPath(new URL(`../../../ui/${file}`, import.meta.url)), 'utf-8');
    const css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');

    expect(css).toMatch(
      /\.sidebar-more-container:has\(a\.active\) \.sidebar-more-btn \{[^}]*background: var\(--accent-primary\);/,
    );
    expect(read('shell.html')).toMatch(/id="more-container"[\s\S]*id="more-btn"[\s\S]*id="more-dropdown"/);
  });
});
