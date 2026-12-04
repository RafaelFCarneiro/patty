import { describe, expect, it } from 'vitest';
import { contract } from './api-contract.js';
import {
  ACCOUNT,
  BALANCES,
  BILL_VIEW,
  CARD_TRANSACTION,
  CREDIT_CARD,
  INCOME_TRANSACTION,
  PENDING_TRANSACTION,
  TRANSACTION,
} from './api-examples.js';
import { LANGUAGES, loadFragment } from './fragment-sandbox.js';

// ui/dashboards/overview.html against the API: what it asks for, what it reads of each answer and how it words each
// refusal of confirming a pending entry.
type Fragment = ReturnType<typeof loadFragment>;

const CONFIRM = '/api/transactions/:id/confirm';
const TRANSACTIONS = '/api/transactions';
const FIRST_PAGE = { items: [INCOME_TRANSACTION, TRANSACTION], nextCursor: 'page-2' };
const LAST_PAGE = { items: [CARD_TRANSACTION, PENDING_TRANSACTION] };

const tableOf = (fragment: Fragment, key: string) => fragment.scope.TRANSLATIONS[key] as Record<string, string>;
const messagesOf = (fragment: Fragment) => fragment.toasts.map((toast) => toast.message);
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, () => value), template);

const apiOfAnAccountAndACard = () =>
  contract()
    .serve('GET', '/api/accounts', [ACCOUNT])
    .serve('GET', '/api/accounts/balances', BALANCES)
    .serve('GET', '/api/credit-cards', [CREDIT_CARD])
    .serve('GET', TRANSACTIONS, (url: string) => (url.includes('cursor=') ? LAST_PAGE : FIRST_PAGE))
    .serve('GET', '/api/bills', BILL_VIEW);

const pageWith = (locale: string, api = apiOfAnAccountAndACard()) => {
  const fragment = loadFragment('overview', { locale });
  fragment.sandbox.fetch = api.fetch;
  return { fragment, api };
};

describe('overview.html talks to the API in its real shapes', () => {
  it('asks only for what each route takes, and reads only fields its schemas have', async () => {
    const { fragment, api } = pageWith('en-US');
    await fragment.scope.loadDashboardData();
    expect(fragment.document.getElementById('widget-accounts-body').innerHTML).toContain('Main');
    expect(fragment.document.getElementById('widget-cards-body').innerHTML).toContain('Visa');
    expect(api.sent.some((request) => request.url.includes('cursor=page-2'))).toBe(true);
    expect(api.violations()).toEqual([]);
  });

  it('confirms a pending entry by its id, with no body', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('POST', CONFIRM, TRANSACTION);
    await fragment.sandbox.overviewPage.confirmPendingTransaction('tx-pending', 'Rent');
    expect(api.writes).toEqual([{ method: 'POST', url: '/api/transactions/tx-pending/confirm' }]);
    expect(api.violations()).toEqual([]);
  });
});

describe.each(LANGUAGES)('overview.html in %s words every refusal of a confirmation', (tag, key) => {
  const refused = async (status: number, error: unknown) => {
    const { fragment, api } = pageWith(tag);
    api.refuse('POST', CONFIRM, status, error);
    await fragment.sandbox.overviewPage.confirmPendingTransaction('tx-pending', 'Rent');
    return { fragment, messages: messagesOf(fragment), api };
  };
  const failed = (fragment: Fragment, message: string) =>
    fill(tableOf(fragment, key).toast_confirm_error as string, { message });

  it('shows the reasons of a validation refusal, such as a date still in the future', async () => {
    const issues = ['cannot confirm a transaction dated 2099-01-01: it is in the future'];
    const { fragment, messages, api } = await refused(422, { code: 'validation', issues });
    expect(messages).toEqual([failed(fragment, issues.join(' '))]);
    expect(api.violations()).toEqual([]);
  });

  it('says the entry no longer exists when it is gone', async () => {
    const { fragment, messages, api } = await refused(404, { code: 'unknown_transaction', id: 'tx-pending' });
    expect(messages).toEqual([failed(fragment, tableOf(fragment, key).error_confirm_unknown as string)]);
    expect(api.violations()).toEqual([]);
  });

  it('asks to try again after a concurrent update', async () => {
    const { fragment, messages } = await refused(409, { code: 'conflict' });
    expect(messages).toEqual([failed(fragment, tableOf(fragment, key).error_confirm_conflict as string)]);
  });

  it('keeps its generic words for a refusal that says nothing more', async () => {
    const { fragment, messages } = await refused(422, { code: 'validation', issues: [] });
    expect(messages).toEqual([failed(fragment, tableOf(fragment, key).error_confirm_fallback as string)]);
  });
});
