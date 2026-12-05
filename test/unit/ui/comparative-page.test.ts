import { describe, expect, it } from 'vitest';
import { ACCOUNT_ENTITY_TAG } from '../../../src/models/account.js';
import { CATEGORY_ENTITY_TAG } from '../../../src/models/category.js';
import { USER_SETTINGS_ENTITY_TAG } from '../../../src/models/locale.js';
import { TRANSACTION_ENTITY_TAG } from '../../../src/models/transaction.js';
import { PATH } from './api-contract.js';
import { LANGUAGES, loadPage, later, fill, tableOf, type Fragment } from './fragment-sandbox.js';
import { apiOfEntries, apiOfPages, view, type View } from './transactions-fixtures.js';

// ui/dashboards/comparative.html against the API: what it asks for, what it reads of each answer, and how it words
// every figure and label in each language.

const MONTH = 7;
const YEAR = 2026;
const RENT_DAY = '2026-07-05';
const entry = (overrides: Record<string, unknown> = {}) =>
  view({ categoryId: 'cat-rent', categoryName: 'Rent', currency: 'USD', date: RENT_DAY, ...overrides });
const income = (overrides: Record<string, unknown> = {}) =>
  entry({
    id: 'tx-in',
    type: 'income',
    description: 'Salary',
    categoryId: 'cat-pay',
    categoryName: 'Pay',
    amount: 1000,
    ...overrides,
  });

type Api = ReturnType<typeof apiOfEntries>;

const loaded = async (tag: string, items: View[], api: Api = apiOfEntries(items)) => {
  const { fragment } = loadPage('comparative', tag, api);
  fragment.scope.selectedMonth = MONTH;
  fragment.scope.selectedYear = YEAR;
  await fragment.scope.loadDashboardData();
  return { fragment, api };
};

const textOf = (fragment: Fragment, id: string): string => fragment.document.getElementById(id).textContent;
const htmlOf = (fragment: Fragment, id: string): string => fragment.document.getElementById(id).innerHTML;

const money = (tag: string, amount: number, currency: string) =>
  new Intl.NumberFormat(tag, { style: 'currency', currency }).format(amount);
