import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { READ_ALLOWLIST } from '../../../src/models/dashboard-bridge.js';
import { requestIssues } from './api-contract.js';

const GUIDE = readFileSync(fileURLToPath(new URL('../../../ui/guides/dashboard-building.md', import.meta.url)), 'utf8');

// `PATTY.get('/api/x')` and `PATTY.get('/api/x', { month: 3 })` with literal paths and flat scalar queries.
const GET_EXAMPLE = /PATTY\.get\(\s*'(\/api\/[a-z][^'?]*)'(?:\s*,\s*\{([^}]*)\})?\s*\)/g;

const queryOf = (fields: string | undefined): string =>
  new URLSearchParams(
    (fields ?? '')
      .split(',')
      .map((pair) => pair.split(':').map((part) => part.trim().replace(/^['"]|['"]$/g, '')))
      .filter((pair) => pair.length === 2 && pair[0] !== '')
      .map(([key, value]) => [key as string, value as string]),
  ).toString();

const examples = [...GUIDE.matchAll(GET_EXAMPLE)].map((match) => ({
  path: match[1] as string,
  query: queryOf(match[2]),
}));

const isListed = (path: string): boolean =>
  READ_ALLOWLIST.some((route) => new RegExp(`^${route.path.replace(/\{\w+\}/g, '[^/]+')}$`).test(path));

describe('the dashboard guide’s PATTY.get examples', () => {
  it('has at least one example to hold to the contract', () => {
    expect(examples.length).toBeGreaterThan(0);
  });

  it.each(examples)('reads a listed route the contract takes: $path $query', ({ path, query }) => {
    expect(isListed(path)).toBe(true);
    expect(requestIssues({ method: 'GET', url: query ? `${path}?${query}` : path })).toEqual([]);
  });
});
