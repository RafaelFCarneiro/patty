import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { billPeriodFor } from '../../../src/logic/bill.js';
import { billErrors } from '../../../src/models/bill.js';
import { cardErrors, CreditCardSchema } from '../../../src/models/credit-card.js';
import { ambiguous, conflict, notFound, validation } from '../../../src/models/error.js';
import { withRouteHint } from '../../../src/diplomat/http/remedy.js';
import { transactionErrors } from '../../../src/models/transaction.js';
import { contract, PATH, STATUS, TEST_CONFIRMATION } from './api-contract.js';
import {
  ACCOUNT,
  BILL_VIEW,
  CARD_PURCHASE_REPLAY,
  CARD_PURCHASE_RESULT,
  CATEGORY,
  CREDIT_CARD,
  SETTLED_BILL,
  TRANSACTION,
} from './api-examples.js';
import {
  LANGUAGES,
  loadFragment,
  makeSessionStorage,
  submit,
  tableOf,
  messagesOf,
  type Fragment,
  later,
  fill,
} from './fragment-sandbox.js';

// ui/dashboards/cards.html against the API: what each write sends, what the page reads of each answer and how it
// words each refusal. `fetch` is the contract's: every request is checked against its route's schemas.

const TX_ID = 'tx-card';
const PURCHASE_FIELDS = ['add-desc', 'add-amount', 'add-category', 'add-note', 'add-tags'];

const set = (fragment: Fragment, values: Record<string, string>) =>
  Object.entries(values).forEach(([id, value]) => {
    fragment.document.getElementById(id).value = value;
  });

const apiOfACard = () =>
  contract()
    .serve('GET', PATH.cards, [CREDIT_CARD])
    .serve('GET', PATH.accounts, [ACCOUNT])
    .serve('GET', PATH.categories, [CATEGORY])
    .serve('GET', PATH.bills, BILL_VIEW);

const pageWith = (locale: string, api = apiOfACard(), card: Record<string, unknown> = CREDIT_CARD) => {
  const fragment = loadFragment('cards', { locale, sessionStorage: makeSessionStorage() });
  fragment.sandbox.fetch = api.fetch;
  fragment.sandbox.confirm = () => true;
  set(fragment, { 'month-select': '7', 'year-select': '2026' });
  // The stub form does not clear its fields; a browser's reset does.
  fragment.document.getElementById('form-add-tx').reset = () =>
    set(fragment, Object.fromEntries(PURCHASE_FIELDS.map((id) => [id, ''])));
  fragment.scope.activeCard = card;
  fragment.scope.creditCards = [card];
  fragment.scope.accounts = [ACCOUNT];
  fragment.scope.currentBill = BILL_VIEW;
  fragment.scope.loadBillDetails = async () => undefined;
  return { fragment, api };
};

// What the user does for each write, with every field of its form filled.
const addPurchase = (fragment: Fragment, extra: Record<string, string> = {}) => {
  fragment.sandbox.cardsPage.openAddTxModal();
  set(fragment, {
    'add-desc': 'Groceries',
    'add-amount': '30',
    'add-date': '2026-07-05',
    'add-category': 'Housing',
    'add-bill-cycle': 'auto',
    'add-note': '',
    'add-tags': '',
    ...extra,
  });
  return fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
};
const addCard = (fragment: Fragment, extra: Record<string, string> = {}) => {
  set(fragment, {
    'card-add-name': 'Master',
    'card-add-limit': '2000',
    'card-add-closing-day': '3',
    'card-add-due-day': '13',
    'card-add-currency': 'USD',
    'card-add-payment-account': '',
    ...extra,
  });
  return fragment.sandbox.cardsPage.handleAddCardSubmit(submit);
};
const editCard = (fragment: Fragment, extra: Record<string, string> = {}) => {
  set(fragment, {
    'card-edit-name': CREDIT_CARD.name,
    'card-edit-limit': '1500',
    'card-edit-closing-day': '6',
    'card-edit-due-day': '16',
    'card-edit-payment-account': '',
    ...extra,
  });
  return fragment.sandbox.cardsPage.handleEditCardSubmit(submit);
};
const reassign = (fragment: Fragment) => {
  set(fragment, { 'reassign-tx-id': TX_ID, 'reassign-cycle': '8_2026' });
  return fragment.sandbox.cardsPage.handleReassignSubmit(submit);
};
const confirmCharge = (fragment: Fragment) => {
  set(fragment, {
    'confirm-tx-id': TX_ID,
    'confirm-tx-date': '2026-07-06',
    'confirm-tx-amount': '31',
  });
  return fragment.sandbox.cardsPage.handleConfirmSubmit(submit);
};
const deleteCharge = (fragment: Fragment) => fragment.sandbox.cardsPage.deleteTx(TX_ID, 'Groceries');
const payBill = async (fragment: Fragment) => {
  await fragment.sandbox.cardsPage.openPayModal();
  set(fragment, { 'pay-account': ACCOUNT.name, 'pay-date': '2026-07-10', 'pay-amount': '12.5' });
  return fragment.sandbox.cardsPage.handlePaySubmit(submit);
};
const revertPayment = (fragment: Fragment) => fragment.scope.submitRevert('tx-payment');

