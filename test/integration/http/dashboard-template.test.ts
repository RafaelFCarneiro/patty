import { describe, expect, it } from 'vitest';
import { DashboardSource, type DashboardListItem } from '../../../src/models/dashboard.js';
import { VENDOR_HEAD } from '../../../src/diplomat/http/vendor-assets.js';
import { setupHttpTest } from './setup.js';

const { inject } = setupHttpTest();

// The eleven default dashboards, each a file-backed fragment under ui/dashboards/ (ADR-027 Phase 2).
// Kept as a literal list (not read off disk) so an added/removed default fails the drift check below
// instead of silently expanding or shrinking what this suite covers.
const DEFAULT_DASHBOARD_NAMES = [
  'overview',
  'accounts',
  'activity',
  'budget',
  'cards',
  'categories',
  'comparative',
  'dashboards',
  'pending',
  'projections',
  'tags',
] as const;

// Patterns that would indicate a fragment embeds a frozen data snapshot instead of fetching it — this
// is the enforcement of ADR-013's non-negotiable: "dashboards never contain data — they fetch it."
// Empty-literal (`[]`/`{}`) and spread (`[...x]`) initializations are excluded: those hold no data of
// their own — they're state placeholders / runtime copies, not embedded snapshots.
const INLINE_DATA_BLOB_PATTERN =
  /(?:const|let|var)\s+\w*(spending|transactions|balances|accounts|recurring)\w*\s*=\s*(?:\[(?!\s*\]|\s*\.\.\.)|\{(?!\s*\}))/i;

// The shell and every fragment load nothing from another host: the libraries are PATTY's own dependencies, served from
// /ui/assets/vendor (diplomat/http/vendor-assets.ts), so no external URL is allowed anywhere.

// The SVG namespace URI is an XML namespace declaration (xmlns="..."), never fetched over the network
// — excluded so a fragment's inline <svg> markup doesn't false-positive as an external reference.
const SVG_NAMESPACE_URI = 'http://www.w3.org/2000/svg';

