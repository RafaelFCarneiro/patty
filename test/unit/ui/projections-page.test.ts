import * as R from 'remeda';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ENTITY_TAG } from '../../../src/models/account.js';
import { CATEGORY_ENTITY_TAG } from '../../../src/models/category.js';
import { USER_SETTINGS_ENTITY_TAG } from '../../../src/models/locale.js';
import { RECURRING_ENTITY_TAG } from '../../../src/models/recurring.js';
import { TRANSACTION_ENTITY_TAG } from '../../../src/models/transaction.js';
import { PATH } from './api-contract.js';
import { fill, LANGUAGES, later, loadPage, tableOf, type Fragment } from './fragment-sandbox.js';
import { apiOfEntries, apiOfMonths, apiOfPages, view, type View } from './transactions-fixtures.js';

// ui/dashboards/projections.html against the API: which months it asks for, what it reads of each answer, and how it
// words every figure and label in each language.

const MONTH = 7;
const YEAR = 2026;
const HORIZON = 3;
const entry = (overrides: Record<string, unknown> = {}) =>
  view({
    categoryId: 'cat-rent',
    categoryName: 'Rent',
    currency: 'USD',
    date: '2026-07-05',
    type: 'expense',
    ...overrides,
  });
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

const byMonthOf = (items: View[]) =>
  apiOfMonths(R.groupBy(items, (item) => item.date.slice(0, 7)) as Record<string, View[]>);

const loaded = async (
  tag: string,
  items: View[],
  api: Api = byMonthOf(items),
  filters = { month: MONTH, year: YEAR, horizon: HORIZON },
) => {
  const { fragment } = loadPage('projections', tag, api);
  fragment.scope.selectedMonth = filters.month;
  fragment.scope.selectedYear = filters.year;
  fragment.scope.selectedHorizon = filters.horizon;
  await fragment.scope.loadDashboardData();
  return { fragment, api };
};

const textOf = (fragment: Fragment, id: string): string => fragment.document.getElementById(id).textContent;
const htmlOf = (fragment: Fragment, id: string): string => fragment.document.getElementById(id).innerHTML;

const money = (tag: string, amount: number, currency: string) =>
  new Intl.NumberFormat(tag, { style: 'currency', currency }).format(amount);