const dayMonth = (tag: string, day: string) =>
  new Intl.DateTimeFormat(tag, { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(day));
const percent = (tag: string, ratio: number) =>
  new Intl.NumberFormat(tag, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(ratio);
const monthName = (tag: string, month: number) => {
  const name = new Intl.DateTimeFormat(tag, { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, month - 1, 1)),
  );
  return name.charAt(0).toUpperCase() + name.slice(1);
};

type ChartConfig = {
  type: string;
  data: { labels: string[]; datasets: { label?: string; data: number[] }[] };
  options: {
    plugins: { tooltip: { callbacks: { label: (ctx: unknown) => string } } };
    scales?: { y: { ticks: { callback: (value: number) => string } } };
  };
};
const chartsOf = (fragment: Fragment) => fragment.charts as unknown as ChartConfig[];

const salaryAndRent = () => [
  income(),
  entry({ id: 'tx-rent', amount: 400 }),
  entry({ id: 'tx-late', status: 'pending', amount: 100 }),
];

describe('comparative.html talks to the API in its real shapes', () => {
  it('asks for the month with the sort the route takes, walks the pages, reads schema fields only', async () => {
    const api = apiOfPages([income()], [entry({ id: 'tx-rent', amount: 400 })]);
    const { fragment } = await loaded('en-US', [], api);

    expect(api.sent.map((request) => request.url)).toEqual([
      '/api/transactions?month=7&year=2026&sort=date&dir=desc',
      '/api/transactions?month=7&year=2026&sort=date&dir=desc&cursor=page-2',
    ]);
    expect(textOf(fragment, 'kpi-income-val')).toBe(money('en-US', 1000, 'USD'));
    expect(textOf(fragment, 'kpi-expense-val')).toBe(money('en-US', 400, 'USD'));
    expect(api.violations()).toEqual([]);
  });

  it('calls no other route: the categories it once fetched were never read', async () => {
    const { api } = await loaded('en-US', salaryAndRent());
    expect(api.sent.every((request) => request.url.startsWith(PATH.transactions))).toBe(true);
  });

  it('keeps an entry without a category in one group labelled in the page language', async () => {
    const { fragment } = await loaded('pt-BR', [entry({ categoryId: undefined, categoryName: undefined, amount: 30 })]);
    expect(htmlOf(fragment, 'expense-categories-list')).toContain(tableOf(fragment, 'pt').category_none);
  });
});

describe.each(LANGUAGES)('comparative.html in %s', (tag, key) => {
  it('writes the month names in the language, from the shell date formatter', () => {
    const { fragment } = loadPage('comparative', tag, apiOfEntries([]));
    const options = Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1), textContent: '' }));
    fragment.document.getElementById('month-select').options = options;
    fragment.reload();
    expect(options.map((option) => option.textContent)).toEqual(options.map((_, index) => monthName(tag, index + 1)));
  });

  it('formats every total of the month as an amount of its language', async () => {
    const { fragment } = await loaded(tag, salaryAndRent());
    expect(textOf(fragment, 'kpi-income-val')).toBe(money(tag, 1000, 'USD'));
    expect(textOf(fragment, 'kpi-expense-val')).toBe(money(tag, 500, 'USD'));
    expect(textOf(fragment, 'kpi-expense-eff')).toBe(money(tag, 400, 'USD'));
    expect(textOf(fragment, 'kpi-expense-pend')).toBe(money(tag, 100, 'USD'));
    expect(textOf(fragment, 'kpi-balance-val')).toBe(money(tag, 500, 'USD'));
    expect(textOf(fragment, 'expense-categories-total')).toBe(money(tag, 500, 'USD'));
  });

  it('words a category row with its own labels, date, percentage and amounts', async () => {
    const { fragment } = await loaded(tag, salaryAndRent());
    const table = tableOf(fragment, key);
    const html = htmlOf(fragment, 'expense-categories-list');
    expect(html).toContain(`${table.label_effective} <strong>${money(tag, 400, 'USD')}</strong>`);
    expect(html).toContain(`${table.label_pending} <strong>${money(tag, 100, 'USD')}</strong>`);
    expect(html).toContain(percent(tag, 1));
    expect(html).toContain(`<td>${dayMonth(tag, RENT_DAY)}</td>`);
    [table.col_date, table.col_description, table.col_account, table.col_status, table.col_value].forEach((heading) =>
      expect(html).toContain(`>${heading}</th>`),
    );
    expect(html).toContain(`title="${table.status_effective}"`);
    expect(html).toContain(`title="${table.status_pending}"`);
  });

  it('draws the charts with the language labels, and formats tooltip and axis values as amounts', async () => {
    const { fragment } = await loaded(tag, salaryAndRent());
    const table = tableOf(fragment, key);
    const [bar, incomeDonut, expenseDonut] = chartsOf(fragment);
    expect(bar?.data.labels).toEqual([table.legend_income, table.legend_expense]);
    expect(bar?.data.datasets.map((dataset) => dataset.label)).toEqual([table.status_effective, table.status_pending]);
    expect(bar?.options.plugins.tooltip.callbacks.label({ dataset: { label: 'x' }, raw: 400 })).toBe(
      `x: ${money(tag, 400, 'USD')}`,
    );
    expect(bar?.options.scales?.y.ticks.callback(500)).toBe(money(tag, 500, 'USD'));
    expect(incomeDonut?.data.labels).toEqual(['Pay']);
    expect(expenseDonut?.options.plugins.tooltip.callbacks.label({ label: 'Rent', raw: 500 })).toBe(
      `Rent: ${money(tag, 500, 'USD')}`,
    );
  });

  it('says there is nothing to list or draw in an empty month, in the language', async () => {
    const drawn: string[] = [];
    const { fragment } = loadPage('comparative', tag, apiOfEntries([]));
    ['incomePieChart', 'expensePieChart'].forEach((id) => {
      fragment.document.getElementById(id).getContext = () => ({
        clearRect() {},
        fillText: (message: string) => drawn.push(message),
      });
    });
    fragment.scope.selectedMonth = MONTH;
    fragment.scope.selectedYear = YEAR;
    await fragment.scope.loadDashboardData();
    const table = tableOf(fragment, key);
    expect(htmlOf(fragment, 'income-categories-list')).toContain(table.empty_income);
    expect(htmlOf(fragment, 'expense-categories-list')).toContain(table.empty_expense);
    expect(drawn).toEqual([table.chart_empty, table.chart_empty]);
    expect(textOf(fragment, 'kpi-income-val')).toBe(money(tag, 0, fragment.sandbox.PATTY.baseCurrency));
  });
});

