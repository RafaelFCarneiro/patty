import { describe, expect, it } from 'vitest';
import { contract } from './api-contract.js';
import { BUDGET_STATUS, CARD_TRANSACTION, INCOME_TRANSACTION, TRANSACTION } from './api-examples.js';
import { loadFragment } from './fragment-sandbox.js';

// ui/dashboards/budget.html against the API: it only reads, so what it asks for and what it reads of the answers.
const STATUS = '/api/budgets/status';
const TRANSACTIONS = '/api/transactions';
const FIRST_PAGE = { items: [INCOME_TRANSACTION, TRANSACTION], nextCursor: 'page-2' };
const LAST_PAGE = { items: [CARD_TRANSACTION] };

const html = (fragment: ReturnType<typeof loadFragment>, id: string) =>
  fragment.document.getElementById(id).innerHTML as string;

const loadedPage = async () => {
  const api = contract()
    .serve('GET', STATUS, BUDGET_STATUS)
    .serve('GET', TRANSACTIONS, (url: string) => (url.includes('cursor=') ? LAST_PAGE : FIRST_PAGE));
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
    expect(requests.filter((url) => url === TRANSACTIONS).length).toBeGreaterThanOrEqual(2);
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
