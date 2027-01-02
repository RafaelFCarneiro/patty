import { describe, expect, it, vi } from 'vitest';
import { contract, PATH } from './api-contract.js';
import { BudgetStatusOutSchema } from '../../../src/wire/out/budgets.js';
import { BUDGET_STATUS, CARD_TRANSACTION, INCOME_TRANSACTION, TRANSACTION } from './api-examples.js';
import { LANGUAGES, later, loadFragment } from './fragment-sandbox.js';

// ui/dashboards/budget.html against the API: it only reads, so what it asks for and what it reads of the answers.

const FIRST_PAGE = { items: [INCOME_TRANSACTION, TRANSACTION], nextCursor: 'page-2' };
const LAST_PAGE = { items: [CARD_TRANSACTION] };

const html = (fragment: ReturnType<typeof loadFragment>, id: string) =>
  fragment.document.getElementById(id).innerHTML as string;

const loadedPage = async () => {
  const api = contract()
    .serve('GET', PATH.budgetStatus, BUDGET_STATUS)
    .serve('GET', PATH.transactions, (url: string) => (url.includes('cursor=') ? LAST_PAGE : FIRST_PAGE));
  const fragment = loadFragment('budget', { locale: 'en-US' });
  fragment.sandbox.fetch = api.fetch;
  fragment.document.getElementById('month-select').value = '7';
  fragment.document.getElementById('year-select').value = '2026';
  fragment.document.getElementById('currency-select').value = 'USD';
  fragment.scope.currentDisplayCurrency = 'USD';
  await fragment.scope.loadDashboardData();
  return { fragment, api };
};

describe('budget.html talks to the API in its real shapes', () => {
  it('asks only for what the status and the transactions routes take, and walks every page', async () => {
    const { api } = await loadedPage();
    const requests = api.sent.map((request) => request.url.split('?')[0]);
    expect(requests.filter((url) => url === PATH.transactions).length).toBeGreaterThanOrEqual(2);
    expect(api.sent.some((request) => request.url.includes('cursor=page-2'))).toBe(true);
    expect(api.violations()).toEqual([]);
  });

  it('reads only fields the status and transaction schemas have', async () => {
    const { fragment, api } = await loadedPage();
    expect(html(fragment, 'expense-categories-list')).toContain('Housing');
    expect(html(fragment, 'income-categories-list')).toContain('Salary');
    expect(api.violations()).toEqual([]);
  });

  it("lists a card purchase under the card's own account, which the API names on every card transaction", async () => {
    const { fragment } = await loadedPage();
    expect(html(fragment, 'expense-categories-list')).toContain('Card: Visa');
  });
});

type Line = {
  limit: number;
  subCategory?: string;
  currency?: string;
  kind: 'ongoing' | 'temporary';
  startMonth?: string;
  endMonth?: string;
};

const statusOf = (month: number, year: number, lines: Line[]) =>
  BudgetStatusOutSchema.parse({
    period: { month, year },
    categories: lines.length
      ? [
          {
            category: 'Food',
            lines: lines.map((line, index) => ({
              id: `b-${index}`,
              currency: 'USD',
              period: 'monthly',
              effective: { amount: 0, pct: 0 },
              committed: { amount: 0, pct: 0 },
              pending: { amount: 0, pct: 0 },
              remaining: line.limit,
              ...line,
            })),
          },
        ]
      : [],
  });

/** The page on `month`/`year`, its status answered per month asked for. */
const pageOn = async (
  locale: string,
  byMonth: Record<string, Line[]>,
  items: unknown[] = [],
  [month, year] = [12, 2026],
) => {
  const fragment = loadFragment('budget', { locale });
  const api = contract()
    .serve('GET', PATH.budgetStatus, (url: string) => {
      const query = new URLSearchParams(url.split('?')[1]);
      const asked = [Number(query.get('month')), Number(query.get('year'))] as const;
      return statusOf(asked[0], asked[1], byMonth[`${asked[1]}-${asked[0]}`] ?? []);
    })
    .serve('GET', PATH.transactions, { items });
  fragment.sandbox.fetch = api.fetch;
  const show = async (shownMonth: number, shownYear: number) => {
    fragment.document.getElementById('month-select').value = String(shownMonth);
    fragment.document.getElementById('year-select').value = String(shownYear);
    await fragment.scope.loadDashboardData();
    return html(fragment, 'expense-categories-list');
  };
  return { show, fragment, list: await show(month!, year!) };
};