const externalUrlsIn = (html: string): string[] =>
  // Matches both absolute (https://host/...) and protocol-relative (//host/...) URLs — a
  // protocol-relative reference would still load an external host and must be caught too.
  (html.match(/(?:https?:)?\/\/[^"'\s)]+/g) ?? [])
    .map((url) => (url.startsWith('//') ? 'https:' + url : url))
    .filter((url) => url !== SVG_NAMESPACE_URI);

// Every `/api/...` path a fragment references via fetch() — literal or template-literal, dynamic
// segments included — with any query string stripped, since only the resource path matters here.
const apiPathsFetchedIn = (html: string): string[] => {
  const matches = [...html.matchAll(/["'`](\/api\/[^"'`]*)["'`]/g)];
  return [...new Set(matches.map(([, path]) => (path ?? '').split('?')[0] ?? ''))];
};

// Every literal/template-literal first argument passed to fetch() in a fragment — unlike
// apiPathsFetchedIn (which only matches strings containing "/api/"), this catches any fetch
// target expressed as a literal or template literal (a fetch(someVariable) call is invisible
// to static regex matching either way and stays uncovered), so a fragment fetching something
// other than a same-origin /api/* path via a literal (the /mcp JSON-RPC endpoint, an absolute
// URL, another origin) fails loudly instead of silently skipping the check that let the /mcp
// fetch through in the first place.
const FETCH_TARGET_PATTERN = /fetch\(\s*[`'"]([^`'"]*)[`'"]/g;
const fetchTargetsIn = (html: string): string[] =>
  [...html.matchAll(FETCH_TARGET_PATTERN)].map(([, target]) => target ?? '');

// Truncates a path at its first dynamic segment (`${` in a fragment's template literal, `{` in an
// OpenAPI path template), so a fetched `/api/transactions/${id}/confirm` can be compared against the
// documented `/api/transactions/{id}/confirm` on their shared static prefix, without matching param
// names one-for-one.
const staticPrefix = (path: string): string => path.split(/\$\{|\{/)[0] ?? '';

const pageSource = async (name: string): Promise<string> => {
  const res = await inject({ method: 'GET', url: `/api/dashboards/${name}` });
  expect(res.statusCode).toBe(200);
  const { html } = res.json() as { html: string };
  const script = await inject({ method: 'GET', url: `/ui/assets/dashboards/${name}.js` });
  expect(script.statusCode, `${name}.js`).toBe(200);
  return `${html}<script>\n${script.body}</script>`;
};

describe('default dashboard fragments are data-less (ADR-013 Phase B, converted to fragments by ADR-027)', () => {
  describe.each(DEFAULT_DASHBOARD_NAMES)('%s', (name) => {
    it('is a fragment that fetches its data from same-origin /api, embedding none of it', async () => {
      const html = await pageSource(name);

      expect(html).toContain('fetch(');
      expect(html).not.toMatch(INLINE_DATA_BLOB_PATTERN);

      expect(externalUrlsIn(html)).toEqual([]);

      // It's also not a full page — the shell (ui/shell.html) owns the document root now.
      expect(html).not.toMatch(/<!doctype html|<html[\s>]/i);
    });

    it('fetches only same-origin /api/* paths — no /mcp, no other origin', async () => {
      const html = await pageSource(name);

      for (const target of fetchTargetsIn(html)) {
        expect(target.startsWith('/api/'), `fetch target "${target}" is not a same-origin /api/* path`).toBe(true);
      }
    });

    it('registers the live-update hook (ADR-027 Phase 3)', async () => {
      const html = await pageSource(name);
      expect(html).toContain('window.onAppDataChanged');
    });

    // Method-agnostic by design: apiPathsFetchedIn has no way to correlate a matched path string
    // with the HTTP method its own fetch() call used (GET load vs. POST/DELETE user actions mixed
    // into the same fragment), so this only catches a path that doesn't exist under ANY method —
    // not a real path called with the wrong one. Narrower than the single-dashboard version this
    // replaced, which checked GET specifically; traded off for coverage across all nine fragments.
    it('only fetches /api paths that exist in the live OpenAPI contract', async () => {
      const [html, openApiRes] = await Promise.all([
        pageSource(name),
        inject({ method: 'GET', url: '/api/openapi.json' }),
      ]);
      const documentedPrefixes = Object.keys(openApiRes.json().paths).map(staticPrefix);

      for (const path of apiPathsFetchedIn(html)) {
        expect(documentedPrefixes, `${path} not found in /api/openapi.json`).toContain(staticPrefix(path));
      }
    });
  });

  it("registers overview's live-update hook after its initial load call, not before", async () => {
    const html = await pageSource('overview');

    // Anchored to the boot sequence at the end of the script (it starts at `text.translate();`), not to the first
    // `loadDashboardData();` of the fragment: the month/year filter's change handler calls it too, textually earlier.
    const hookIndex = html.indexOf('window.onAppDataChanged =');
    const bootStart = html.indexOf('text.translate();');
    expect(bootStart).toBeGreaterThan(-1);
    expect(hookIndex).toBeGreaterThan(bootStart);

    // A stray SSE message arriving mid-init must never call a handler whose first render has not been kicked off,
    // so within the boot sequence the hook is registered after the initial load call.
    const initialLoadCallIndex = html.indexOf('loadDashboardData();', bootStart);
    expect(initialLoadCallIndex).toBeGreaterThan(-1);
    expect(initialLoadCallIndex).toBeLessThan(hookIndex);
  });

  it('covers every file-backed default with no drift', async () => {
    const res = await inject({ method: 'GET', url: '/api/dashboards' });
    const fileBackedNames = (res.json() as DashboardListItem[])
      .filter((d) => d.source === DashboardSource.enum.file)
      .map((d) => d.name)
      .sort();
    expect(fileBackedNames).toEqual([...DEFAULT_DASHBOARD_NAMES].sort());
  });
});

describe('app shell version', () => {
  it('GET /ui carries the version /api/status answers, which an open tab compares', async () => {
    const { version } = (await inject({ method: 'GET', url: '/api/status' })).json<{ version: string }>();
    const html = (await inject({ method: 'GET', url: '/ui' })).body;
    expect(html).toContain(`<meta name="patty-version" content="${version}" />`);
  });
});

describe('app shell loads only files PATTY serves', () => {
  it('GET /ui references no external host', async () => {
    const res = await inject({ method: 'GET', url: '/ui' });
    expect(res.statusCode).toBe(200);
    expect(externalUrlsIn(res.body)).toEqual([]);
  });

  it('GET /ui loads every vendor file, and each is served with its own content type', async () => {
    const html = (await inject({ method: 'GET', url: '/ui' })).body;
    const loaded = [...html.matchAll(/(?:href|src)="(\/ui\/assets\/vendor\/[^"]+)"/g)].map(([, path]) => path ?? '');
    expect(loaded).toEqual(VENDOR_HEAD.map(({ path }) => path));
    for (const path of loaded) {
      const res = await inject({ method: 'GET', url: path });
      expect(res.statusCode, path).toBe(200);
      expect(res.headers['content-type'], path).toContain(path.endsWith('.css') ? 'text/css' : 'text/javascript');
    }
  });
});