type Write = {
  write: string;
  run: (fragment: Fragment) => Promise<unknown>;
  method: string;
  path: string;
  url: string;
  status: number;
  answer: unknown;
  failure: string;
  fallback: string;
};
const WRITES: Write[] = [
  {
    write: 'adds a purchase',
    run: addPurchase,
    method: 'POST',
    path: PATH.purchases,
    url: PATH.purchases,
    status: STATUS.created,
    answer: CARD_PURCHASE_RESULT,
    failure: 'toast_purchase_error',
    fallback: 'purchase_create_fallback',
  },
  {
    write: 'adds a card',
    run: addCard,
    method: 'POST',
    path: PATH.cards,
    url: PATH.cards,
    status: STATUS.created,
    answer: CREDIT_CARD,
    failure: 'toast_card_create_error',
    fallback: 'card_create_fallback',
  },
  {
    write: 'edits a card',
    run: editCard,
    method: 'PATCH',
    path: PATH.cardByName,
    url: `${PATH.cards}/${CREDIT_CARD.name}`,
    status: STATUS.ok,
    answer: CREDIT_CARD,
    failure: 'toast_card_update_error',
    fallback: 'card_update_fallback',
  },
  {
    write: 'moves a charge to another bill',
    run: reassign,
    method: 'PATCH',
    path: PATH.cardTx,
    url: `${PATH.cards}/transactions/${TX_ID}`,
    status: STATUS.ok,
    answer: TRANSACTION,
    failure: 'toast_reassign_error',
    fallback: 'reassign_fallback',
  },
  {
    write: 'confirms a charge',
    run: confirmCharge,
    method: 'POST',
    path: PATH.confirm,
    url: `/api/transactions/${TX_ID}/confirm`,
    status: STATUS.ok,
    answer: TRANSACTION,
    failure: 'toast_confirm_error',
    fallback: 'confirm_fallback',
  },
  {
    write: 'deletes a charge',
    run: deleteCharge,
    method: 'DELETE',
    path: PATH.cardTx,
    url: `${PATH.cards}/transactions/${TX_ID}`,
    status: STATUS.ok,
    answer: { deleted: true, transaction: TRANSACTION },
    failure: 'toast_delete_error',
    fallback: 'delete_fallback',
  },
  {
    write: 'pays a bill',
    run: payBill,
    method: 'POST',
    path: PATH.pay,
    url: PATH.pay,
    status: STATUS.ok,
    answer: SETTLED_BILL,
    failure: 'pay_error_toast',
    fallback: 'pay_error_fallback',
  },
  {
    write: 'reverts a payment',
    run: revertPayment,
    method: 'POST',
    path: PATH.revert,
    url: PATH.revert,
    status: STATUS.ok,
    answer: SETTLED_BILL,
    failure: 'revert_error_toast',
    fallback: 'revert_error_fallback',
  },
];

describe('cards.html talks to the API in its real shapes', () => {
  const loaded = async (bill: unknown) => {
    const api = apiOfACard().serve('GET', PATH.bills, bill);
    const fragment = loadFragment('cards', { sessionStorage: makeSessionStorage() });
    fragment.sandbox.fetch = api.fetch;
    set(fragment, { 'month-select': '7', 'year-select': '2026' });
    await fragment.scope.fetchInitialData();
    await later(30);
    return { fragment, api };
  };

  it('loads cards, accounts, categories and the bill through fields their schemas have', async () => {
    const { fragment, api } = await loaded(BILL_VIEW);
    expect(fragment.scope.creditCards).toHaveLength(1);
    expect(api.sent.some((request) => request.url.startsWith(PATH.bills))).toBe(true);
    expect(api.violations()).toEqual([]);
  });

  it('draws a paid bill with its payments, from the settled-bill fields', async () => {
    const payment = { id: 'tx-payment', date: '2026-07-10', amount: 12.5, account: ACCOUNT.name };
    const bill = { ...SETTLED_BILL, status: 'paid', paidAmount: 12.5, remaining: 0, payments: [payment] };
    const { fragment, api } = await loaded({ ...BILL_VIEW, bill });
    expect(fragment.document.getElementById('bill-paid-val').textContent).not.toBe('');
    expect(api.violations()).toEqual([]);
  });

  describe.each(WRITES)('$write', (write) => {
    const succeed = async () => {
      const { fragment, api } = pageWith('en-US');
      api.serve(write.method, write.path, write.answer, write.status);
      await write.run(fragment);
      return { fragment, api };
    };

    it('sends a request its route takes, and reads only fields its answer has', async () => {
      const { api } = await succeed();
      expect(api.writes.map(({ method, url }) => ({ method, url }))).toEqual([
        { method: write.method, url: write.url },
      ]);
      expect(api.violations()).toEqual([]);
    });

    it('reports the success', async () => {
      const { fragment } = await succeed();
      expect(fragment.toasts.map((toast) => toast.kind)).toEqual(['success']);
    });
  });
});