const notesOf = (list: string) => [...list.matchAll(/<div class="cat-note">([^<]*)<\/div>/g)].map((match) => match[1]);

describe('budget.html over months', () => {
  const open: Line = { limit: 1500, kind: 'ongoing', startMonth: '2026-01' };
  const december: Line = { limit: 3000, kind: 'temporary', startMonth: '2026-12', endMonth: '2026-12' };

  it('shows the limit of the month on screen, and another when the month changes', async () => {
    const { list, show } = await pageOn('en-US', { '2026-12': [december], '2027-1': [open] });
    expect(list).toContain('3,000');
    const january = await show(1, 2027);
    expect(january).toContain('1,500');
    expect(january).not.toContain('3,000');
    expect(notesOf(january)).toEqual([]);
  });

  const NOTES: Record<string, string[]> = {
    en: ['only in December', 'Restaurants: until June 2027'],
    pt: ['só em dezembro', 'Restaurants: até junho de 2027'],
    es: ['solo en diciembre', 'Restaurants: hasta junio de 2027'],
  };

  it.each(LANGUAGES)('notes a temporary month and an end, naming the sub-category, in %s', async (locale, key) => {
    const ending: Line = { limit: 200, subCategory: 'Restaurants', kind: 'ongoing', endMonth: '2027-06' };
    const { list } = await pageOn(locale, { '2026-12': [december, ending] });
    expect(notesOf(list)).toEqual(NOTES[key]);
  });

  it.each([
    ['an ongoing budget ending the month it started', { kind: 'ongoing', startMonth: '2026-12', endMonth: '2026-12' }],
    ['a temporary budget of several months', { kind: 'temporary', startMonth: '2026-11', endMonth: '2026-12' }],
  ] as const)('says "until" for %s', async (_case, span) => {
    const { list } = await pageOn('en-US', { '2026-12': [{ limit: 1, ...span }] });
    expect(notesOf(list)).toEqual(['until December']);
  });

  it('names the currency in a note when one target has two', async () => {
    const ending = { ...december, currency: 'BRL' };
    const { list } = await pageOn('en-US', { '2026-12': [ending, open, { ...ending, subCategory: 'Restaurants' }] });
    expect(notesOf(list)).toEqual(['BRL: only in December', 'Restaurants: only in December']);
  });

  it('escapes a sub-category name in a note', async () => {
    const { list } = await pageOn('en-US', { '2026-12': [{ ...december, subCategory: '<b>x</b>' }] });
    expect(list).toContain('&lt;b&gt;x&lt;/b&gt;: only in December');
    expect(list).not.toContain('<b>x</b>');
  });

  it('keeps the month chosen last when an older one answers after it, charts included', async () => {
    const { fragment, show } = await pageOn('en-US', { '2026-12': [december], '2027-1': [open] });
    const answer = fragment.sandbox.fetch;
    fragment.sandbox.fetch = async (url: string) => {
      if (url.includes('month=12')) await later(20);
      return answer(url);
    };
    const chartsBefore = fragment.charts.length;

    await Promise.all([show(12, 2026), show(1, 2027)]);
    await later(40);

    expect(html(fragment, 'expense-categories-list')).toContain('1,500');
    expect(html(fragment, 'expense-categories-list')).not.toContain('3,000');
    expect(fragment.charts.slice(chartsBefore)).toHaveLength(2);
  });

  it('shows the empty state for a month with no budget and no spend', async () => {
    const { list } = await pageOn('en-US', {});
    expect(list).toContain('No budgets configured for this period.');
  });

  it('still lists spend in a month with no budget, as "No Limit"', async () => {
    const { list } = await pageOn('en-US', {}, [TRANSACTION]);
    expect(list).toContain('No Limit');
    expect(list).not.toContain('No budgets configured for this period.');
  });
});