const monthLabel = (tag: string, year: number, month: number) => {
  const name = new Intl.DateTimeFormat(tag, { month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1)))
    .replace(/\.$/, '');
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${String(year).slice(-2)}`;
};
const longMonth = (tag: string, year: number, month: number) => {
  const name = new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
  return name.charAt(0).toUpperCase() + name.slice(1);
};
const monthName = (tag: string, month: number) => {
  const name = new Intl.DateTimeFormat(tag, { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, month - 1, 1)),
  );
  return name.charAt(0).toUpperCase() + name.slice(1);
};

const KINDS_IDS = [
  { head: 'heatmap-income-header-row', body: 'heatmap-income-body', foot: 'heatmap-income-foot' },
  { head: 'heatmap-expense-header-row', body: 'heatmap-expense-body', foot: 'heatmap-expense-foot' },
];

type ChartConfig = {
  data: { labels: string[]; datasets: { label: string; data: number[] }[] };
  options: {
    plugins: { tooltip: { callbacks: { label: (ctx: unknown) => string } } };
    scales: { y: { ticks: { callback: (value: number) => string } } };
  };
};
const chartsOf = (fragment: Fragment) => fragment.charts as unknown as ChartConfig[];
const requestedMonths = (api: Api) =>
  api.sent.map((request) => new URLSearchParams(request.url.split('?')[1]).get('month'));

const plan = () => [
  income(),
  entry({ id: 'tx-rent', amount: 400 }),
  entry({ id: 'tx-rent-2', amount: 400, date: '2026-08-05' }),
  entry({ id: 'tx-gym', amount: 50, categoryId: 'cat-gym', categoryName: 'Gym', date: '2026-09-01' }),
];

describe('projections.html talks to the API in its real shapes', () => {
  it('asks for each projected month, rolls over the year end, and reads only fields the schema has', async () => {
    const { api } = await loaded('en-US', plan(), byMonthOf(plan()), { month: 11, year: 2026, horizon: 4 });
    expect(api.sent.map((request) => request.url).sort()).toEqual(
      [
        '/api/transactions?month=11&year=2026&sort=date&dir=desc',
        '/api/transactions?month=12&year=2026&sort=date&dir=desc',
        '/api/transactions?month=1&year=2027&sort=date&dir=desc',
        '/api/transactions?month=2&year=2027&sort=date&dir=desc',
      ].sort(),
    );
    expect(api.violations()).toEqual([]);
  });

  it('walks every page of a month', async () => {
    const api = apiOfPages([income()], [entry({ amount: 400 })]);
    const { fragment } = await loaded('en-US', [], api, { month: MONTH, year: YEAR, horizon: 1 });
    expect(api.sent.map((request) => request.url)).toEqual([
      '/api/transactions?month=7&year=2026&sort=date&dir=desc',
      '/api/transactions?month=7&year=2026&sort=date&dir=desc&cursor=page-2',
    ]);
    expect(htmlOf(fragment, 'heatmap-income-body')).toContain(money('en-US', 1000, 'USD'));
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(money('en-US', 400, 'USD'));
    expect(api.violations()).toEqual([]);
  });

  it('calls no other route: the categories and recurring rules it once fetched were never read', async () => {
    const { api } = await loaded('en-US', plan());
    expect(api.sent.every((request) => request.url.startsWith(PATH.transactions))).toBe(true);
    expect(requestedMonths(api).sort()).toEqual(['7', '8', '9']);
  });

  it('ignores entries dated outside the projected months', async () => {
    const outside = [entry({ amount: 70, date: '2026-12-01' })];
    const { fragment } = await loaded('en-US', outside, apiOfEntries(outside));
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(tableOf(fragment, 'en').empty_expense);
  });
});

describe.each(LANGUAGES)('projections.html in %s', (tag, key) => {
  it('writes the month and horizon options in the language', () => {
    const { fragment } = loadPage('projections', tag, apiOfEntries([]));
    const months = Array.from({ length: 12 }, () => ({ value: '', textContent: '' })).map((option, index) => ({
      ...option,
      value: String(index + 1),
    }));
    const horizons = ['3', '6', '12'].map((value) => ({ value, textContent: '' }));
    fragment.document.getElementById('month-select').options = months;
    fragment.document.getElementById('heatmap-months-select').options = horizons;
    fragment.reload();
    expect(months.map((option) => option.textContent)).toEqual(months.map((_, index) => monthName(tag, index + 1)));
    expect(horizons.map((option) => option.textContent)).toEqual(
      horizons.map((option) => fill(tableOf(fragment, key).horizon_option as string, { count: option.value })),
    );
  });

  it('heads the table with the months of the horizon and the language column titles', async () => {
    const { fragment } = await loaded(tag, plan());
    const table = tableOf(fragment, key);
    const head = htmlOf(fragment, 'heatmap-expense-header-row');
    expect(head).toContain(`<th>${table.col_category}</th>`);
    [7, 8, 9].forEach((month) => expect(head).toContain(`<th>${monthLabel(tag, YEAR, month)}</th>`));
    expect(head).toContain(`<th>${table.col_projected_total}</th>`);
  });

  it('formats every cell, row total and column total as an amount of its language', async () => {
    const { fragment } = await loaded(tag, plan());
    const body = htmlOf(fragment, 'heatmap-expense-body');
    expect(body).toContain(money(tag, 400, 'USD'));
    expect(body).toContain(money(tag, 800, 'USD'));
    expect(body).toContain(money(tag, 50, 'USD'));
    const foot = htmlOf(fragment, 'heatmap-expense-foot');
    expect(foot).toContain(tableOf(fragment, key).total);
    expect(foot).toContain(money(tag, 850, 'USD'));
    expect(htmlOf(fragment, 'heatmap-income-foot')).toContain(money(tag, 1000, 'USD'));
  });

  it('shows a dash for a month in which a category has nothing, never a zero', async () => {
    const { fragment } = await loaded(tag, plan());
    const dash = fragment.sandbox.PATTY.formatNumber(null);
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(`<td class="heatmap-empty">${dash}</td>`);
    expect(htmlOf(fragment, 'heatmap-expense-body')).not.toContain(`>${money(tag, 0, 'USD')}<`);
  });

  it('draws the projection with language labels, and formats tooltip and axis values as amounts', async () => {
    const { fragment } = await loaded(tag, plan());
    const table = tableOf(fragment, key);
    const [chart] = chartsOf(fragment);
    expect(chart?.data.labels).toEqual([7, 8, 9].map((month) => monthLabel(tag, YEAR, month)));
    expect(chart?.data.datasets.map((set) => set.label)).toEqual([
      table.line_income,
      table.line_expense,
      table.line_net,
    ]);
    expect(chart?.data.datasets.map((set) => set.data)).toEqual([
      [1000, 0, 0],
      [400, 400, 50],
      [600, -400, -50],
    ]);
    expect(chart?.options.plugins.tooltip.callbacks.label({ dataset: { label: 'x' }, raw: 400 })).toBe(
      `x: ${money(tag, 400, 'USD')}`,
    );
    expect(chart?.options.scales.y.ticks.callback(400)).toBe(money(tag, 400, 'USD'));
  });

  it('says there is nothing projected, in the language, and draws an empty chart', async () => {
    const { fragment } = await loaded(tag, []);
    const table = tableOf(fragment, key);
    expect(htmlOf(fragment, 'heatmap-income-body')).toContain(table.empty_income);
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(table.empty_expense);
    expect(htmlOf(fragment, 'heatmap-expense-foot')).toBe('');
    expect(chartsOf(fragment)[0]?.data.datasets.every((set) => set.data.every((value) => value === 0))).toBe(true);
  });

  it('words the details of a cell in the language, from the row and month its button names', async () => {
    const { fragment } = await loaded(tag, plan());
    const cell = { dataset: { rowKey: 'expense:cat-rent', monthKey: '2026-07' }, focus() {} };
    fragment.sandbox.projectionsPage.showCellDetails(cell);
    expect(textOf(fragment, 'modal-details-subtitle')).toBe(
      fill(tableOf(fragment, key).modal_subtitle as string, { category: 'Rent', month: longMonth(tag, YEAR, 7) }),
    );
    expect(htmlOf(fragment, 'modal-details-table-body')).toContain(`- ${money(tag, 400, 'USD')}`);
    expect(htmlOf(fragment, 'modal-details-table-body')).not.toContain(money(tag, 1000, 'USD'));
  });
});

describe('projections.html keeps every currency apart', () => {
  const mixed = () => [
    income({ currency: 'BRL', amount: 5000 }),
    entry({ id: 'tx-usd', amount: 100 }),
    entry({ id: 'tx-brl', currency: 'BRL', amount: 300 }),
  ];

  it('lists one amount per currency in a cell and in the totals, converting nothing', async () => {
    const { fragment } = await loaded('en-US', mixed());
    const body = htmlOf(fragment, 'heatmap-expense-body');
    const foot = htmlOf(fragment, 'heatmap-expense-foot');
    [body, foot].forEach((html) => {
      expect(html).toContain(money('en-US', 100, 'USD'));
      expect(html).toContain(money('en-US', 300, 'BRL'));
    });
    expect(htmlOf(fragment, 'heatmap-income-foot')).toContain(money('en-US', 5000, 'BRL'));
  });

  it.each(LANGUAGES)('draws one currency in the chart and says so, naming it, in %s', async (tag, key) => {
    const { fragment } = await loaded(tag, mixed());
    const note = fragment.document.getElementById('chart-currency-note');
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(fill(tableOf(fragment, key).chart_currency_note as string, { currency: 'BRL' }));
    expect(chartsOf(fragment)[0]?.data.datasets[1]?.data).toEqual([300, 0, 0]);
  });

  it('draws the base currency when the months have it, not the largest amount', async () => {
    const items = [income({ currency: 'BRL', amount: 5000 }), entry({ amount: 100 })];
    const { fragment } = loadPage('projections', 'en-US', byMonthOf(items));
    fragment.sandbox.BASE_CURRENCY = 'USD';
    fragment.scope.selectedMonth = MONTH;
    fragment.scope.selectedYear = YEAR;
    fragment.scope.selectedHorizon = HORIZON;
    await fragment.scope.loadDashboardData();
    expect(chartsOf(fragment)[0]?.data.datasets[1]?.data).toEqual([100, 0, 0]);
    expect(textOf(fragment, 'chart-currency-note')).toBe(
      fill(tableOf(fragment, 'en').chart_currency_note as string, { currency: 'USD' }),
    );
  });

  it('says nothing about the chart when only one currency is projected', async () => {
    const { fragment } = await loaded('en-US', plan());
    expect(fragment.document.getElementById('chart-currency-note').hidden).toBe(true);
    expect(textOf(fragment, 'chart-currency-note')).toBe('');
  });

  it('shades each cell against the largest cell of its own currency', async () => {
    const entries = [
      entry({ id: 'a', currency: 'BTC', amount: 1 }),
      entry({ id: 'b', currency: 'BRL', amount: 100000, categoryId: 'cat-big', categoryName: 'Big' }),
    ];
    const { fragment } = await loaded('en-US', entries, byMonthOf(entries), { month: MONTH, year: YEAR, horizon: 1 });
    const opacities = [...htmlOf(fragment, 'heatmap-expense-body').matchAll(/rgba\(244, 63, 94, ([\d.]+)\)/g)].map(
      (match) => match[1],
    );
    expect(opacities).toEqual(['1', '1']);
  });
});

describe('projections.html groups what the months hold', () => {
  it('leaves transfers out', async () => {
    const { fragment } = await loaded('en-US', [entry({ id: 'tx-move', type: 'transfer', amount: 999999 })]);
    expect(htmlOf(fragment, 'heatmap-expense-body')).not.toContain('999');
    expect(htmlOf(fragment, 'heatmap-income-body')).not.toContain('999');
  });

  it('gives a category of kind both a row in each table', async () => {
    const both = { categoryId: 'cat-both', categoryName: 'Both' };
    const { fragment } = await loaded('en-US', [
      income({ ...both, amount: 70 }),
      entry({ ...both, id: 'tx-out', amount: 30 }),
    ]);
    expect(htmlOf(fragment, 'heatmap-income-body')).toContain(money('en-US', 70, 'USD'));
    expect(htmlOf(fragment, 'heatmap-income-body')).not.toContain(money('en-US', 30, 'USD'));
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(money('en-US', 30, 'USD'));
  });

  it('keeps an entry without a category in one row labelled in the page language', async () => {
    const { fragment } = await loaded('pt-BR', [entry({ categoryId: undefined, categoryName: undefined, amount: 30 })]);
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(tableOf(fragment, 'pt').category_none);
  });

  it('escapes what the entries say before it reaches the page', async () => {
    const { fragment } = await loaded('en-US', [
      entry({ categoryName: '<img src=x onerror=alert(1)>', description: '<b>x</b>' }),
    ]);
    expect(htmlOf(fragment, 'heatmap-expense-body')).not.toContain('<img');
    fragment.sandbox.projectionsPage.showCellDetails({
      dataset: { rowKey: 'expense:cat-rent', monthKey: '2026-07' },
      focus() {},
    });
    expect(htmlOf(fragment, 'modal-details-table-body')).not.toContain('<b>');
  });

  it('renders each cell as a button that names its row and month', async () => {
    const { fragment } = await loaded('en-US', plan());
    const body = htmlOf(fragment, 'heatmap-expense-body');
    expect(body).toContain('data-row-key="expense:cat-rent" data-month-key="2026-07"');
    expect(body).toContain('onclick="projectionsPage.showCellDetails(this)"');
  });
});

const onScreen = (fragment: Fragment, cells: unknown[]) => {
  (fragment.document as Record<string, unknown>).querySelectorAll = () => cells;
};

describe('projections.html modal', () => {
  const open = async () => {
    const { fragment } = await loaded('en-US', plan());
    const classes = new Set<string>();
    const modal = fragment.document.getElementById('modal-cell-details');
    modal.classList = {
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle() {},
      contains: (name: string) => classes.has(name),
    };
    const focused: string[] = [];
    const closeButton = fragment.document.getElementById('modal-close-button');
    closeButton.focus = () => void focused.push('close');
    const opener = {
      dataset: { rowKey: 'expense:cat-rent', monthKey: '2026-07' },
      focus: () => void focused.push('opener'),
    };
    onScreen(fragment, [opener]);
    return { fragment, classes, focused, opener };
  };

  it('opens on a cell, moves focus into itself and gives it back to the cell on close', async () => {
    const { fragment, classes, focused, opener } = await open();
    fragment.sandbox.projectionsPage.showCellDetails(opener);
    expect([...classes]).toEqual(['open']);
    expect(focused).toEqual(['close']);
    fragment.sandbox.projectionsPage.closeModal();
    expect([...classes]).toEqual([]);
    expect(focused).toEqual(['close', 'opener']);
  });

  it('gives focus to the cell now on screen after a live update re-rendered the map', async () => {
    const { fragment, focused, opener } = await open();
    const rerendered = { dataset: { ...opener.dataset }, focus: () => void focused.push('rerendered') };
    const other = {
      dataset: { rowKey: 'expense:cat-gym', monthKey: '2026-09' },
      focus: () => void focused.push('first'),
    };
    const page = fragment.sandbox.projectionsPage;

    page.showCellDetails(opener);
    onScreen(fragment, [other, rerendered]);
    page.closeModal();

    page.showCellDetails(opener);
    onScreen(fragment, [other]);
    page.closeModal();

    page.showCellDetails(opener);
    onScreen(fragment, []);
    page.closeModal();
    expect(focused).toEqual(['close', 'rerendered', 'close', 'first', 'close']);
  });

  const reload = async (fragment: Fragment, items: View[]) => {
    fragment.sandbox.fetch = byMonthOf(items).fetch;
    await fragment.scope.loadDashboardData();
  };

  it('refills the open dialog from the new projection when a live reload changes the cell', async () => {
    const { fragment, classes, opener } = await open();
    fragment.sandbox.projectionsPage.showCellDetails(opener);
    expect(htmlOf(fragment, 'modal-details-table-body')).toContain(money('en-US', 400, 'USD'));

    await reload(fragment, [
      entry({ id: 'tx-rent', amount: 450 }),
      entry({ id: 'tx-new', amount: 25, description: 'Fee' }),
    ]);
    const body = htmlOf(fragment, 'modal-details-table-body');
    expect([...classes]).toEqual(['open']);
    expect(body).toContain(money('en-US', 450, 'USD'));
    expect(body).toContain(money('en-US', 25, 'USD'));
    expect(body).not.toContain(money('en-US', 400, 'USD'));
  });

  it('closes the open dialog and focuses the first cell when a live reload no longer has its row', async () => {
    const { fragment, classes, focused, opener } = await open();
    const first = {
      dataset: { rowKey: 'expense:cat-gym', monthKey: '2026-09' },
      focus: () => void focused.push('first'),
    };
    fragment.sandbox.projectionsPage.showCellDetails(opener);
    onScreen(fragment, [first]);

    await reload(fragment, [
      entry({ id: 'tx-gym', amount: 50, categoryId: 'cat-gym', categoryName: 'Gym', date: '2026-09-01' }),
    ]);
    expect([...classes]).toEqual([]);
    expect(focused).toEqual(['close', 'first']);
  });

  it('closes the open dialog when a live reload fails', async () => {
    const { fragment, classes, opener } = await open();
    fragment.sandbox.projectionsPage.showCellDetails(opener);
    fragment.sandbox.fetch = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
    await fragment.scope.loadDashboardData();
    expect([...classes]).toEqual([]);
    expect(fragment.toasts).toHaveLength(1);
  });

  it('ignores a cell whose row is no longer in the projection', async () => {
    const { fragment, classes } = await open();
    fragment.sandbox.projectionsPage.showCellDetails({
      dataset: { rowKey: 'expense:gone', monthKey: '2026-07' },
      focus() {},
    });
    expect([...classes]).toEqual([]);
  });

  it('closes on Escape and on no other key', async () => {
    const { fragment, classes, opener } = await open();
    fragment.sandbox.projectionsPage.showCellDetails(opener);
    fragment.scope.handleDocumentKeydown({ key: 'Enter' });
    expect([...classes]).toEqual(['open']);
    fragment.scope.handleDocumentKeydown({ key: 'Escape' });
    expect([...classes]).toEqual([]);
  });
});

describe('projections.html modal keeps keyboard focus inside', () => {
  const dialog = async () => {
    const { fragment } = await loaded('en-US', plan());
    const classes = new Set<string>(['open']);
    const first = { name: 'first', focus: () => void focus.push('first') };
    const last = { name: 'last', focus: () => void focus.push('last') };
    const focus: string[] = [];
    const modal = fragment.document.getElementById('modal-cell-details');
    modal.classList = {
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle() {},
      contains: (name: string) => classes.has(name),
    };
    modal.querySelectorAll = () => [first, last];
    const press = (key: string, active: unknown, shiftKey = false) => {
      let prevented = false;
      (fragment.document as Record<string, unknown>).activeElement = active;
      fragment.scope.handleDocumentKeydown({ key, shiftKey, preventDefault: () => void (prevented = true) });
      return prevented;
    };
    return { first, last, focus, press, classes };
  };

  it('sends Shift+Tab on the first button to the last', async () => {
    const { first, focus, press } = await dialog();
    expect(press('Tab', first, true)).toBe(true);
    expect(focus).toEqual(['last']);
  });

  it('sends Tab on the last button to the first', async () => {
    const { last, focus, press } = await dialog();
    expect(press('Tab', last)).toBe(true);
    expect(focus).toEqual(['first']);
  });

  it('pulls focus that is outside the dialog back to the first button', async () => {
    const { focus, press } = await dialog();
    expect(press('Tab', { name: 'cell' })).toBe(true);
    expect(focus).toEqual(['first']);
  });

  it('leaves Tab between the two buttons to the browser, and Tab of a closed dialog alone', async () => {
    const { first, last, focus, press, classes } = await dialog();
    expect(press('Tab', first)).toBe(false);
    expect(press('Tab', last, true)).toBe(false);
    classes.clear();
    expect(press('Tab', { name: 'cell' })).toBe(false);
    expect(focus).toEqual([]);
  });
});

describe('projections.html without Chart.js', () => {
  it('keeps the tables and raises no load error when the chart library is missing or throws', async () => {
    for (const chart of [
      undefined,
      class {
        constructor() {
          throw new Error('boom');
        }
      },
    ]) {
      const { fragment } = loadPage('projections', 'en-US', byMonthOf(plan()));
      fragment.sandbox.Chart = chart;
      fragment.scope.selectedMonth = MONTH;
      fragment.scope.selectedYear = YEAR;
      fragment.scope.selectedHorizon = HORIZON;
      await fragment.scope.loadDashboardData();
      expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(money('en-US', 400, 'USD'));
      expect(fragment.toasts).toEqual([]);
    }
  });
});

describe('projections.html filters', () => {
  it.each(LANGUAGES)('reloads the chosen month, year and horizon and renders them in %s', async (tag) => {
    const api = apiOfMonths({ '2025-03': [entry({ amount: 70, date: '2025-03-10' })] });
    const { fragment } = loadPage('projections', tag, api);
    fragment.document.getElementById('month-select').value = '3';
    fragment.document.getElementById('year-select').value = '2025';
    fragment.document.getElementById('heatmap-months-select').value = '2';
    fragment.document.getElementById('month-select').fireEvent('change');
    await later(20);
    expect(
      api.sent
        .slice(-2)
        .map((request) => request.url)
        .sort(),
    ).toEqual([
      '/api/transactions?month=3&year=2025&sort=date&dir=desc',
      '/api/transactions?month=4&year=2025&sort=date&dir=desc',
    ]);
    expect(htmlOf(fragment, 'heatmap-expense-header-row')).toContain(monthLabel(tag, 2025, 3));
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(money(tag, 70, 'USD'));
    expect(api.violations()).toEqual([]);
  });

  it('keeps the answer of the filter chosen last when an older one answers after it', async () => {
    const { fragment } = loadPage('projections', 'en-US', apiOfEntries([]));
    fragment.sandbox.fetch = (url: string) => {
      const month = new URLSearchParams(url.split('?')[1]).get('month');
      const amount = month === '3' ? 11 : 22;
      return later(month === '3' ? 40 : 5).then(() => ({
        ok: true,
        json: () => Promise.resolve({ items: [entry({ amount, date: `2026-0${month}-05` })] }),
      }));
    };
    fragment.document.getElementById('heatmap-months-select').value = '1';
    fragment.document.getElementById('month-select').value = '3';
    fragment.document.getElementById('month-select').fireEvent('change');
    fragment.document.getElementById('month-select').value = '4';
    fragment.document.getElementById('month-select').fireEvent('change');
    await later(80);
    const body = htmlOf(fragment, 'heatmap-expense-body');
    expect(body).toContain(money('en-US', 22, 'USD'));
    expect(body).not.toContain(money('en-US', 11, 'USD'));
  });

  it('writes nothing, and shows nothing, for a load that answers after the dashboard was replaced', async () => {
    const { fragment } = loadPage('projections', 'en-US', apiOfEntries([]));
    fragment.sandbox.fetch = () =>
      later(20).then(() => ({ ok: true, json: () => Promise.resolve({ items: [entry({ amount: 5 })] }) }));
    fragment.document.getElementById('heatmap-expense-body').innerHTML = 'replacement';
    const pending = fragment.scope.loadDashboardData();
    fragment.supersede();
    await pending;
    expect(htmlOf(fragment, 'heatmap-expense-body')).toBe('replacement');
    expect(fragment.charts).toEqual([]);
  });

  it.each(LANGUAGES)('says the load failed, in %s, in both tables and in a toast', async (tag, key) => {
    const { fragment } = loadPage('projections', tag, apiOfEntries([]));
    fragment.sandbox.fetch = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
    await fragment.scope.loadDashboardData();
    const message = tableOf(fragment, key).toast_load_error;
    expect(htmlOf(fragment, 'heatmap-income-body')).toContain(message);
    expect(htmlOf(fragment, 'heatmap-expense-body')).toContain(message);
    expect(fragment.toasts.map((toast) => toast.message)).toEqual([message]);
  });

  const refused = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
  const answerFor = (url: string) => {
    const month = new URLSearchParams(url.split('?')[1]).get('month');
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ items: [entry({ date: `2026-0${month}-05`, amount: 400 })] }),
    });
  };
  const expectNothingButTheError = (fragment: Fragment) => {
    const message = tableOf(fragment, 'en').toast_load_error;
    KINDS_IDS.forEach(({ head, body, foot }) => {
      expect(htmlOf(fragment, head)).toBe('');
      expect(htmlOf(fragment, foot)).toBe('');
      expect(htmlOf(fragment, body)).toContain(message);
      expect(htmlOf(fragment, body)).not.toContain('$');
    });
    expect(fragment.liveCharts()).toEqual([]);
    expect(fragment.document.getElementById('chart-currency-note').hidden).toBe(true);
    expect(fragment.toasts.map((toast) => toast.message)).toEqual([message]);
  };

  it('shows no month, no partial sum and no chart, with one toast, when one month second page fails', async () => {
    const { fragment } = loadPage('projections', 'en-US', apiOfEntries([]));
    fragment.sandbox.fetch = (url: string) => {
      const month = new URLSearchParams(url.split('?')[1]).get('month');
      if (month === '8' && url.includes('cursor=')) return refused();
      return month === '8'
        ? Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ items: [entry({ date: '2026-08-05' })], nextCursor: 'p2' }),
          })
        : answerFor(url);
    };
    fragment.scope.selectedMonth = MONTH;
    fragment.scope.selectedYear = YEAR;
    fragment.scope.selectedHorizon = HORIZON;
    await fragment.scope.loadDashboardData();
    expectNothingButTheError(fragment);
  });

  it('leaves none of the figures of an earlier load when a later one fails', async () => {
    const { fragment } = await loaded('en-US', plan());
    expect(fragment.liveCharts().length).toBe(1);
    expect(htmlOf(fragment, 'heatmap-expense-foot')).toContain(money('en-US', 850, 'USD'));
    fragment.sandbox.fetch = refused;
    await fragment.scope.loadDashboardData();
    expectNothingButTheError(fragment);
  });

  it('stays silent when the failing load belongs to a replaced dashboard', async () => {
    const { fragment } = loadPage('projections', 'en-US', apiOfEntries([]));
    fragment.sandbox.fetch = () => later(20).then(() => Promise.reject(new Error('offline')));
    const pending = fragment.scope.loadDashboardData();
    fragment.supersede();
    await pending;
    expect(fragment.toasts).toEqual([]);
  });

  it('shows no footer total for a month without entries, only a dash', async () => {
    const { fragment } = await loaded('en-US', plan());
    const foot = htmlOf(fragment, 'heatmap-income-foot');
    expect(foot).not.toContain(money('en-US', 0, 'USD'));
    expect(foot).toContain(`>${fragment.sandbox.PATTY.formatNumber(null)}</td>`);
  });
});

describe('projections.html live update', () => {
  const requestsAfter = async (tags: string[]) => {
    const { fragment, api } = await loaded('en-US', plan());
    const before = api.sent.length;
    fragment.sandbox.onAppDataChanged(tags);
    await later(20);
    return api.sent.length - before;
  };

  it.each([
    TRANSACTION_ENTITY_TAG,
    RECURRING_ENTITY_TAG,
    ACCOUNT_ENTITY_TAG,
    CATEGORY_ENTITY_TAG,
    USER_SETTINGS_ENTITY_TAG,
  ])('reloads every projected month once on a %s change', async (tag) => {
    expect(await requestsAfter([tag])).toBe(HORIZON);
  });

  it('ignores a change of something the page does not show', async () => {
    expect(await requestsAfter(['budget'])).toBe(0);
  });

  it('registers the hook with the page object, before anything is loaded', () => {
    const { fragment } = loadPage('projections', 'en-US', apiOfEntries([]));
    expect(typeof fragment.sandbox.onAppDataChanged).toBe('function');
    expect(Object.keys(fragment.sandbox.projectionsPage).sort()).toEqual(['closeModal', 'showCellDetails']);
  });
});

type Listener = (event: unknown) => void;

describe('projections.html document listeners', () => {
  it('registers a click and a key listener per load, and drops those of a replaced page on first event', () => {
    const { fragment } = loadPage('projections', 'en-US', apiOfEntries([]));
    const listeners: { type: string; listener: Listener }[] = [];
    fragment.document.addEventListener = (type: string, listener: Listener) => void listeners.push({ type, listener });
    fragment.document.removeEventListener = (type: string, listener: Listener) =>
      void listeners.splice(
        listeners.findIndex((each) => each.type === type && each.listener === listener),
        1,
      );
    fragment.reload();
    fragment.reload();
    expect(listeners.map((each) => each.type)).toEqual(['click', 'keydown', 'click', 'keydown']);

    fragment.supersede();
    [...listeners].forEach((each) => each.listener({ target: {}, key: 'x' }));
    expect(listeners).toHaveLength(0);
  });
});
