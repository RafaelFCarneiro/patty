import { describe, expect, it } from 'vitest';
import { conflict, validation } from '../../../src/models/error.js';
import { transactionErrors } from '../../../src/models/transaction.js';
import { contract, PATH, STATUS } from './api-contract.js';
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
import { LANGUAGES, loadPage, tableOf, messagesOf, fill, type Fragment } from './fragment-sandbox.js';

// ui/dashboards/overview.html against the API: what it asks for, what it reads of each answer and how it words each
// refusal of confirming a pending entry.

const FIRST_PAGE = { items: [INCOME_TRANSACTION, TRANSACTION], nextCursor: 'page-2' };
const LAST_PAGE = { items: [CARD_TRANSACTION, PENDING_TRANSACTION] };

const apiOfAnAccountAndACard = () =>
  contract()
    .serve('GET', PATH.accounts, [ACCOUNT])
    .serve('GET', PATH.balances, BALANCES)
    .serve('GET', PATH.cards, [CREDIT_CARD])
    .serve('GET', PATH.transactions, (url: string) => (url.includes('cursor=') ? LAST_PAGE : FIRST_PAGE))
    .serve('GET', PATH.bills, BILL_VIEW);

const pageWith = (locale: string, api = apiOfAnAccountAndACard()) => {
  const { fragment } = loadPage('overview', locale, api);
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
    api.serve('POST', PATH.confirm, TRANSACTION);
    await fragment.sandbox.overviewPage.confirmPendingTransaction('tx-pending', 'Rent');
    expect(api.writes).toEqual([{ method: 'POST', url: '/api/transactions/tx-pending/confirm' }]);
    expect(api.violations()).toEqual([]);
  });
});

describe.each(LANGUAGES)('overview.html in %s words every refusal of a confirmation', (tag, key) => {
  const refused = async (status: number, error: unknown) => {
    const { fragment, api } = pageWith(tag);
    api.refuse('POST', PATH.confirm, status, error);
    await fragment.sandbox.overviewPage.confirmPendingTransaction('tx-pending', 'Rent');
    expect(api.violations()).toEqual([]);
    return { fragment, messages: messagesOf(fragment), api };
  };
  const failed = (fragment: Fragment, message: string) =>
    fill(tableOf(fragment, key).toast_confirm_error as string, { message });

  it('shows the reasons of a validation refusal, such as a date still in the future', async () => {
    const issues = ['cannot confirm a transaction dated 2099-01-01: it is in the future'];
    const { fragment, messages } = await refused(STATUS.unprocessable, validation(issues));
    expect(messages).toEqual([failed(fragment, issues.join(' '))]);
  });

  it('says the entry no longer exists when it is gone', async () => {
    const { fragment, messages } = await refused(STATUS.notFound, transactionErrors.notFound(PENDING_TRANSACTION.id));
    expect(messages).toEqual([failed(fragment, tableOf(fragment, key).error_confirm_unknown as string)]);
  });

  it('asks to try again after a concurrent update', async () => {
    const { fragment, messages } = await refused(STATUS.conflict, conflict);
    expect(messages).toEqual([failed(fragment, tableOf(fragment, key).error_confirm_conflict as string)]);
  });

  it('shows the operation a refusal names as the way to do it', async () => {
    const issues = ['cannot edit amount/date of a transfer at confirm'];
    const hint = 'use PATCH /api/accounts/transactions/:id';
    const { fragment, messages } = await refused(STATUS.unprocessable, { ...validation(issues), hint });
    expect(messages).toEqual([failed(fragment, `${issues[0]} ${hint}`)]);
  });

  it('keeps its generic words for a refusal that says nothing more', async () => {
    const { fragment, messages } = await refused(STATUS.unprocessable, validation([]));
    expect(messages).toEqual([failed(fragment, tableOf(fragment, key).error_confirm_fallback as string)]);
  });
});