type Limit = { limit: number; spent: number; pending?: number; subCategory?: string; currency?: string };
type Spend = { category: string; amount: number; currency?: string; status?: 'pending' };

const statusLineOf = ({ limit, spent, pending = 0, currency = 'USD', ...line }: Limit, id: string) => ({
  id,
  currency,
  period: 'monthly' as const,
  kind: 'ongoing' as const,
  limit,
  effective: { amount: spent - pending, pct: (spent - pending) / limit },
  committed: { amount: spent, pct: spent / limit },
  pending: { amount: pending, pct: pending / limit },
  remaining: limit - spent,
  ...line,
});

const expenseOf = ({ category, amount, currency = 'USD', status }: Spend, index: number) => ({
  ...TRANSACTION,
  id: `tx-${index}`,
  categoryName: category,
  amount,
  currency,
  ...(status && { status }),
});

const pageOver = async (
  budgets: Record<string, Limit[]>,
  expenses: Spend[],
  { locale = 'en-US', others = [] as unknown[] } = {},
) => {
  const status = BudgetStatusOutSchema.parse({
    period: { month: 12, year: 2026 },
    categories: Object.entries(budgets).map(([category, lines]) => ({
      category,
      lines: lines.map((line, index) => statusLineOf(line, `${category}-${index}`)),
    })),
  });
  const fragment = loadFragment('budget', { locale });
  fragment.sandbox.fetch = contract()
    .serve('GET', PATH.budgetStatus, status)
    .serve('GET', PATH.transactions, { items: [...expenses.map(expenseOf), ...others] }).fetch;
  fragment.document.getElementById('month-select').value = '12';
  fragment.document.getElementById('year-select').value = '2026';
  await fragment.scope.loadDashboardData();
  const text = (id: string) => fragment.document.getElementById(id).textContent as string;
  const list = html(fragment, 'expense-categories-list');
  const rows = Object.fromEntries(
    list
      .split('class="category-row-container')
      .slice(1)
      .map((row) => [
        /fa-chevron-down"><\/i> ([^\n<]*)/.exec(row)![1]!.trim(),
        {
          amounts: /class="cat-val-label">([^<]*)</.exec(row)![1]!.trim(),
          pct: /class="cat-pct-label[^"]*">([^<]*)</.exec(row)![1]!,
          over: row.startsWith(' over-budget'),
          notes: notesOf(row),
          widths: [...row.matchAll(/style="width: ([\d.]+)%"/g)].map((match) => Math.round(Number(match[1]))),
          titles: [...row.matchAll(/title="[^"$]*(-?\$[\d.,]+)"/g)].map((match) => match[1]),
          breakdown: [...row.matchAll(/<strong[^>]*>([^<]*)<\/strong>/g)].slice(0, 3).map((match) => match[1]),
        },
      ]),
  );
  const compare = fragment.charts.find((chart) => chart.type === 'bar')!.data.datasets.map((set) => set.data[1]);
  const trendLimit = () => fragment.charts.find((chart) => chart.type === 'line')!.data.datasets[1]!.data[0];
  return {
    rows,
    total: text('expense-categories-total'),
    limit: text('kpi-budget-limit-val'),
    committed: text('kpi-budget-comm-val'),
    usage: text('kpi-budget-pct-val'),
    planned: text('kpi-balance-val'),
    compare,
    trendLimit,
    fragment,
  };
};

const outside = (amount: string) =>
  `${amount} is outside every limit, so the percentage, bar and Remaining do not count it. To limit it, ask your assistant for a budget on the whole category in that currency.`;

