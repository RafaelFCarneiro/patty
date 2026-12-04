import { describe, expect, it } from 'vitest';
import { ASSET_PRICE_ENTITY_TAG } from '../../../src/models/investment/asset.js';
import { CURRENCY_RATE_ENTITY_TAG } from '../../../src/models/currency-rate.js';
import { INVESTMENT_EVENT_ENTITY_TAG } from '../../../src/models/investment/core.js';
import { USER_SETTINGS_ENTITY_TAG } from '../../../src/models/locale.js';
import { loadFragment } from './fragment-sandbox.js';

// ui/dashboards/overview.html is a plain browser-global fragment script (no build step, no module system), so its
// private functions are reached through the fragment sandbox, which runs the real file next to the real ui/money.js.
// `fetch` answers nothing unless a test gives it an answer, so the page's own load stays dormant while a test
// drives renderNetWorth() directly through the page's scope.
const ACCOUNTS_PATH = '/api/accounts';
const BALANCES_PATH = '/api/accounts/balances';

const loadOverviewSandbox = (locale?: string) => {
  const fragment = loadFragment('overview', { locale });
  // Deterministic stub, overriding the real formatMoney of ui/money.js — assertions below match literal strings
  // and shouldn't depend on Intl locale data.
  fragment.sandbox.formatMoney = (value: number, currency: string) => `${currency} ${value}`;
  return fragment;
};

const jsonResponse = (body: unknown) => Promise.resolve({ ok: true, json: async () => body });

// Routes every fetch() target loadDashboardData() issues to an empty-but-valid response, except
// /api/accounts/balances, which rejects — simulating a real network failure on that one request rather than directly
// assigning consolidatedNetWorth = null the way the renderNetWorth-only tests below do.
const balancesFailureFetch = (url: string): Promise<unknown> => {
  if (url.startsWith(BALANCES_PATH)) return Promise.reject(new Error('simulated network failure'));
  return jsonResponse([]);
};

// Counts the requests the page makes to /api/accounts: one per dashboard load.
const countingFetch = () => {
  const loads = { count: 0 };
  const fetch = (url: string) => {
    if (url === ACCOUNTS_PATH) loads.count += 1;
    return jsonResponse([]);
  };
  return { loads, fetch };
};

describe("overview.html's boot sequencing", () => {
  it('registers the live-update hook and loads the dashboard as soon as the fragment runs', () => {
    const { sandbox, scope } = loadFragment('overview');
    expect(typeof sandbox.onAppDataChanged).toBe('function');
    expect(scope.latestLoad).toBe(1);
  });

  it('wires the month/year filter at load, so a change reloads the dashboard', () => {
    const { document, scope } = loadFragment('overview');
    const before = scope.latestLoad;

    document.getElementById('month-select').fireEvent('change');
    document.getElementById('year-select').fireEvent('change');

    expect(scope.latestLoad).toBe(before + 2);
  });

  it('asks nothing of /api/status: the language is the shell’s', () => {
    const requested: string[] = [];
    const { sandbox } = loadFragment('overview');
    sandbox.fetch = (url: string) => (requested.push(url), new Promise(() => {}));
    sandbox.onAppDataChanged(['transaction']);
    expect(requested).not.toContain('/api/status');
  });
});

describe('the live-update listener of overview.html', () => {
  // Delivered the moment the fragment has loaded: the shell opens its event stream right after the script runs.
  const deliveredAtLoad = (entities: string[]) => {
    const fragment = loadFragment('overview');
    const { loads, fetch } = countingFetch();
    fragment.sandbox.fetch = fetch;
    fragment.sandbox.onAppDataChanged(entities);
    return loads.count;
  };

  it.each(loadFragment('overview').scope.ENTITY_TAGS as string[])(
    'refetches on a %s change delivered right after the page loads',
    (tag) => {
      expect(deliveredAtLoad([tag])).toBe(1);
    },
  );

  it('listens for every tag the net-worth badge depends on', () => {
    expect(loadFragment('overview').scope.ENTITY_TAGS).toEqual(
      expect.arrayContaining([
        CURRENCY_RATE_ENTITY_TAG,
        USER_SETTINGS_ENTITY_TAG,
        ASSET_PRICE_ENTITY_TAG,
        INVESTMENT_EVENT_ENTITY_TAG,
      ]),
    );
  });

  it('ignores entity tags the net-worth badge does not depend on', () => {
    expect(deliveredAtLoad(['budget'])).toBe(0);
  });

  it('lets only the latest of two overlapping loads write into the page', async () => {
    const { sandbox, scope, document } = loadFragment('overview');
    const answers = [
      new Promise((resolve) => setTimeout(() => resolve({ ok: true, json: async () => [] }), 20)),
      jsonResponse([]),
    ];
    let calls = 0;
    sandbox.fetch = (url: string) =>
      url === ACCOUNTS_PATH ? (answers[calls++] as Promise<unknown>) : jsonResponse([]);
    let rendered = 0;
    document.getElementById('kpi-income-val').textContent = '';
    Object.defineProperty(document.getElementById('kpi-income-val'), 'textContent', {
      get: () => '',
      set: () => void (rendered += 1),
    });
    const first = scope.loadDashboardData();
    const second = scope.loadDashboardData();
    await Promise.all([first, second]);
    expect(rendered).toBe(1);
  });
});