describe.each(LANGUAGES)('cards.html in %s shows a card without a limit as no limit', (tag) => {
  const { limit: _limit, ...schemaFields } = CREDIT_CARD;
  const WITHOUT_LIMIT = CreditCardSchema.parse(schemaFields);
  const NO_LIMIT = 'card-limit-value">—<';

  it('draws the carousel card with a dash, not a zero amount', async () => {
    const { fragment, api } = pageWith(tag, apiOfACard().serve('GET', PATH.cards, [WITHOUT_LIMIT]));
    await fragment.scope.loadCreditCards();
    expect(fragment.document.getElementById('cards-container').innerHTML).toContain(NO_LIMIT);
    expect(api.violations()).toEqual([]);
  });

  it('previews a blank limit of the add and the edit form with a dash', () => {
    const { fragment } = pageWith(tag);
    set(fragment, { 'card-add-name': 'Master', 'card-add-limit': '', 'card-edit-name': 'Visa', 'card-edit-limit': '' });
    fragment.sandbox.cardsPage.updateCardPreview();
    fragment.sandbox.cardsPage.updateCardEditPreview();
    expect(fragment.document.getElementById('card-preview-element').innerHTML).toContain(NO_LIMIT);
    expect(fragment.document.getElementById('card-edit-preview-element').innerHTML).toContain(NO_LIMIT);
  });
});