describe('budget.html counts every expense once', () => {
  it('puts the spending of a category with no budget in the total, and not in the usage', async () => {
    const page = await pageOver({ Food: [{ limit: 1000, spent: 300 }] }, [
      { category: 'Food', amount: 300 },
      { category: 'Leisure', amount: 150, status: 'pending' },
    ]);
    expect(page.rows['Food']!.amounts).toBe('$300.00 / $1,000.00');
    expect(page.rows['Leisure']).toMatchObject({ amounts: '$150.00', pct: 'No Limit' });
    expect(page.total).toBe('$450.00');
    expect([page.committed, page.usage]).toEqual(['$300.00', '30.0%']);
    // Effective, pending and the unused limit: the bars carry the total, what is left ignores unbudgeted spending.
    expect(page.compare).toEqual([300, 150, 700]);
  });

  it("counts a sub-category limit inside its category's, once", async () => {
    const lines = [
      { limit: 1000, spent: 500 },
      { limit: 300, spent: 200, subCategory: 'Restaurants' },
    ];
    const page = await pageOver({ Food: lines }, [
      { category: 'Food', amount: 200 },
      { category: 'Food', amount: 300 },
    ]);
    expect(page.rows['Food']).toMatchObject({ amounts: '$500.00 / $1,000.00', pct: '50.0%', notes: [] });
    expect(page.total).toBe('$500.00');
    expect([page.limit, page.committed, page.usage]).toEqual(['$1,000.00', '$500.00', '50.0%']);
    expect(page.trendLimit()).toBe(1000);
  });

  it('adds up sub-category limits and lists the rest of the category outside them', async () => {
    const lines = [
      { limit: 200, spent: 150, subCategory: 'Fuel' },
      { limit: 100, spent: 50, subCategory: 'Tolls' },
    ];
    const page = await pageOver({ Transport: lines }, [
      { category: 'Transport', amount: 200 },
      { category: 'Transport', amount: 250 },
    ]);
    expect(page.rows['Transport']).toMatchObject({
      amounts: '$450.00 / $300.00',
      pct: '66.7%',
      over: false,
      notes: [outside('$250.00')],
    });
    expect(page.total).toBe('$450.00');
    expect([page.limit, page.committed, page.planned]).toEqual(['$300.00', '$200.00', '-$300.00']);
  });

  it('keeps the spending in a currency the category has no budget in', async () => {
    const page = await pageOver({ Health: [{ limit: 500, spent: 50 }] }, [
      { category: 'Health', amount: 50 },
      { category: 'Health', amount: 700, currency: 'BRL' },
    ]);
    expect(page.rows['Health']).toMatchObject({
      amounts: 'R$700.00 · $50.00 / $500.00',
      pct: '10.0%',
      notes: [outside('R$700.00')],
    });
    expect(page.total).toBe('R$700.00 / $50.00');
    expect([page.committed, page.usage]).toEqual(['$50.00', '10.0%']);
  });

  it('counts a sub-category limit on its own in a currency the category has no limit in', async () => {
    const lines = [
      { limit: 1000, spent: 10 },
      { limit: 300, spent: 20, subCategory: 'Restaurants', currency: 'BRL' },
    ];
    const page = await pageOver({ Food: lines }, [
      { category: 'Food', amount: 10 },
      { category: 'Food', amount: 20, currency: 'BRL' },
    ]);
    expect(page.rows['Food']!.amounts).toBe('R$20.00 · $10.00 / R$300.00 / $1,000.00');
  });

  it('shows a budget nothing was spent on as zero in its own currency', async () => {
    const page = await pageOver({ Food: [{ limit: 300, spent: 0, currency: 'BRL' }] }, []);
    expect(page.rows['Food']!.amounts).toBe('R$0.00 / R$300.00');
    expect(page.total).toBe('R$0.00');
  });

  it('measures the bar and what is left by the covered spending, and lists all of it', async () => {
    const page = await pageOver({ Transport: [{ limit: 300, spent: 200, pending: 50, subCategory: 'Fuel' }] }, [
      { category: 'Transport', amount: 150 },
      { category: 'Transport', amount: 50, status: 'pending' },
      { category: 'Transport', amount: 100 },
      { category: 'Leisure', amount: 150 },
    ]);
    expect(page.rows['Transport']).toMatchObject({
      notes: [outside('$100.00')],
      widths: [50, 17],
      titles: ['$150.00', '$50.00'],
      breakdown: ['$250.00', '$50.00', '$100.00'],
    });
    expect(page.rows['Leisure']!.breakdown).toEqual(['$150.00', '$0.00', '-$150.00']);
  });

  it('counts only expenses, and orders the rows by all their spending', async () => {
    const page = await pageOver(
      { Food: [{ limit: 100, spent: 150, subCategory: 'Restaurants' }] },
      [
        { category: 'Leisure', amount: 200 },
        { category: 'Food', amount: 500 },
      ],
      { others: [INCOME_TRANSACTION, { ...TRANSACTION, id: 'tx-transfer', type: 'transfer' }] },
    );
    expect(Object.keys(page.rows)).toEqual(['Food', 'Leisure']);
    expect(page.total).toBe('$700.00');
    expect(page.rows['Food']!.over).toBe(true);
  });

  it('notes every currency a sub-category limit covers only partly', async () => {
    const limit = { limit: 300, spent: 10, subCategory: 'Restaurants' };
    const page = await pageOver({ Food: [limit, { ...limit, currency: 'BRL' }] }, [
      { category: 'Food', amount: 20 },
      { category: 'Food', amount: 30, currency: 'BRL' },
    ]);
    expect(page.rows['Food']!.notes).toHaveLength(2);
  });

  it('charts the currency of the spending in a month with no income and no budget', async () => {
    const page = await pageOver({}, [{ category: 'Leisure', amount: 150, currency: 'MXN' }]);
    expect(page.compare).toEqual([150, 0, 0]);
    const trend = page.fragment.charts.find((chart) => chart.type === 'line')!;
    expect(trend.data.datasets[2]!.data.at(-1)).toBe(150);
  });

  it("charts the trend in the income's currency when no budget sets one", async () => {
    const page = await pageOver({}, [{ category: 'Leisure', amount: 150, currency: 'MXN' }], {
      others: [INCOME_TRANSACTION],
    });
    const trend = page.fragment.charts.find((chart) => chart.type === 'line')!;
    expect(trend.data.datasets[0]!.data.at(-1)).toBe(INCOME_TRANSACTION.amount);
  });

  const refused = async () => ({ ok: false, status: 500 });
  const pageThenRefused = async (url: string) =>
    url.includes('cursor=') ? refused() : { ok: true, json: async () => ({ items: [], nextCursor: 'next' }) };
  const unreachable = async () => {
    throw new TypeError('Failed to fetch');
  };

  it.each([
    ['the budgets are refused', PATH.budgetStatus, refused],
    ['the budgets cannot be reached', PATH.budgetStatus, unreachable],
    ['the transactions are refused', PATH.transactions, refused],
    ['the transactions cannot be reached', PATH.transactions, unreachable],
    ['a later page of transactions is refused', PATH.transactions, pageThenRefused],
  ])('shows an error and no figures when %s', async (_case, path, failure) => {
    const page = await pageOver({ Food: [{ limit: 1000, spent: 500 }] }, [{ category: 'Food', amount: 500 }]);
    const answer = page.fragment.sandbox.fetch;
    page.fragment.sandbox.fetch = async (url: string) => (url.startsWith(path) ? failure(url) : answer(url));

    await page.fragment.scope.loadDashboardData();

    const text = (id: string) => page.fragment.document.getElementById(id).textContent;
    expect(['expense-categories-total', 'kpi-budget-limit-val', 'kpi-budget-comm-val'].map(text)).toEqual([
      '—',
      '—',
      '—',
    ]);
    for (const list of ['income-categories-list', 'expense-categories-list']) {
      expect(html(page.fragment, list)).toContain("Could not load this month's figures. Reload the page to try again.");
    }
    expect(html(page.fragment, 'expense-categories-list')).not.toContain('category-row-container');
    expect(page.fragment.liveCharts()).toEqual([]);
  });

  it('reads the budgets and each page of transactions once per load', async () => {
    const { api } = await loadedPage();
    const urls = api.sent.map((request) => request.url);
    expect(urls.filter((url) => url.startsWith(PATH.budgetStatus))).toHaveLength(1);
    expect(urls.filter((url) => url.startsWith(PATH.transactions))).toHaveLength(2);
  });

  const COMPARE_LABELS: Record<string, [string, string, string]> = {
    en: ['Expenses', 'Budgeted Expenses', 'Monthly Comparison (Incomes vs Expenses)'],
    pt: ['Despesas', 'Despesa Orçada', 'Comparativo Mensal (Receitas x Despesas)'],
    es: ['Gastos', 'Gasto Presupuestado', 'Comparativo Mensual (Ingresos vs Gastos)'],
  };

  it.each(LANGUAGES)('names the bar for all expenses apart from the limit line, in %s', async (locale, key) => {
    const page = await pageOver({}, [{ category: 'Leisure', amount: 150 }], { locale });
    const chartOf = (type: string) => page.fragment.charts.find((chart) => chart.type === type)!.data;
    const [bar, line, title] = COMPARE_LABELS[key]!;
    expect(chartOf('bar').labels[1]).toBe(bar);
    expect(chartOf('line').datasets[1]!.label).toBe(line);
    expect(chartOf('line').datasets[2]!.label).toBe(bar);
    expect(page.fragment.scope.text.t('chart_compare_title')).toBe(title);
  });

  const OUTSIDE_NOTES: Record<string, RegExp> = {
    en: /^.*100.* is outside every limit, .*do not count it\. .*ask your assistant for a budget/,
    pt: /^.*100.* está fora de qualquer limite, .*não contam esse valor\. .*peça ao seu assistente um orçamento/,
    es: /^.*100.* está fuera de todo límite, .*no lo cuentan\. .*pida a su asistente un presupuesto/,
  };

  it.each(LANGUAGES)('says in %s what is outside every limit', async (locale, key) => {
    const page = await pageOver(
      { Food: [{ limit: 300, spent: 200, subCategory: 'Restaurants' }] },
      [
        { category: 'Food', amount: 200 },
        { category: 'Food', amount: 100 },
      ],
      { locale },
    );
    expect(page.rows['Food']!.notes).toEqual([expect.stringMatching(OUTSIDE_NOTES[key]!)]);
  });
});

