import { describe, expect, it } from 'vitest';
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
