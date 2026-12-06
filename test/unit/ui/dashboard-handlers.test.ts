import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadFragment } from './fragment-sandbox.js';

// A migrated dashboard keeps its script private: every inline handler (markup, template strings, setAttribute and
// string assignments) may call only its own page object's members, or a browser built-in.
const PAGES = [
  'cards',
  'budget',
  'tags',
  'dashboards',
  'overview',
  'pending',
  'accounts',
  'categories',
  'comparative',
  'projections',
];
const BUILT_IN_ROOTS = new Set(['this', 'event', 'document']);
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'function', 'catch']);

const HANDLER_SOURCES = [
  /\bon(?:click|submit|change|input|keydown|keyup|blur|focus)="([^"]*)"/g,
  /setAttribute\(\s*'on\w+'\s*,\s*'([^']*)'/g,
  /\.on\w+\s*=\s*'([^']*)'/g,
  /\.on\w+\s*=\s*"([^"]*)"/g,
];

const sourceOf = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../ui/dashboards/${name}.html`, import.meta.url)), 'utf-8');

const withoutComments = (source: string) => source.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

const handlersIn = (source: string) =>
  HANDLER_SOURCES.flatMap((pattern) => [...withoutComments(source).matchAll(pattern)].map((match) => match[1] ?? ''));

const calledPaths = (handler: string) =>
  [
    ...handler
      .replace(/\$\{[^}]*\}/g, '')
      .replace(/'[^']*'/g, "''")
      .matchAll(/(?<![\w.$])([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g),
  ]
    .map((match) => match[1] ?? '')
    .filter((path) => !KEYWORDS.has(path));

describe('the contract checker', () => {
  it('finds handlers of every shape and the paths they call', () => {
    const source = `<a onclick="go('a')"></a> el.setAttribute('onclick', 'open(event, this)'); el.onclick = 'x.y(1)';`;
    expect(handlersIn(source).flatMap(calledPaths).sort()).toEqual(['go', 'open', 'x.y']);
  });
});

describe.each(PAGES)('%s.html inline handlers', (name) => {
  it('call only members of its page object, or the browser built-ins', () => {
    const page = (loadFragment(name).sandbox[`${name}Page`] ?? {}) as Record<string, unknown>;
    const handlers = handlersIn(sourceOf(name));
    const offending = handlers.flatMap(calledPaths).filter((path) => {
      const [root = '', member] = path.split('.');
      if (BUILT_IN_ROOTS.has(root)) return false;
      return !(root === `${name}Page` && member !== undefined && member in page);
    });
    expect(handlers.length).toBeGreaterThan(0);
    expect(offending).toEqual([]);
  });
});