// A select of the page's markup as a browser has it: it takes only a value it lists.
const likeASelect = (
  element: ReturnType<ReturnType<typeof loadFragment>['document']['getElementById']>,
  listed: number[],
) => {
  let chosen = String(listed[0]);
  element.options = listed.map((value) => ({ value: String(value), textContent: String(value) }));
  element.appendChild = (option) => void element.options.push(option as unknown as (typeof element.options)[number]);
  Object.defineProperty(element, 'value', {
    get: () => chosen,
    set: (value: string) => {
      chosen = element.options.some((option) => option.value === value) ? value : '';
    },
  });
};

describe('budget.html opened on a period its lists do not have', () => {
  const months = Array.from({ length: 12 }, (_, index) => index + 1);
  const asked = async (search: string) => {
    const fragment = loadFragment('budget', {
      beforeRun: (document) => {
        likeASelect(document.getElementById('month-select'), months);
        likeASelect(document.getElementById('year-select'), [2025, 2026, 2027]);
      },
      search,
    });
    const urls: string[] = [];
    fragment.sandbox.fetch = async (url: string) => {
      urls.push(url);
      return { ok: true, json: async () => ({ items: [], categories: [] }) };
    };
    await fragment.scope.loadDashboardData();
    return Object.fromEntries(new URLSearchParams(urls[0]!.split('?')[1]));
  };
  const now = new Date();
  const today = { month: String(now.getMonth() + 1), year: String(now.getFullYear()) };

  it.each([
    ['a year the list lacks', '?month=3&year=2024', { month: '3', year: '2024' }],
    ['a month and a year that cannot be', '?month=13&year=1999', today],
    ['fractions', '?month=1.5&year=2024.5', today],
    ['trailing text', '?month=3abc&year=2024x', today],
  ])('asks for a real period with %s', async (_case, search, period) => {
    expect(await asked(search)).toMatchObject(period);
  });

  it('asks for the current period in a year past the list', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2028, 4, 10) });
    try {
      expect(await asked('')).toMatchObject({ month: '5', year: '2028' });
    } finally {
      vi.useRealTimers();
    }
  });
});