describe('comparative.html keeps every currency apart', () => {
  const mixed = () => [
    income({ currency: 'BRL', amount: 1000 }),
    income({ id: 'tx-usd', currency: 'USD', amount: 50 }),
    entry({ id: 'tx-brl-out', currency: 'BRL', amount: 300 }),
    entry({ id: 'tx-usd-out', currency: 'USD', amount: 20, status: 'pending' }),
  ];

  it.each(LANGUAGES)('renders one total per currency in %s, converting and summing nothing', async (tag) => {
    const { fragment } = await loaded(tag, mixed());
    const brl = (amount: number) => money(tag, amount, 'BRL');
    const usd = (amount: number) => money(tag, amount, 'USD');
    expect(textOf(fragment, 'kpi-income-val')).toBe(`${brl(1000)} / ${usd(50)}`);
    expect(textOf(fragment, 'kpi-expense-val')).toBe(`${brl(300)} / ${usd(20)}`);
    expect(textOf(fragment, 'kpi-expense-pend')).toBe(usd(20));
    expect(textOf(fragment, 'kpi-balance-val')).toBe(`${brl(700)} / ${usd(30)}`);
    expect(textOf(fragment, 'income-categories-total')).toBe(`${brl(1000)} / ${usd(50)}`);
    expect(htmlOf(fragment, 'expense-categories-list')).toContain(`${brl(300)} / ${usd(20)}`);
  });

  it('draws one currency in the charts and says so, naming it, in the language', async () => {
    const { fragment } = await loaded('pt-BR', mixed());
    const [bar] = chartsOf(fragment);
    expect(bar?.data.datasets[0]?.data).toEqual([1000, 300]);
    expect(fragment.document.getElementById('chart-currency-note').hidden).toBe(false);
    expect(textOf(fragment, 'chart-currency-note')).toBe(
      fill(tableOf(fragment, 'pt').chart_currency_note as string, { currency: 'BRL' }),
    );
  });

  it('says nothing about the charts when the month has a single currency', async () => {
    const { fragment } = await loaded('en-US', salaryAndRent());
    expect(fragment.document.getElementById('chart-currency-note').hidden).toBe(true);
  });

  it('draws the base currency when the month has it, and colors the balance from that currency only', async () => {
    const items = [
      income({ currency: 'BRL', amount: 1000 }),
      income({ id: 'tx-usd', amount: 50 }),
      entry({ id: 'tx-usd-out', amount: 200 }),
    ];
    const { fragment } = loadPage('comparative', 'en-US', apiOfEntries(items));
    fragment.sandbox.BASE_CURRENCY = 'USD';
    fragment.scope.selectedMonth = MONTH;
    fragment.scope.selectedYear = YEAR;
    await fragment.scope.loadDashboardData();
    expect(chartsOf(fragment)[0]?.data.datasets[0]?.data).toEqual([50, 200]);
    expect(textOf(fragment, 'chart-currency-note')).toBe(
      fill(tableOf(fragment, 'en').chart_currency_note as string, { currency: 'USD' }),
    );
    expect(fragment.document.getElementById('kpi-balance-val').style.color).toBe('var(--expense-color)');
  });

  it('computes a row percentage against the month total of its own currency', async () => {
    const { fragment } = await loaded('en-US', [
      entry({ currency: 'BRL', amount: 25 }),
      entry({ id: 'tx-other', categoryId: 'cat-other', categoryName: 'Other', currency: 'BRL', amount: 75 }),
      entry({ id: 'tx-usd', categoryId: 'cat-travel', categoryName: 'Travel', currency: 'USD', amount: 500 }),
    ]);
    const html = htmlOf(fragment, 'expense-categories-list');
    expect(html).toContain(percent('en-US', 0.25));
    expect(html).toContain(percent('en-US', 0.75));
    expect(html).toContain(percent('en-US', 1));
  });
});

