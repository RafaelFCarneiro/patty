import { describe, expect, it } from 'vitest';
import { contract } from './api-contract.js';
import {
  ACCOUNT,
  CARD_TRANSACTION,
  CATEGORY,
  PENDING_TRANSACTION,
  PENDING_TRANSFER,
  TRANSACTION,
} from './api-examples.js';
import { LANGUAGES, loadFragment } from './fragment-sandbox.js';

// ui/dashboards/pending.html against the API: what it asks for, what it reads of each answer, what its confirmation
// sends and how it words each refusal of a confirmation or a delete.
type Fragment = ReturnType<typeof loadFragment>;

const submit = { preventDefault() {} };
const CONFIRM = '/api/transactions/:id/confirm';
const TRANSACTIONS = '/api/transactions';
const DELETE_ACCOUNT_TX = '/api/accounts/transactions/:id';
const DELETE_CARD_TX = '/api/credit-cards/transactions/:id';
const PENDING_CARD_TRANSACTION = { ...CARD_TRANSACTION, status: 'pending', date: '2026-07-21' };
const FIRST_PAGE = { items: [PENDING_TRANSACTION, PENDING_TRANSFER], nextCursor: 'page-2' };
const LAST_PAGE = { items: [PENDING_CARD_TRANSACTION] };

const tableOf = (fragment: Fragment, key: string) => fragment.scope.TRANSLATIONS[key] as Record<string, string>;
const messagesOf = (fragment: Fragment) => fragment.toasts.map((toast) => toast.message);
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, () => value), template);

const apiOfPendingEntries = () =>
  contract()
    .serve('GET', '/api/categories', [CATEGORY])
    .serve('GET', '/api/accounts', [ACCOUNT])
    .serve('GET', TRANSACTIONS, (url: string) => (url.includes('cursor=') ? LAST_PAGE : FIRST_PAGE));

const pageWith = (locale: string, api = apiOfPendingEntries()) => {
  const fragment = loadFragment('pending', { locale });
  fragment.sandbox.fetch = api.fetch;
  fragment.sandbox.confirm = () => true;
  return { fragment, api };
};

// What the user does: opens the confirmation of a row, edits the fields (or not) and submits.
const confirm = (fragment: Fragment, row: typeof PENDING_TRANSACTION, edits: Record<string, string> = {}) => {
  fragment.sandbox.pendingPage.confirmTx(row.id, row.description, row.date, row.amount);
  Object.entries(edits).forEach(([id, value]) => {
    fragment.document.getElementById(id).value = value;
  });
  return fragment.sandbox.pendingPage.handleConfirmSubmit(submit);
};
const confirmRow = (fragment: Fragment) => confirm(fragment, PENDING_TRANSACTION);
const deleteRow = (fragment: Fragment, row = PENDING_TRANSACTION) => {
  fragment.scope.allTransactions = [row];
  return fragment.sandbox.pendingPage.deleteTx(row.id, row.description);
};

describe('pending.html talks to the API in its real shapes', () => {
  it('asks only for what each route takes, and reads only fields their schemas have', async () => {
    const { fragment, api } = pageWith('en-US');
    await fragment.scope.fetchDropdownData();
    await fragment.scope.fetchDashboardData();
    expect(fragment.scope.allTransactions).toHaveLength(3);
    expect(api.sent.some((request) => request.url.includes('status=pending'))).toBe(true);
    expect(api.violations()).toEqual([]);
  });

  it('confirms a pending entry with the date and amount the user changed, and only those', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('POST', CONFIRM, TRANSACTION);
    await confirm(fragment, PENDING_TRANSACTION, { 'confirm-tx-amount': '20' });
    await confirm(fragment, PENDING_TRANSACTION, { 'confirm-tx-date': '2026-07-06' });
    expect(api.writes.map((request) => request.body)).toEqual([{ amount: 20 }, { date: '2026-07-06' }]);
    expect(api.violations()).toEqual([]);
  });

  it('confirms a pending transfer as it stands: the route refuses an amount or a date on a transfer', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('POST', CONFIRM, TRANSACTION);
    await confirm(fragment, PENDING_TRANSFER);
    expect(api.writes).toEqual([{ method: 'POST', url: `/api/transactions/${PENDING_TRANSFER.id}/confirm`, body: {} }]);
    expect(api.violations()).toEqual([]);
  });

  it('deletes an account entry and a card entry each through its own route, confirmed', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('DELETE', DELETE_ACCOUNT_TX, { deleted: true, transaction: TRANSACTION });
    api.serve('DELETE', DELETE_CARD_TX, { deleted: true, transaction: TRANSACTION });
    await deleteRow(fragment);
    await deleteRow(fragment, PENDING_CARD_TRANSACTION as typeof PENDING_TRANSACTION);
    expect(api.writes.map((request) => request.url)).toEqual([
      `/api/accounts/transactions/${PENDING_TRANSACTION.id}?confirm=true`,
      `/api/credit-cards/transactions/${PENDING_CARD_TRANSACTION.id}?confirm=true`,
    ]);
    expect(api.violations()).toEqual([]);
  });
});