describe('cards.html deletes a charge and reverts a payment in two steps, the preview shown in between', () => {
  const PAYMENT = { id: 'tx-payment', date: '2026-07-10', amount: 12.5, account: ACCOUNT.name };

  const twoSteps = async (
    run: (fragment: Fragment) => Promise<unknown>,
    method: string,
    path: string,
    wouldDelete: unknown,
    answer: unknown,
    approves = true,
  ) => {
    const { fragment, api } = pageWith('en-US');
    const asked: string[] = [];
    fragment.sandbox.confirm = (question: string) => asked.push(question) > 0 && approves;
    api.previewFirst(method, path, wouldDelete).serve(method, path, answer);
    await run(fragment);
    expect(api.violations()).toEqual([]);
    return { fragment, api, asked };
  };

  it('deletes a charge: the previewed charge is asked about, then the confirmation it issued is sent', async () => {
    const { api, asked, fragment } = await twoSteps(deleteCharge, 'DELETE', PATH.cardTx, TRANSACTION, {
      deleted: true,
      transaction: TRANSACTION,
    });
    const url = `${PATH.cards}/transactions/${TX_ID}`;
    expect(api.writes).toEqual([
      { method: 'DELETE', url, body: {} },
      { method: 'DELETE', url, body: { confirmation: TEST_CONFIRMATION } },
    ]);
    expect(asked).toEqual([
      fill(tableOf(fragment, 'en').confirm_delete_charge as string, { description: TRANSACTION.description }),
    ]);
  });

  it('reverts a payment: asks about the previewed payment, then sends the revert with its confirmation', async () => {
    const { api, asked } = await twoSteps(
      revertPayment,
      'POST',
      PATH.revert,
      { card: CREDIT_CARD.name, month: 7, year: 2026, payment: PAYMENT },
      SETTLED_BILL,
    );
    const [preview, confirmed] = api.writes;
    expect(preview?.body).toMatchObject({ paymentId: 'tx-payment' });
    expect(preview?.body).not.toHaveProperty('confirmation');
    expect(confirmed?.body).toEqual({ ...(preview?.body as object), confirmation: TEST_CONFIRMATION });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(CREDIT_CARD.name);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('asks before reopening a paid bill with no payment to undo (yes: %s)', async (approves, writes) => {
    const { fragment, api } = pageWith('en-US');
    const asked: string[] = [];
    fragment.sandbox.confirm = (question: string) => asked.push(question) > 0 && approves;
    api.serve('POST', PATH.revert, SETTLED_BILL);
    await fragment.scope.submitRevert(undefined);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(CREDIT_CARD.name);
    expect(api.writes).toHaveLength(writes);
  });

  it('a no to the preview sends nothing more and says nothing', async () => {
    const { api, fragment } = await twoSteps(
      deleteCharge,
      'DELETE',
      PATH.cardTx,
      TRANSACTION,
      {
        deleted: true,
        transaction: TRANSACTION,
      },
      false,
    );
    expect(api.writes).toHaveLength(1);
    expect(fragment.toasts).toEqual([]);
  });
});

describe('cards.html lets a card go without a limit', () => {
  const CARDS_HTML = readFileSync(new URL('../../../ui/dashboards/cards.html', import.meta.url), 'utf-8');

  it.each(['card-add-limit', 'card-edit-limit'])('does not require the limit input %s', (id) => {
    const input = new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`).exec(CARDS_HTML)?.[0] ?? '';
    expect(input).toContain(`id="${id}"`);
    expect(input).not.toMatch(/\srequired\b/);
  });
});

describe('cards.html sends only what its routes take', () => {
  const sent = async (run: (fragment: Fragment) => Promise<unknown>, answer: Write, card = CREDIT_CARD) => {
    const { fragment, api } = pageWith('en-US', apiOfACard(), card);
    api.serve(answer.method, answer.path, answer.answer, answer.status);
    await run(fragment);
    return api.writes[0]?.body as Record<string, unknown>;
  };
  const purchases = WRITES[0] as Write;
  const edits = WRITES[2] as Write;

  it('a purchase carries no idempotency key, which the server derives, and no empty note', async () => {
    const body = await sent((fragment) => addPurchase(fragment), purchases);
    expect(body).not.toHaveProperty('idempotencyKey');
    expect(body).not.toHaveProperty('note');
    expect(body).not.toHaveProperty('tags');
  });

  it('a purchase carries the note and the tags the user typed, and an explicit bill cycle', async () => {
    const body = await sent(
      (fragment) =>
        addPurchase(fragment, { 'add-note': 'monthly', 'add-tags': 'food, home', 'add-bill-cycle': '8_2026' }),
      purchases,
    );
    expect(body).toMatchObject({ note: 'monthly', tags: ['food', 'home'], billMonth: 8, billYear: 2026 });
  });

  it('a purchase carries the token of its open form: a resubmit repeats it, a new form has a new one', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('POST', PATH.purchases, CARD_PURCHASE_RESULT, STATUS.created);
    await addPurchase(fragment);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    await addPurchase(fragment);
    const tokens = api.writes.map((request) => (request.body as { discriminator?: string }).discriminator);
    expect(tokens[0]).toBeTruthy();
    expect(tokens[1]).toBe(tokens[0]);
    expect(tokens[2]).not.toBe(tokens[0]);
    expect(api.violations()).toEqual([]);
  });

  const tokenOf = (request: { body: unknown }) => (request.body as { discriminator?: string }).discriminator;
  const reopen = (fragment: Fragment) => {
    fragment.sandbox.cardsPage.openAddTxModal();
    set(fragment, { 'add-desc': 'Fuel', 'add-amount': '10', 'add-category': 'Housing' });
    return fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
  };

  it('a purchase with no reply is kept: reopened with its values and token, it is resent as is', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment, { 'add-note': 'monthly', 'add-tags': 'food, home' });
    fragment.sandbox.cardsPage.openAddTxModal();
    expect(fragment.document.getElementById('add-desc').value).toBe('Groceries');
    expect(fragment.document.getElementById('add-note').value).toBe('monthly');
    expect(fragment.document.getElementById('add-tags').value).toBe('food, home');
    expect(fragment.document.getElementById('add-tx-retained').style.display).toBe('');
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes).toHaveLength(2);
    expect(tokenOf(api.writes[1] as never)).toBe(tokenOf(api.writes[0] as never));
    expect(api.writes[1]?.body).toEqual(api.writes[0]?.body);
    expect(messagesOf(fragment).at(-1)).toBe(
      fill(tableOf(fragment, 'en').toast_purchase_replayed as string, { description: 'Groceries' }),
    );
    expect(api.violations()).toEqual(['POST /api/credit-cards/purchases: no answer was given for this route']);
  });

  it('a kept purchase is resent exactly as it was first sent, whatever the form now says', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment, { 'add-note': 'monthly', 'add-bill-cycle': '8_2026' });
    fragment.sandbox.cardsPage.openAddTxModal();
    const locked = PURCHASE_FIELDS.map((id) => fragment.document.getElementById(id).disabled);
    expect(locked.every(Boolean)).toBe(true);
    set(fragment, { 'add-desc': 'Fuel', 'add-amount': '99', 'add-date': '2026-07-20', 'add-bill-cycle': 'auto' });
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes[1]?.body).toEqual(api.writes[0]?.body);
    expect(api.writes[1]?.body).toMatchObject({ description: 'Groceries', amount: 30, billMonth: 8, billYear: 2026 });
  });

  it('the fields are editable again once the user asks for a new purchase', async () => {
    const { fragment } = pageWith('en-US');
    await addPurchase(fragment);
    const disabled = () => PURCHASE_FIELDS.map((id) => fragment.document.getElementById(id).disabled);
    fragment.sandbox.cardsPage.openAddTxModal();
    expect(disabled().every(Boolean)).toBe(true);
    fragment.sandbox.cardsPage.startNewPurchase();
    expect(disabled().some(Boolean)).toBe(false);
  });

  it('a kept purchase keeps its bill cycle when the month on screen has changed', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment, { 'add-bill-cycle': '7_2026' });
    set(fragment, { 'month-select': '10' });
    const select = fragment.document.getElementById('add-bill-cycle');
    select.children.length = 0; // a browser empties the options when the form rewrites them; the stub does not
    fragment.sandbox.cardsPage.openAddTxModal();
    const cycles = select.children.map((option) => option.value);
    expect(cycles).toContain('7_2026');
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes[1]?.body).toMatchObject({ billMonth: 7, billYear: 2026 });
    expect(api.writes[1]?.body).toEqual(api.writes[0]?.body);
  });

  it('an automatic cycle follows the closing day the card has at the first send, not at opening', async () => {
    const { fragment, api } = pageWith('en-US', apiOfACard(), { ...CREDIT_CARD, closingDay: 10 });
    api.serve('GET', PATH.cards, [{ ...CREDIT_CARD, closingDay: 5 }]);
    api.serve('POST', PATH.purchases, CARD_PURCHASE_RESULT, STATUS.created);
    fragment.sandbox.cardsPage.openAddTxModal();
    fragment.sandbox.onAppDataChanged(['creditCard']);
    await later(20);
    await fillAndSubmit(fragment);
    const { month, year } = billPeriodFor('2026-07-05', 5, 1);
    expect(api.writes[0]?.body).toMatchObject({ billMonth: month, billYear: year });
    expect([month, year]).toEqual([8, 2026]);
  });

  it('an automatic cycle is pinned at the first send: a changed closing day does not move the resend', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment, { 'add-date': '2026-07-05' });
    fragment.scope.activeCard = { ...CREDIT_CARD, closingDay: 10 };
    fragment.sandbox.cardsPage.openAddTxModal();
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes[0]?.body).toMatchObject({ billMonth: 8, billYear: 2026 });
    expect(api.writes[1]?.body).toEqual(api.writes[0]?.body);
  });

  it.each([
    ['2026-07-04', 5],
    ['2026-07-05', 5],
    ['2026-07-06', 5],
    ['2026-12-20', 15],
    ['2026-12-14', 15],
    ['2026-01-31', 31],
    ['2026-02-01', 1],
  ])('an automatic cycle for %s with closing day %i is the one the server gives', async (date, closingDay) => {
    const { fragment, api } = pageWith('en-US', apiOfACard(), { ...CREDIT_CARD, closingDay });
    api.serve('POST', PATH.purchases, CARD_PURCHASE_RESULT, STATUS.created);
    await addPurchase(fragment, { 'add-date': date as string });
    const { month, year } = billPeriodFor(date as string, closingDay as number, 1);
    expect(api.writes[0]?.body).toMatchObject({ billMonth: month, billYear: year });
  });

  const SECOND_CARD = { ...CREDIT_CARD, id: 'card-2', name: 'Second' };
  const refreshedPage = (second: Record<string, unknown> = SECOND_CARD) => {
    const api = apiOfACard().serve('GET', PATH.cards, [CREDIT_CARD, second]);
    return pageWith('en-US', api, second);
  };
  const liveRefresh = async (fragment: Fragment) => {
    fragment.sandbox.onAppDataChanged(['transaction']);
    await later(20);
    expect((fragment.scope.activeCard as { id: string }).id).toBe(CREDIT_CARD.id);
  };
  const fillAndSubmit = (fragment: Fragment) => {
    set(fragment, {
      'add-desc': 'Groceries',
      'add-amount': '30',
      'add-date': '2026-07-05',
      'add-category': 'Housing',
      'add-bill-cycle': 'auto',
    });
    return fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
  };

  it('a purchase goes to the card its form was opened for, even if a live refresh selects another', async () => {
    const { fragment, api } = refreshedPage();
    api.serve('POST', PATH.purchases, CARD_PURCHASE_RESULT, STATUS.created);
    fragment.sandbox.cardsPage.openAddTxModal();
    await liveRefresh(fragment);
    await fillAndSubmit(fragment);
    expect(api.writes[0]?.body).toMatchObject({ card: 'Second' });
    expect(api.violations()).toEqual([]);
  });

  it('a kept purchase is resent to its own card after a live refresh, as first sent', async () => {
    const { fragment, api } = refreshedPage();
    fragment.sandbox.cardsPage.openAddTxModal();
    await fillAndSubmit(fragment);
    fragment.sandbox.cardsPage.openAddTxModal();
    await liveRefresh(fragment);
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes[0]?.body).toMatchObject({ card: 'Second' });
    expect(api.writes[1]?.body).toEqual(api.writes[0]?.body);
  });

  it('a new purchase keeps the amount precision of the card its form is for after a live refresh', async () => {
    const { fragment } = refreshedPage({ ...SECOND_CARD, currency: 'BTC' });
    fragment.sandbox.cardsPage.openAddTxModal();
    await fillAndSubmit(fragment);
    fragment.sandbox.cardsPage.openAddTxModal();
    await liveRefresh(fragment);
    fragment.sandbox.cardsPage.startNewPurchase();
    const amount = fragment.document.getElementById('add-amount');
    expect([amount.step, amount.min]).toEqual(['0.00000001', '0.00000001']);
  });

  it("a kept purchase is resent under its card's current name, not the name of the first send", async () => {
    const renamed = { ...SECOND_CARD, name: 'Renamed' };
    const { fragment, api } = refreshedPage();
    fragment.sandbox.cardsPage.openAddTxModal();
    await fillAndSubmit(fragment);
    api.serve('GET', PATH.cards, [CREDIT_CARD, renamed, { ...SECOND_CARD, id: 'card-3' }]);
    fragment.sandbox.cardsPage.openAddTxModal();
    await liveRefresh(fragment);
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes[0]?.body).toMatchObject({ card: 'Second' });
    expect(api.writes[1]?.body).toEqual({ ...(api.writes[0]?.body as object), card: 'Renamed' });
  });

  it('a purchase for a card that is gone is not sent, even if another card took its name', async () => {
    const { fragment, api } = refreshedPage();
    fragment.sandbox.cardsPage.openAddTxModal();
    await fillAndSubmit(fragment);
    api.serve('GET', PATH.cards, [CREDIT_CARD, { ...SECOND_CARD, id: 'card-3' }]);
    fragment.sandbox.cardsPage.openAddTxModal();
    await liveRefresh(fragment);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes).toHaveLength(1);
    expect(messagesOf(fragment).at(-1)).toBe(tableOf(fragment, 'en').toast_purchase_card_gone);
    fragment.scope.activeCard = { ...SECOND_CARD, id: 'card-3' };
    fragment.sandbox.cardsPage.openAddTxModal();
    expect(fragment.document.getElementById('add-tx-retained').style.display).toBe('none');
  });

  const unreplied = (fragment: Fragment, status: number) => {
    const real = fragment.sandbox.fetch as (url: string, init?: unknown) => Promise<unknown>;
    fragment.sandbox.fetch = (url: string, init?: { method?: string }) =>
      init?.method === 'POST'
        ? Promise.resolve({ ok: false, status, json: () => Promise.reject(new Error('no body')) })
        : real(url, init);
    return real;
  };
  const keptAfter = async (fragment: Fragment) => {
    fragment.sandbox.cardsPage.openAddTxModal();
    return {
      shown: fragment.document.getElementById('add-tx-retained').style.display === '',
      locked: fragment.document.getElementById('add-desc').disabled === true,
    };
  };

  it('a purchase answered with a conflict is still unknown: kept, and its resend can be the replay', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment);
    api.refuse('POST', PATH.purchases, STATUS.conflict, conflict);
    await reopen(fragment);
    expect(await keptAfter(fragment)).toEqual({ shown: true, locked: true });
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    const tokens = api.writes.map((request) => (request.body as { discriminator?: string }).discriminator);
    expect(new Set(tokens).size).toBe(1);
    expect(api.writes).toHaveLength(3);
    expect(messagesOf(fragment).at(-1)).toBe(
      fill(tableOf(fragment, 'en').toast_purchase_replayed as string, { description: 'Groceries' }),
    );
  });

  it('a validation that names another operation depends on state: the attempt is kept for its resend', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment);
    api.refuse('POST', PATH.purchases, STATUS.unprocessable, withRouteHint(cardErrors.paidBillImmutable));
    await reopen(fragment);
    expect(await keptAfter(fragment)).toEqual({ shown: true, locked: true });
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    const tokens = api.writes.map((request) => (request.body as { discriminator?: string }).discriminator);
    expect(new Set(tokens).size).toBe(1);
    expect(messagesOf(fragment).at(-1)).toBe(
      fill(tableOf(fragment, 'en').toast_purchase_replayed as string, { description: 'Groceries' }),
    );
  });

  it.each([503, 429])('a %i with a validation body is still unknown: the status decides first', async (status) => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment);
    const real = fragment.sandbox.fetch as (url: string, init?: unknown) => Promise<unknown>;
    fragment.sandbox.fetch = (url: string, init?: { method?: string }) =>
      init?.method === 'POST'
        ? Promise.resolve({ ok: false, status, json: () => Promise.resolve({ error: validation(['boom']) }) })
        : real(url, init);
    fragment.sandbox.cardsPage.openAddTxModal();
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    fragment.sandbox.fetch = real;
    expect(await keptAfter(fragment)).toEqual({ shown: true, locked: true });
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(tokenOf(api.writes[1] as never)).toBe(tokenOf(api.writes[0] as never));
    expect(messagesOf(fragment).at(-1)).toBe(
      fill(tableOf(fragment, 'en').toast_purchase_replayed as string, { description: 'Groceries' }),
    );
  });

  it('a purchase answered with a server error is still unknown: kept, and its resend can be the replay', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment);
    const real = unreplied(fragment, 503);
    fragment.sandbox.cardsPage.openAddTxModal();
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    fragment.sandbox.fetch = real;
    expect(await keptAfter(fragment)).toEqual({ shown: true, locked: true });
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(api.writes).toHaveLength(2);
    expect(tokenOf(api.writes[1] as never)).toBe(tokenOf(api.writes[0] as never));
    expect(messagesOf(fragment).at(-1)).toBe(
      fill(tableOf(fragment, 'en').toast_purchase_replayed as string, { description: 'Groceries' }),
    );
  });

  it('a purchase the server refused as invalid ends its attempt: the form is new and editable', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment);
    api.refuse('POST', PATH.purchases, STATUS.unprocessable, validation([]));
    fragment.sandbox.cardsPage.openAddTxModal();
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(await keptAfter(fragment)).toEqual({ shown: false, locked: false });
    await reopen(fragment);
    expect(tokenOf(api.writes[2] as never)).not.toBe(tokenOf(api.writes[0] as never));
  });

  it('the kept note names the bill the purchase stays on', async () => {
    const { fragment } = pageWith('en-US');
    await addPurchase(fragment, { 'add-bill-cycle': '8_2026' });
    fragment.sandbox.cardsPage.openAddTxModal();
    expect(fragment.document.getElementById('add-tx-retained').textContent).toBe(
      'The last attempt may already be recorded; submitting again will not duplicate it, ' +
        'and it stays on the August 2026 bill.',
    );
  });

  it('a purchase that was recorded ends its attempt: the next form has a new token and no note', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('POST', PATH.purchases, CARD_PURCHASE_RESULT, STATUS.created);
    await addPurchase(fragment);
    await reopen(fragment);
    expect(fragment.document.getElementById('add-tx-retained').style.display).toBe('none');
    expect(tokenOf(api.writes[1] as never)).not.toBe(tokenOf(api.writes[0] as never));
    expect(api.violations()).toEqual([]);
  });

  it('a purchase the server refused with a body ends its attempt: the next form has a new token', async () => {
    const { fragment, api } = pageWith('en-US');
    api.refuse('POST', PATH.purchases, STATUS.unprocessable, validation([]));
    await addPurchase(fragment);
    await reopen(fragment);
    expect(tokenOf(api.writes[1] as never)).not.toBe(tokenOf(api.writes[0] as never));
    expect(api.violations()).toEqual([]);
  });

  it('a new purchase asked for by the user forgets the kept attempt: empty values and a new token', async () => {
    const { fragment, api } = pageWith('en-US');
    await addPurchase(fragment);
    fragment.sandbox.cardsPage.openAddTxModal();
    fragment.sandbox.cardsPage.startNewPurchase();
    expect(fragment.document.getElementById('add-desc').value).toBe('');
    expect(fragment.document.getElementById('add-tx-retained').style.display).toBe('none');
    api.serve('POST', PATH.purchases, CARD_PURCHASE_RESULT, STATUS.created);
    set(fragment, { 'add-desc': 'Fuel', 'add-amount': '10', 'add-category': 'Housing' });
    await fragment.sandbox.cardsPage.handleAddTxSubmit(submit);
    expect(tokenOf(api.writes[1] as never)).not.toBe(tokenOf(api.writes[0] as never));
    expect(api.violations()).toEqual(['POST /api/credit-cards/purchases: no answer was given for this route']);
  });

  it('a kept purchase belongs to its card: the form of another card starts fresh', async () => {
    const { fragment } = pageWith('en-US');
    await addPurchase(fragment);
    fragment.scope.activeCard = { ...CREDIT_CARD, id: 'other-card', name: 'Other' };
    fragment.sandbox.cardsPage.openAddTxModal();
    expect(fragment.document.getElementById('add-desc').value).toBe('');
    expect(fragment.document.getElementById('add-tx-retained').style.display).toBe('none');
  });

  it('a card added without a limit is sent without one, rather than with an empty limit', async () => {
    const body = await sent((fragment) => addCard(fragment, { 'card-add-limit': '' }), WRITES[1] as Write);
    expect(body).not.toHaveProperty('limit');
  });

  it('an edit of a card that has no limit keeps it without one, rather than sending an empty limit', async () => {
    const { limit: _limit, ...withoutLimit } = CREDIT_CARD;
    const body = await sent((fragment) => editCard(fragment, { 'card-edit-limit': '' }), edits, withoutLimit as never);
    expect(body).not.toHaveProperty('limit');
  });
});

describe.each(LANGUAGES)('cards.html in %s words every refusal the API sends', (tag, key) => {
  type Refusal = { status: number; error: unknown; shown: (t: Record<string, string>) => string };
  const issue = 'this bill is paid; its transactions cannot be added, removed, or reassigned';
  const hint = 'use POST /api/bills/revert';
  const candidates = ['Visa Gold'];
  const REFUSALS = {
    'a validation refusal': {
      status: STATUS.unprocessable,
      error: validation([issue]),
      shown: () => issue,
    },
    'a validation refusal that names the operation to use instead': {
      status: STATUS.unprocessable,
      error: { ...validation([issue]), hint },
      shown: () => `${issue} ${hint}`,
    },
    'a category of the wrong kind': {
      status: STATUS.unprocessable,
      error: {
        ...transactionErrors.categoryKindMismatch('expense', 'Salary', 'income'),
        hint: 'This category is for income',
      },
      shown: (t) => fill(t.error_category_kind_mismatch as string, { category: 'Salary' }),
    },
    'a card that is gone': {
      status: STATUS.notFound,
      error: notFound('card', 'Visa', []),
      shown: (t) => fill(t.error_unknown_card as string, { query: 'Visa' }),
    },
    'several cards of that name': {
      status: STATUS.conflict,
      error: ambiguous('card', 'Visa', candidates),
      shown: (t) => fill(t.error_ambiguous_card as string, { query: 'Visa', candidates: 'Visa Gold' }),
    },
    'a card name already taken': {
      status: STATUS.conflict,
      error: cardErrors.duplicateName('Master'),
      shown: (t) => fill(t.error_duplicate_card as string, { name: 'Master' }),
    },
    'an account that is gone': {
      status: STATUS.notFound,
      error: notFound('account', 'Visa', []),
      shown: (t) => fill(t.error_unknown_account as string, { query: 'Visa' }),
    },
    'several accounts of that name': {
      status: STATUS.conflict,
      error: ambiguous('account', 'Visa', candidates),
      shown: (t) => fill(t.error_ambiguous_account as string, { query: 'Visa', candidates: 'Visa Gold' }),
    },
    'a category that is gone': {
      status: STATUS.notFound,
      error: notFound('category', 'Visa', []),
      shown: (t) => fill(t.error_unknown_category as string, { query: 'Visa' }),
    },
    'several categories of that name': {
      status: STATUS.conflict,
      error: ambiguous('category', 'Visa', candidates),
      shown: (t) => fill(t.error_ambiguous_category as string, { query: 'Visa', candidates: 'Visa Gold' }),
    },
    'a bill that is gone': {
      status: STATUS.notFound,
      error: billErrors.notFound('Visa', 7, 2026),
      shown: (t) => fill(t.error_unknown_bill as string, { card: 'Visa', month: 7, year: 2026 }),
    },
    'a transaction that is gone': {
      status: STATUS.notFound,
      error: transactionErrors.notFound(TX_ID),
      shown: (t) => t.error_unknown_transaction as string,
    },
    'a concurrent update': {
      status: STATUS.conflict,
      error: conflict,
      shown: (t) => t.error_conflict as string,
    },
  } satisfies Record<string, Refusal>;
  type Name = keyof typeof REFUSALS;

  const validationRefusals: Name[] = [
    'a validation refusal',
    'a validation refusal that names the operation to use instead',
  ];
  const cards: Name[] = ['a card that is gone', 'several cards of that name'];
  const accountsOf: Name[] = ['an account that is gone', 'several accounts of that name'];
  const transactionRefusals: Name[] = [...validationRefusals, 'a transaction that is gone', 'a concurrent update'];
  // The refusals the API can send to each write (its route's 404, 409 and 422 replies).
  const REFUSED_WITH: Record<string, Name[]> = {
    'adds a purchase': [
      ...validationRefusals,
      'a category of the wrong kind',
      ...cards,
      'a category that is gone',
      'several categories of that name',
      'a concurrent update',
    ],
    'adds a card': [...validationRefusals, 'a card name already taken', ...accountsOf, 'a concurrent update'],
    'edits a card': [
      ...validationRefusals,
      ...cards,
      'a card name already taken',
      ...accountsOf,
      'a concurrent update',
    ],
    'moves a charge to another bill': transactionRefusals,
    'confirms a charge': transactionRefusals,
    'deletes a charge': transactionRefusals,
    'pays a bill': [...validationRefusals, ...cards, ...accountsOf, 'a bill that is gone', 'a concurrent update'],
    'reverts a payment': [...validationRefusals, ...cards, 'a bill that is gone', 'a concurrent update'],
  };

  describe.each(WRITES)('$write', (write) => {
    it.each(REFUSED_WITH[write.write] as Name[])('and it reports %s', async (name) => {
      const refusal: Refusal = REFUSALS[name];
      const { fragment, api } = pageWith(tag);
      api.refuse(write.method, write.path, refusal.status, refusal.error);
      await write.run(fragment);
      const table = tableOf(fragment, key);
      expect(messagesOf(fragment)).toEqual([fill(table[write.failure] as string, { message: refusal.shown(table) })]);
      expect(api.violations()).toEqual([]);
    });

    it('and keeps its generic words for a refusal that says nothing more', async () => {
      const { fragment, api } = pageWith(tag);
      api.refuse(write.method, write.path, STATUS.unprocessable, validation([]));
      await write.run(fragment);
      const table = tableOf(fragment, key);
      expect(messagesOf(fragment)).toEqual([
        fill(table[write.failure] as string, { message: table[write.fallback] as string }),
      ]);
      expect(api.violations()).toEqual([]);
    });
  });

  it('names the bill of a kept purchase in the page language', async () => {
    const { fragment } = pageWith(tag);
    await addPurchase(fragment, { 'add-bill-cycle': '8_2026' });
    fragment.sandbox.cardsPage.openAddTxModal();
    const bill = `${fragment.scope.monthLabel(8) as string} 2026`;
    expect(fragment.document.getElementById('add-tx-retained').textContent).toBe(
      fill(tableOf(fragment, key).purchase_attempt_kept as string, { bill }),
    );
  });

  it('says a purchase the server already had was already recorded, not that it was added', async () => {
    const { fragment, api } = pageWith(tag);
    api.serve('POST', PATH.purchases, CARD_PURCHASE_REPLAY, STATUS.ok);
    await addPurchase(fragment);
    const table = tableOf(fragment, key);
    expect(messagesOf(fragment)).toEqual([fill(table.toast_purchase_replayed as string, { description: 'Groceries' })]);
    expect(api.violations()).toEqual([]);
  });

  it('refuses to clear the limit of a card that has one, and sends nothing: the API cannot clear it', async () => {
    const { fragment, api } = pageWith(tag);
    await editCard(fragment, { 'card-edit-limit': '' });
    expect(api.writes).toEqual([]);
    expect(api.sent).toEqual([]);
    expect(messagesOf(fragment)).toEqual([tableOf(fragment, key).toast_limit_cannot_clear]);
    expect(fragment.toasts.map((toast) => toast.kind)).toEqual(['error']);
  });
});