describe('comparative.html groups what the month holds', () => {
  it('leaves transfers out of every figure', async () => {
    const { fragment } = await loaded('en-US', [
      income({ amount: 100 }),
      entry({ id: 'tx-move', type: 'transfer', amount: 999999 }),
    ]);
    expect(textOf(fragment, 'kpi-income-val')).toBe(money('en-US', 100, 'USD'));
    expect(textOf(fragment, 'kpi-expense-val')).toBe(money('en-US', 0, fragment.sandbox.PATTY.baseCurrency));
  });

  it('gives a category of kind both one row for its income and another for its expenses', async () => {
    const both = { categoryId: 'cat-both', categoryName: 'Refunds' };
    const { fragment } = await loaded('en-US', [
      income({ ...both, amount: 40 }),
      entry({ ...both, id: 'tx-out', amount: 15 }),
    ]);
    expect(htmlOf(fragment, 'income-categories-list')).toContain(money('en-US', 40, 'USD'));
    expect(htmlOf(fragment, 'income-categories-list')).not.toContain(money('en-US', 55, 'USD'));
    expect(htmlOf(fragment, 'expense-categories-list')).toContain(money('en-US', 15, 'USD'));
  });

  it('sorts the rows of a list by what they add up to, pending and settled together', async () => {
    const { fragment } = await loaded('en-US', [
      entry({ id: 'tx-a', categoryId: 'cat-a', categoryName: 'Small', amount: 10 }),
      entry({ id: 'tx-b', categoryId: 'cat-b', categoryName: 'Large', amount: 20, status: 'pending' }),
      entry({ id: 'tx-c', categoryId: 'cat-b', categoryName: 'Large', amount: 20 }),
    ]);
    const html = htmlOf(fragment, 'expense-categories-list');
    expect(html.indexOf('Large')).toBeLessThan(html.indexOf('Small'));
  });

  it('escapes what the entries say before it reaches the page', async () => {
    const { fragment } = await loaded('en-US', [
      entry({ description: '<img src=x onerror=alert(1)>', categoryName: '<b>Rent</b>' }),
    ]);
    const html = htmlOf(fragment, 'expense-categories-list');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;b&gt;Rent&lt;/b&gt;');
    expect(html).not.toContain('<img');
  });
});

describe('comparative.html filters', () => {
  it.each(LANGUAGES)('reloads the chosen month and year and renders them in %s', async (tag) => {
    const api = apiOfEntries([entry({ amount: 70 })]);
    const { fragment } = loadPage('comparative', tag, api);
    fragment.document.getElementById('month-select').value = '3';
    fragment.document.getElementById('year-select').value = '2025';
    fragment.document.getElementById('month-select').fireEvent('change');
    await later(20);
    expect(api.sent.at(-1)?.url).toBe('/api/transactions?month=3&year=2025&sort=date&dir=desc');
    expect(textOf(fragment, 'kpi-expense-val')).toBe(money(tag, 70, 'USD'));
    expect(api.violations()).toEqual([]);
  });

  it('keeps the answer of the filter chosen last when an older one answers after it', async () => {
    const { fragment } = loadPage('comparative', 'en-US', apiOfEntries([]));
    const answers: Record<string, { items: View[] }> = {
      '3': { items: [entry({ amount: 11 })] },
      '4': { items: [entry({ amount: 22 })] },
    };
    fragment.sandbox.fetch = (url: string) => {
      const month = new URLSearchParams(url.split('?')[1]).get('month') as string;
      return later(month === '3' ? 40 : 5).then(() => ({ ok: true, json: () => Promise.resolve(answers[month]) }));
    };
    fragment.document.getElementById('month-select').value = '3';
    fragment.document.getElementById('month-select').fireEvent('change');
    fragment.document.getElementById('month-select').value = '4';
    fragment.document.getElementById('month-select').fireEvent('change');
    await later(80);
    expect(textOf(fragment, 'kpi-expense-val')).toBe(money('en-US', 22, 'USD'));
  });

  it('writes nothing, and shows nothing, for a load that answers after the dashboard was replaced', async () => {
    const { fragment } = loadPage('comparative', 'en-US', apiOfEntries([]));
    fragment.sandbox.fetch = () =>
      later(20).then(() => ({ ok: true, json: () => Promise.resolve({ items: [entry({ amount: 5 })] }) }));
    fragment.document.getElementById('kpi-expense-val').textContent = 'replacement';
    const pending = fragment.scope.loadDashboardData();
    fragment.supersede();
    await pending;
    expect(textOf(fragment, 'kpi-expense-val')).toBe('replacement');
    expect(fragment.charts).toEqual([]);
  });
});