describe.each(LANGUAGES)('pending.html in %s words every refusal', (tag, key) => {
  const refused = async (
    run: (fragment: Fragment) => Promise<unknown>,
    method: string,
    path: string,
    status: number,
    error: unknown,
  ) => {
    const { fragment, api } = pageWith(tag);
    api.refuse(method, path, status, error);
    await run(fragment);
    return { fragment, messages: messagesOf(fragment), api };
  };
  const failed = (fragment: Fragment, toastKey: string, message: string) =>
    fill(tableOf(fragment, key)[toastKey] as string, { message });
  const unknownTransaction = { code: 'unknown_transaction', id: PENDING_TRANSACTION.id };

  describe('of a confirmation', () => {
    it('shows the reasons of a validation refusal, such as a date still in the future', async () => {
      const issues = ['cannot confirm a transaction dated 2099-01-01: it is in the future'];
      const { fragment, messages, api } = await refused(confirmRow, 'POST', CONFIRM, 422, {
        code: 'validation',
        issues,
      });
      expect(messages).toEqual([failed(fragment, 'toast_confirm_error', issues.join(' '))]);
      expect(api.violations()).toEqual([]);
    });

    it('shows the operation a refusal names as the way to do it', async () => {
      const issues = ['cannot edit amount/date of a transfer at confirm'];
      const { fragment, messages } = await refused(confirmRow, 'POST', CONFIRM, 422, {
        code: 'validation',
        issues,
        hint: 'use PATCH /api/accounts/transactions/:id',
      });
      expect(messages).toEqual([
        failed(fragment, 'toast_confirm_error', `${issues[0]} use PATCH /api/accounts/transactions/:id`),
      ]);
    });

    it('says the entry no longer exists when it is gone', async () => {
      const { fragment, messages } = await refused(confirmRow, 'POST', CONFIRM, 404, unknownTransaction);
      expect(messages).toEqual([
        failed(fragment, 'toast_confirm_error', tableOf(fragment, key).error_confirm_unknown as string),
      ]);
    });

    it('asks to try again after a concurrent update', async () => {
      const { fragment, messages } = await refused(confirmRow, 'POST', CONFIRM, 409, { code: 'conflict' });
      expect(messages).toEqual([
        failed(fragment, 'toast_confirm_error', tableOf(fragment, key).error_confirm_conflict as string),
      ]);
    });
  });

  describe('of a delete', () => {
    it('shows the reasons and the hint of a validation refusal, such as a bill payment', async () => {
      const issues = ['a bill payment cannot be edited or deleted here; revert the payment instead'];
      const { fragment, messages, api } = await refused(deleteRow, 'DELETE', DELETE_ACCOUNT_TX, 422, {
        code: 'validation',
        issues,
        hint: 'use POST /api/bills/revert',
      });
      expect(messages).toEqual([failed(fragment, 'toast_delete_error', `${issues[0]} use POST /api/bills/revert`)]);
      expect(api.violations()).toEqual([]);
    });

    it('says the entry no longer exists when it is gone', async () => {
      const { fragment, messages } = await refused(deleteRow, 'DELETE', DELETE_ACCOUNT_TX, 404, unknownTransaction);
      expect(messages).toEqual([
        failed(fragment, 'toast_delete_error', tableOf(fragment, key).error_delete_unknown as string),
      ]);
    });

    it('asks to try again after a concurrent update', async () => {
      const { fragment, messages } = await refused(deleteRow, 'DELETE', DELETE_ACCOUNT_TX, 409, { code: 'conflict' });
      expect(messages).toEqual([
        failed(fragment, 'toast_delete_error', tableOf(fragment, key).error_delete_conflict as string),
      ]);
    });
  });
});