describe('renderNetWorth (ui/dashboards/overview.html)', () => {
  it('renders the converted total with no excluded note when every account converted', () => {
    const { scope, document } = loadOverviewSandbox();
    scope.consolidatedNetWorth = { baseCurrency: 'BRL', total: 1234.56, excluded: [] };
    scope.renderNetWorth();

    const el = document.getElementById('net-worth-summary');
    expect(el.style.display).toBe('block');
    expect(el.innerHTML).toContain('BRL 1234.56');
    expect(el.innerHTML).toContain('Net worth (home currency)');
    expect(el.innerHTML).not.toContain('nw-excluded');
  });

  it('surfaces the excluded-account count instead of silently omitting unconverted accounts', () => {
    const { scope, document } = loadOverviewSandbox();
    scope.consolidatedNetWorth = { baseCurrency: 'BRL', total: 500, excluded: ['acc-1', 'acc-2'] };
    scope.renderNetWorth();

    const el = document.getElementById('net-worth-summary');
    expect(el.innerHTML).toContain('nw-excluded');
    expect(el.innerHTML).toContain('2 account(s) excluded (no rate)');
  });

  it('shows the "n.a." fallback — never a fabricated total — when consolidatedNetWorth is absent', () => {
    const { scope, document } = loadOverviewSandbox();
    scope.consolidatedNetWorth = null;
    scope.renderNetWorth();

    const el = document.getElementById('net-worth-summary');
    expect(el.style.display).toBe('block');
    expect(el.innerHTML).toContain('nw-total na');
    expect(el.innerHTML).toContain('—');
    expect(el.innerHTML).not.toMatch(/BRL|USD|R\$|\$/);
  });

  it.each([
    ['pt-BR', 'Patrimônio Líquido (moeda base)', '1 conta(s) excluída(s) (sem cotação)'],
    ['es', 'Patrimonio Neto (moneda base)', '1 cuenta(s) excluida(s) (sin cotización)'],
  ])('translates the label and excluded note in %s', (locale, label, excluded) => {
    const { scope, document } = loadOverviewSandbox(locale);
    scope.consolidatedNetWorth = { baseCurrency: 'BRL', total: 100, excluded: ['acc-1'] };
    scope.renderNetWorth();

    const el = document.getElementById('net-worth-summary');
    expect(el.innerHTML).toContain(label);
    expect(el.innerHTML).toContain(excluded);
  });

  it('reaches the "n.a." fallback through a real balances-fetch failure, not just a directly-set null', async () => {
    // Unlike the case above (which sets consolidatedNetWorth = null and calls renderNetWorth() directly), this
    // drives loadDashboardData() itself with /api/accounts/balances rejecting — exercising the actual
    // catch(err => ({ balances: [], consolidatedNetWorth: null })) fallback in the fetch chain, so a regression
    // there (wrong shape, a total left over from a previous successful load, ...) would be caught.
    const { sandbox, scope, document } = loadOverviewSandbox();
    sandbox.fetch = balancesFailureFetch;

    await scope.loadDashboardData();

    const el = document.getElementById('net-worth-summary');
    expect(el.style.display).toBe('block');
    expect(el.innerHTML).toContain('nw-total na');
    expect(el.innerHTML).toContain('—');
  });
});