describe('comparative.html live update', () => {
  const requestsAfter = async (tags: string[]) => {
    const { fragment, api } = await loaded('en-US', salaryAndRent());
    const before = api.sent.length;
    fragment.sandbox.onAppDataChanged(tags);
    await later(20);
    return api.sent.length - before;
  };

  it.each([TRANSACTION_ENTITY_TAG, CATEGORY_ENTITY_TAG, ACCOUNT_ENTITY_TAG, USER_SETTINGS_ENTITY_TAG])(
    'reloads the month once on a %s change',
    async (tag) => {
      expect(await requestsAfter([tag])).toBe(1);
    },
  );

  it('ignores a change of something the page does not show', async () => {
    expect(await requestsAfter(['budget'])).toBe(0);
  });

  it('registers the hook with the page object, before anything is loaded', () => {
    const { fragment } = loadPage('comparative', 'en-US', apiOfEntries([]));
    expect(typeof fragment.sandbox.onAppDataChanged).toBe('function');
    expect(Object.keys(fragment.sandbox.comparativePage).sort()).toEqual(['handleCategoryKey', 'toggleCategory']);
  });
});

type Listener = (event: unknown) => void;

describe('comparative.html document listeners', () => {
  it('registers one per load and removes the one of a replaced page on its first event', () => {
    const { fragment } = loadPage('comparative', 'en-US', apiOfEntries([]));
    const listeners: { type: string; listener: Listener }[] = [];
    fragment.document.addEventListener = (type: string, listener: Listener) => void listeners.push({ type, listener });
    fragment.document.removeEventListener = (type: string, listener: Listener) =>
      void listeners.splice(
        listeners.findIndex((entry) => entry.type === type && entry.listener === listener),
        1,
      );
    fragment.reload();
    fragment.reload();
    expect(listeners.map((entry) => entry.type)).toEqual(['click', 'click']);

    fragment.supersede();
    [...listeners].forEach((entry) => entry.listener({ target: {} }));
    expect(listeners).toHaveLength(0);
  });
});

// A category row as the page builds it: a header that finds its row, and rows that find their list.
const accordion = () => {
  const open = new Set<number>();
  const attributes: string[] = [];
  const rows: { row: Record<string, unknown>; header: unknown }[] = [0, 1].map((id) => {
    const header = {
      setAttribute: (_name: string, value: string) => void attributes.push(`${id}:${value}`),
      closest: () => row,
    };
    const row: Record<string, unknown> = {
      classList: {
        contains: () => open.has(id),
        toggle: (_name: string, on: boolean) => void (on ? open.add(id) : open.delete(id)),
      },
      querySelector: () => header,
      closest: () => ({ querySelectorAll: () => rows.filter((_, index) => open.has(index)).map((each) => each.row) }),
    };
    return { row, header };
  });
  return { rows, open, attributes };
};

describe('comparative.html category rows', () => {
  const page = () => loadPage('comparative', 'en-US', apiOfEntries([])).fragment.sandbox.comparativePage;

  it('opens one row of a list at a time and closes the open one when it is clicked again', () => {
    const { rows, open, attributes } = accordion();
    page().toggleCategory(rows[0]?.header);
    expect([...open]).toEqual([0]);
    page().toggleCategory(rows[1]?.header);
    expect([...open]).toEqual([1]);
    page().toggleCategory(rows[1]?.header);
    expect([...open]).toEqual([]);
    expect(attributes).toEqual(['0:true', '0:false', '1:true', '1:false', '1:false']);
  });

  it('opens a row from the keyboard with Enter or Space, and ignores other keys', () => {
    const { rows, open } = accordion();
    const press = (key: string) => page().handleCategoryKey({ key, preventDefault() {} }, rows[0]?.header);
    press('Tab');
    expect([...open]).toEqual([]);
    press('Enter');
    expect([...open]).toEqual([0]);
    press(' ');
    expect([...open]).toEqual([]);
  });

  it('wires its handlers through its page object, with data from the row it was called on', async () => {
    const { fragment } = await loaded('en-US', salaryAndRent());
    expect(htmlOf(fragment, 'expense-categories-list')).toContain('onclick="comparativePage.toggleCategory(this)"');
    expect(htmlOf(fragment, 'expense-categories-list')).toContain(
      'onkeydown="comparativePage.handleCategoryKey(event, this)"',
    );
  });
});

describe('comparative.html without Chart.js', () => {
  it('keeps the figures and lists, and raises no load error, when the chart library is missing or throws', async () => {
    for (const chart of [
      undefined,
      class {
        constructor() {
          throw new Error('boom');
        }
      },
    ]) {
      const { fragment } = loadPage('comparative', 'en-US', apiOfEntries(salaryAndRent()));
      fragment.sandbox.Chart = chart;
      fragment.scope.selectedMonth = MONTH;
      fragment.scope.selectedYear = YEAR;
      await fragment.scope.loadDashboardData();
      expect(textOf(fragment, 'kpi-income-val')).toBe(money('en-US', 1000, 'USD'));
      expect(htmlOf(fragment, 'expense-categories-list')).toContain('Rent');
      expect(fragment.toasts).toEqual([]);
    }
  });
});

