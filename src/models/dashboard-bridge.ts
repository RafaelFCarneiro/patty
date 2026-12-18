import * as R from 'remeda';
import { z } from 'zod';
import { Locale } from './locale.js';
import { CurrencyCode, CurrencySchema, type Currency } from './money.js';

/** The version of the message contract between the shell and a dashboard's frame (`ui/patty-core.js` repeats it). */
export const BRIDGE_PROTOCOL_VERSION = 1;

export const FRAME_STORAGE_CAP_BYTES = 64 * 1024;

export const READ_ROUTE_METHOD = 'GET';

export type ReadRoute = { method: typeof READ_ROUTE_METHOD; path: string };

const readOf = (path: string): ReadRoute => ({ method: READ_ROUTE_METHOD, path });

/** The sentence every surface uses to tell an agent how a dashboard gets its data. */
export const READ_WITH_PATTY_GET = 'read data with PATTY.get';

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

export const EXCLUDED_READS: Readonly<Record<string, string>> = {
  '/api/health': 'a liveness probe, nothing a dashboard shows',
  '/api/hosting': 'how this installation is exposed, not data',
  '/api/dashboards/{name}': "another dashboard's content, which a frame never needs",
};

export type FrameApiRule = { api: string; pattern: RegExp; replacement: string };

const FRAME_READ_CALL = 'PATTY.get(path, query)';
const FRAME_CHANGE_CALL = 'PATTY.onChange(fn)';
const FRAME_STORAGE_CALL = 'PATTY.storage.get(key) / PATTY.storage.set(key, value)';
const FRAME_NAVIGATION_CALL = 'PATTY.navigate(dashboard, query) / PATTY.setQuery(query)';

// `top` and `parent` are also ordinary names in a dashboard (`const top = rows.slice(0, 5)`): only a global reference
// (`window.top`) or a bare one used for what only a window has (`top.location`) names the frame's parent window.
const WINDOW_MEMBERS = 'location|document|postMessage|frames|window|opener';
const QUOTED = (alternatives: string): string => `\\[\\s*['"\`](?:${alternatives})['"\`]\\s*\\]`;
const frameEscape = (name: string): RegExp =>
  new RegExp(
    [
      `\\b(?:window|self|globalThis)\\s*(?:\\.\\s*${name}\\b|${QUOTED(name)})`,
      `(?<![\\w$.-])${name}\\s*(?:\\.\\s*(?:${WINDOW_MEMBERS})\\b|${QUOTED(WINDOW_MEMBERS)})`,
    ].join('|'),
  );

export const FRAME_API_RULES: readonly FrameApiRule[] = [
  { api: 'fetch', pattern: /\bfetch\s*\(/, replacement: FRAME_READ_CALL },
  { api: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/, replacement: FRAME_READ_CALL },
  { api: 'EventSource', pattern: /\bEventSource\b/, replacement: FRAME_CHANGE_CALL },
  { api: 'WebSocket', pattern: /\bWebSocket\b/, replacement: FRAME_CHANGE_CALL },
  { api: 'sessionStorage', pattern: /\bsessionStorage\b/, replacement: FRAME_STORAGE_CALL },
  { api: 'localStorage', pattern: /\blocalStorage\b/, replacement: FRAME_STORAGE_CALL },
  { api: 'document.cookie', pattern: /\bdocument\s*\.\s*cookie\b/, replacement: FRAME_STORAGE_CALL },
  { api: 'parent', pattern: frameEscape('parent'), replacement: FRAME_NAVIGATION_CALL },
  { api: 'top', pattern: frameEscape('top'), replacement: FRAME_NAVIGATION_CALL },
];

export const frameApiIssue = (rule: FrameApiRule): string =>
  `the dashboard runs in a sandboxed frame, where ${rule.api} is blocked: use ${rule.replacement} instead`;

export const FRAME_THEME = 'dark';

export const FRAME_SANDBOX_TOKENS = 'allow-scripts';

export const FRAME_CURRENCY_FIELDS = ['code', 'symbol', 'decimals'] as const;

/** What the frame page tells a dashboard's code before its first line runs: settings only, never a record. */
export const FrameInitSchema = z.strictObject({
  protocol: z.literal(BRIDGE_PROTOCOL_VERSION),
  dashboard: z.string(),
  locale: Locale,
  baseCurrency: CurrencyCode,
  currencies: z.array(z.strictObject(R.pick(CurrencySchema.shape, FRAME_CURRENCY_FIELDS))),
  theme: z.literal(FRAME_THEME),
});
export type FrameInit = z.infer<typeof FrameInitSchema>;

export type FrameInitFacts = Pick<FrameInit, 'dashboard' | 'locale' | 'baseCurrency'> & {
  currencies: readonly Currency[];
};

export type DashboardFrame = { html: string; init: FrameInit };
