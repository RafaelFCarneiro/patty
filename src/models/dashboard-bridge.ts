import { z } from 'zod';
import { Locale } from './locale.js';
import { CurrencyCode, CurrencySchema } from './money.js';

/** The version of the message contract between the shell and a dashboard's frame (`ui/patty-core.js` repeats it). */
export const BRIDGE_PROTOCOL_VERSION = 1;

/** What one dashboard may keep in the shell's session storage, keys and values together. */
export const FRAME_STORAGE_CAP_BYTES = 64 * 1024;

export const READ_ROUTE_METHOD = 'GET';

export const ReadRouteSchema = z.object({ method: z.literal(READ_ROUTE_METHOD), path: z.string() });
export type ReadRoute = z.infer<typeof ReadRouteSchema>;

const readOf = (path: string): ReadRoute => ({ method: READ_ROUTE_METHOD, path });

/**
 * The GET routes a dashboard in a frame may read through the bridge: the data routes, as the OpenAPI document spells
 * them. A new GET route is in neither this list nor `EXCLUDED_READS` until someone classifies it; a test fails on it.
 */
export const READ_ALLOWLIST: readonly ReadRoute[] = [
  '/api/status',
  '/api/accounts',
  '/api/accounts/balances',
  '/api/categories',
  '/api/sub-categories',
  '/api/credit-cards',
  '/api/bills',
  '/api/currencies',
  '/api/exchange-rates',
  '/api/preferences',
  '/api/recurring',
  '/api/transactions',
  '/api/tags',
  '/api/dashboards',
  '/api/aggregate',
  '/api/summary',
  '/api/budgets',
  '/api/budgets/status',
  '/api/portfolio',
  '/api/assets',
  '/api/investment-events',
].map(readOf);

/** The GET routes a dashboard in a frame never reads, each with why. */
export const EXCLUDED_READS: Readonly<Record<string, string>> = {
  '/api/health': 'a liveness probe, nothing a dashboard shows',
  '/api/hosting': 'how this installation is exposed, not data',
  '/api/dashboards/{name}': "another dashboard's content, which a frame never needs",
};

/** Names a frame's code may not use, with the `PATTY` call that does the same job inside a frame. */
export type FrameApiRule = { api: string; pattern: RegExp; replacement: string };

const FRAME_READ_CALL = 'PATTY.get(path, query)';
const FRAME_CHANGE_CALL = 'PATTY.onChange(fn)';
const FRAME_STORAGE_CALL = 'PATTY.storage.get(key) / PATTY.storage.set(key, value)';
const FRAME_NAVIGATION_CALL = 'PATTY.navigate(dashboard, query) / PATTY.setQuery(query)';

export const FRAME_API_RULES: readonly FrameApiRule[] = [
  { api: 'fetch', pattern: /\bfetch\s*\(/, replacement: FRAME_READ_CALL },
  { api: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/, replacement: FRAME_READ_CALL },
  { api: 'EventSource', pattern: /\bEventSource\b/, replacement: FRAME_CHANGE_CALL },
  { api: 'WebSocket', pattern: /\bWebSocket\b/, replacement: FRAME_CHANGE_CALL },
  { api: 'sessionStorage', pattern: /\bsessionStorage\b/, replacement: FRAME_STORAGE_CALL },
  { api: 'localStorage', pattern: /\blocalStorage\b/, replacement: FRAME_STORAGE_CALL },
  { api: 'document.cookie', pattern: /\bdocument\s*\.\s*cookie\b/, replacement: FRAME_STORAGE_CALL },
  { api: 'parent', pattern: /(?<![\w$.-])(?:window\s*\.\s*)?parent\s*[.[]/, replacement: FRAME_NAVIGATION_CALL },
  { api: 'top', pattern: /(?<![\w$.-])(?:window\s*\.\s*)?top\s*[.[]/, replacement: FRAME_NAVIGATION_CALL },
];

export const frameApiIssue = (rule: FrameApiRule): string =>
  `the dashboard runs in a sandboxed frame, where ${rule.api} is blocked: use ${rule.replacement} instead`;

export const FRAME_THEME = 'dark';

/** What the frame page tells a dashboard's code before its first line runs: settings only, never a record. */
export const FrameInitSchema = z.object({
  protocol: z.literal(BRIDGE_PROTOCOL_VERSION),
  dashboard: z.string(),
  locale: Locale,
  baseCurrency: CurrencyCode,
  currencies: z.array(CurrencySchema.pick({ code: true, symbol: true, decimals: true })),
  theme: z.literal(FRAME_THEME),
});
export type FrameInit = z.infer<typeof FrameInitSchema>;

/** An inline dashboard, ready to be served in its frame page. */
export type DashboardFrame = { html: string; init: FrameInit };