describe('comparative.html load failure', () => {
  const failing = (answer: (url: string) => Promise<unknown>) => {
    const { fragment } = loadPage('comparative', 'en-US', apiOfEntries([]));
    fragment.sandbox.fetch = answer;
    return fragment;
  };
  const refused = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });

  it.each(LANGUAGES)('says so in %s, in both lists and in a toast', async (tag, key) => {
    const { fragment } = loadPage('comparative', tag, apiOfEntries([]));
    fragment.sandbox.fetch = refused;
    await fragment.scope.loadDashboardData();
    const message = tableOf(fragment, key).toast_load_error;
    expect(htmlOf(fragment, 'income-categories-list')).toContain(message);
    expect(htmlOf(fragment, 'expense-categories-list')).toContain(message);
    expect(fragment.toasts.map((toast) => toast.message)).toEqual([message]);
  });

  const KPIS = [
    'kpi-income-val',
    'kpi-income-eff',
    'kpi-income-pend',
    'kpi-expense-val',
    'kpi-expense-eff',
    'kpi-expense-pend',
    'kpi-balance-val',
    'income-categories-total',
    'expense-categories-total',
  ];
  const expectNothingButTheError = (fragment: Fragment) => {
    const dash = fragment.sandbox.PATTY.formatNumber(null);
    expect(dash).toBe('—');
    expect(KPIS.map((id) => textOf(fragment, id))).toEqual(KPIS.map(() => dash));
    expect(fragment.liveCharts()).toEqual([]);
    expect(fragment.document.getElementById('chart-currency-note').hidden).toBe(true);
    const message = tableOf(fragment, 'en').toast_load_error;
    ['income-categories-list', 'expense-categories-list'].forEach((id) => {
      expect(htmlOf(fragment, id)).toContain(message);
      expect(htmlOf(fragment, id)).not.toContain('Rent');
    });
    expect(fragment.toasts.map((toast) => toast.message)).toEqual([message]);
  };

  it('shows a dash for every figure, no chart and the error, with one toast, when the second page fails', async () => {
    const fragment = failing((url) =>
      url.includes('cursor=')
        ? refused()
        : Promise.resolve({ ok: true, json: () => Promise.resolve({ items: [income()], nextCursor: 'page-2' }) }),
    );
    await fragment.scope.loadDashboardData();
    expectNothingButTheError(fragment);
  });

  it('leaves none of the figures of an earlier load when a later one fails', async () => {
    const { fragment } = await loaded('en-US', salaryAndRent());
    expect(fragment.liveCharts().length).toBeGreaterThan(0);
    expect(textOf(fragment, 'kpi-income-val')).toBe(money('en-US', 1000, 'USD'));
    fragment.sandbox.fetch = refused;
    await fragment.scope.loadDashboardData();
    expectNothingButTheError(fragment);
  });

  it('leaves both donut canvases cleared when a load fails after an empty month drew its message', async () => {
    const operations: Record<string, string[]> = { incomePieChart: [], expensePieChart: [] };
    const { fragment } = loadPage('comparative', 'en-US', apiOfEntries([]));
    Object.entries(operations).forEach(([id, log]) => {
      fragment.document.getElementById(id).getContext = () => ({
        clearRect: () => void log.push('clear'),
        fillText: (message: string) => void log.push(message),
      });
    });
    fragment.scope.selectedMonth = MONTH;
    fragment.scope.selectedYear = YEAR;
    await fragment.scope.loadDashboardData();
    const empty = tableOf(fragment, 'en').chart_empty;
    Object.values(operations).forEach((log) => expect(log.at(-1)).toBe(empty));

    fragment.sandbox.fetch = refused;
    await fragment.scope.loadDashboardData();
    Object.values(operations).forEach((log) => expect(log.at(-1)).toBe('clear'));
  });

  it('stays silent when the failing load belongs to a replaced dashboard', async () => {
    const fragment = failing(() => later(20).then(() => Promise.reject(new Error('offline'))));
    const pending = fragment.scope.loadDashboardData();
    fragment.supersede();
    await pending;
    expect(fragment.toasts).toEqual([]);
  });
});
