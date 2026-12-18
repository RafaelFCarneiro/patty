import { conflict, validation } from '../../../src/models/error.js';
import { describe, expect, it } from 'vitest';
import { ACCOUNT, BALANCES, CATEGORY, TRANSACTION } from './api-examples.js';
import { contract, PATH, requestIssues, STATUS, TEST_CONFIRMATION, type Init, type Sent } from './api-contract.js';
import {
  LANGUAGES,
  loadFragment,
  submit,
  tableOf,
  messagesOf,
  fill,
  later,
  type Fragment,
} from './fragment-sandbox.js';

// ui/dashboards/accounts.html runs next to the real shell helpers (fragment-sandbox.ts); `fetch` answers nothing
// unless a test gives it an answer, so the page's own first load stays dormant.
const ok = (body: unknown) => Promise.resolve({ ok: true, status: STATUS.ok, json: () => Promise.resolve(body) });
// A refusal that is not one of the API's replies, as a proxy or a crashed server sends it.
const refusedWithoutBody = () =>
  Promise.resolve({
    ok: false,
    status: STATUS.unprocessable,
    json: () => Promise.reject(new Error('not json')),
  });
const offline = () => Promise.reject(new Error('offline'));
const REFUSAL = 'Refused by the server';
const TX_ID = 'tx-1';
const RENT = 'Rent';

/** The account-transaction delete in its two steps: a preview of an entry described so, then the deletion. */
const previewingDelete = (description: string) =>
  contract()
    .previewFirst('DELETE', PATH.accountTx, { ...TRANSACTION, description })
    .serve('DELETE', PATH.accountTx, { deleted: true, transaction: TRANSACTION });

const MAIN = { name: 'Main', type: 'checking', typeLabel: 'Checking', currency: 'USD', initialBalance: 100 };
const SAVINGS = { name: 'Reserve', type: 'savings', typeLabel: 'Savings', currency: 'USD', initialBalance: 50 };
const EURO = { name: 'Euro', type: 'checking', typeLabel: 'Checking', currency: 'EUR', initialBalance: 5 };

// Wraps a fetch so that the writes the page sends and every URL it asks for are kept, in order.
const recording = (answer: (url: string, init?: Init) => Promise<unknown>) => {
  const requested: string[] = [];
  const writes: Sent[] = [];
  const fetch = (url: string, init?: Init) => {
    requested.push(url);
    if (init?.method) {
      writes.push({ method: init.method, url, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    }
    return answer(url, init);
  };
  return { requested, writes, fetch };
};

const shortDay = (tag: string, day: string) =>
  new Intl.DateTimeFormat(tag, { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(day));

// A page with the reference month fixed and the given accounts on screen.
const pageWith = (locale: string, accounts: Record<string, unknown>[] = [MAIN, SAVINGS]) => {
  const fragment = loadFragment('accounts', { locale });
  fragment.document.getElementById('month-select').value = '7';
  fragment.document.getElementById('year-select').value = '2026';
  fragment.document.getElementById('filter-type').value = 'all';
  fragment.document.getElementById('filter-category').value = 'all';
  fragment.scope.accounts = accounts;
  fragment.scope.activeAccount = accounts[0];
  fragment.scope.selectedTypeFilter = 'all';
  return fragment;
};
const html = (fragment: Fragment, id: string) => fragment.document.getElementById(id).innerHTML as string;
const inputs = (fragment: Fragment, values: Record<string, string>) =>
  Object.entries(values).forEach(([id, value]) => {
    fragment.document.getElementById(id).value = value;
  });
const cardsOf = (html: string) =>
  [...html.matchAll(/acc-name-title">([^<]*)<[\s\S]*?acc-current-bal">([^<]*)</g)].map((card) => [card[1], card[2]]);

describe('accounts.html answers every action in the page language', () => {
  type Answerer = { fetch: (url: string, init?: Init) => Promise<unknown>; violations?: () => string[] };
  type Action = {
    name: string;
    answer: (write: { method: string; path: string }) => Answerer;
    path: string;
    run: (fragment: Fragment) => Promise<unknown>;
    request: Sent;
    expected: (table: Record<string, string>) => string;
  };

  const ADD_FIELDS = {
    'add-desc': RENT,
    'add-amount': '12.5',
    'add-date': '2026-07-05',
    'add-type': 'expense',
    'add-account': 'Main',
    'add-category': 'Housing',
    'add-note': 'monthly',
  };
  const ADD_BODY = {
    description: RENT,
    amount: 12.5,
    date: '2026-07-05',
    account: 'Main',
    category: 'Housing',
    note: 'monthly',
  };
  const EDIT_FIELDS = {
    'edit-id': TX_ID,
    'edit-desc': RENT,
    'edit-amount': '20',
    'edit-date': '2026-07-06',
    'edit-note': '',
    'edit-type': 'income',
    'edit-account': 'Main',
    'edit-category': 'Salary',
  };
  const TRANSFER_FIELDS = { 'tf-from': 'Main', 'tf-to': 'Reserve', 'tf-amount': '30', 'tf-date': '2026-07-07' };
  const TRANSFER_BODY = { from: 'Main', to: 'Reserve', amount: 30, date: '2026-07-07' };

  const addExpense = (fragment: Fragment, extra: Record<string, string> = {}) => {
    inputs(fragment, { ...ADD_FIELDS, ...extra });
    return fragment.sandbox.accountsPage.handleAddTxSubmit(submit);
  };
  const addIncome = (fragment: Fragment, extra: Record<string, string> = {}) => {
    inputs(fragment, { ...ADD_FIELDS, 'add-type': 'income', ...extra });
    return fragment.sandbox.accountsPage.handleAddTxSubmit(submit);
  };
  const transfer = (fragment: Fragment) => {
    inputs(fragment, { ...TRANSFER_FIELDS, 'tf-desc': 'Savings' });
    return fragment.sandbox.accountsPage.handleAddTransferSubmit(submit);
  };
  const transferWithoutNote = (fragment: Fragment) => {
    inputs(fragment, { ...TRANSFER_FIELDS, 'tf-desc': '' });
    return fragment.sandbox.accountsPage.handleAddTransferSubmit(submit);
  };
  const edit = (fragment: Fragment) => {
    fragment.scope.transactions = [{ id: TX_ID, type: 'expense', description: RENT }];
    inputs(fragment, EDIT_FIELDS);
    return fragment.sandbox.accountsPage.handleEditTxSubmit(submit);
  };
  const editTransfer = (fragment: Fragment) => {
    fragment.scope.transactions = [{ id: TX_ID, type: 'transfer', description: RENT }];
    inputs(fragment, EDIT_FIELDS);
    return fragment.sandbox.accountsPage.handleEditTxSubmit(submit);
  };
  const remove = (fragment: Fragment) => {
    fragment.scope.transactions = [{ id: TX_ID, type: 'expense', description: RENT }];
    fragment.sandbox.confirm = () => true;
    return fragment.sandbox.accountsPage.deleteTx(TX_ID);
  };

  const EDIT_URL = `/api/accounts/transactions/${TX_ID}`;
  const EDIT_BODY = { description: RENT, amount: 20, date: '2026-07-06', note: '' };
  const WRITES = [
    {
      write: 'creates an expense',
      run: addExpense,
      path: PATH.accountExpenses,
      request: { method: 'POST', url: '/api/accounts/expenses', body: ADD_BODY },
      done: (t: Record<string, string>) => fill(t.toast_tx_created as string, { description: RENT }),
      failure: 'toast_add_error',
      fallback: 'error_add_fallback',
    },
    {
      write: 'creates an income',
      run: addIncome,
      path: PATH.accountIncome,
      request: {
        method: 'POST',
        url: '/api/accounts/income',
        body: ADD_BODY,
      },
      done: (t: Record<string, string>) => fill(t.toast_tx_created as string, { description: RENT }),
      failure: 'toast_add_error',
      fallback: 'error_add_fallback',
    },
    {
      write: 'transfers between accounts',
      run: transfer,
      path: PATH.transfers,
      request: {
        method: 'POST',
        url: '/api/transfers',
        body: { ...TRANSFER_BODY, description: 'Savings' },
      },
      done: (t: Record<string, string>) => t.toast_transfer_done as string,
      failure: 'toast_transfer_error',
      fallback: 'error_transfer_fallback',
    },
    {
      write: 'updates a transaction',
      run: edit,
      path: PATH.accountTx,
      request: {
        method: 'PATCH',
        url: EDIT_URL,
        body: { ...EDIT_BODY, type: 'income', category: 'Salary', account: 'Main' },
      },
      done: (t: Record<string, string>) => t.toast_tx_updated as string,
      failure: 'toast_edit_error',
      fallback: 'error_edit_fallback',
    },
    {
      write: 'updates a transfer',
      run: editTransfer,
      path: PATH.accountTx,
      request: { method: 'PATCH', url: EDIT_URL, body: EDIT_BODY },
      done: (t: Record<string, string>) => t.toast_tx_updated as string,
      failure: 'toast_edit_error',
      fallback: 'error_edit_fallback',
    },
    {
      write: 'deletes a transaction',
      run: remove,
      path: PATH.accountTx,
      request: { method: 'DELETE', url: EDIT_URL, body: {} },
      done: (t: Record<string, string>) => fill(t.toast_tx_deleted as string, { description: RENT }),
      failure: 'toast_delete_error',
      fallback: 'error_delete_fallback',
    },
  ];

  const ACTIONS: Action[] = WRITES.flatMap(({ write, run, path, request, done, failure, fallback }) => [
    { name: `${write}`, answer: () => ({ fetch: () => ok({}) }), run, path, request, expected: done },
    {
      name: `${write}, refused with a server message`,
      answer: ({ method, path: route }) => {
        const api = contract().refuse(method, route, STATUS.unprocessable, validation([REFUSAL]));
        return { fetch: api.fetch, violations: api.violations };
      },
      run,
      path,
      request,
      expected: (t) => fill(t[failure] as string, { message: REFUSAL }),
    },
    {
      name: `${write}, refused without a message`,
      answer: () => ({ fetch: refusedWithoutBody }),
      run,
      path,
      request,
      expected: (t) => fill(t[failure] as string, { message: t[fallback] as string }),
    },
    {
      name: `${write}, offline`,
      answer: () => ({ fetch: offline }),
      run,
      path,
      request,
      expected: (t) => fill(t[failure] as string, { message: t[fallback] as string }),
    },
  ]);

  const answering = (write: Answerer['fetch']) => (url: string, init?: Init) =>
    init?.method ? write(url, init) : ok([]);
  const fragmentFor = (action: Action, tag: string) => {
    const fragment = pageWith(tag);
    const answerer = action.answer({ method: action.request.method, path: action.path });
    const { requested, writes, fetch } = recording(answering(answerer.fetch));
    fragment.sandbox.fetch = fetch;
    return { ...fragment, requested, writes, violations: answerer.violations ?? (() => []) };
  };

  describe('what it sends is accepted by the API schemas', () => {
    const sentBy = async (run: (fragment: Fragment) => Promise<unknown>) => {
      const fragment = pageWith('en-US');
      const { writes, fetch } = recording(() => ok([]));
      fragment.sandbox.fetch = fetch;
      await run(fragment);
      return writes[0] as Sent;
    };

    it.each(WRITES)('$write: the request is one its route takes, in path, query and body', ({ request }) => {
      expect(requestIssues(request)).toEqual([]);
    });

    it.each([
      ['an expense', '', addExpense],
      ['an expense', 'monthly', addExpense],
      ['an income', '', addIncome],
      ['an income', 'monthly', addIncome],
    ])('accepts %s with the note "%s"', async (_kind, note, run) => {
      const sent = await sentBy((fragment) => run(fragment, { 'add-note': note }));
      expect(requestIssues(sent)).toEqual([]);
      expect('note' in (sent.body as object)).toBe(note !== '');
      expect('idempotencyKey' in (sent.body as object)).toBe(false);
    });

    it.each([
      ['an expense', edit],
      ['a transfer', editTransfer],
    ])('accepts the edit of %s, whose id travels in the path', async (_kind, run) => {
      const sent = await sentBy(run);
      expect(requestIssues(sent)).toEqual([]);
      expect('id' in (sent.body as object)).toBe(false);
    });

    it.each([
      ['with a description', transfer],
      ['without one', transferWithoutNote],
    ])('accepts a transfer %s', async (_kind, run) => {
      const sent = await sentBy(run);
      expect(requestIssues(sent)).toEqual([]);
      expect('idempotencyKey' in (sent.body as object)).toBe(false);
    });
  });

  describe.each(LANGUAGES)('in %s', (tag, key) => {
    it.each(ACTIONS)('$name: sends its request and shows its toast in the page language', async (action) => {
      const fragment = fragmentFor(action, tag);
      await action.run(fragment);
      expect(fragment.writes).toEqual([action.request]);
      expect(fragment.violations()).toEqual([]);
      expect(messagesOf(fragment)).toEqual([action.expected(tableOf(fragment, key))]);
      expect(messagesOf(fragment)[0]).not.toMatch(/^(toast|error)_/);
    });

    it('describes a transfer without a note in the page language', async () => {
      const fragment = pageWith(tag);
      const { writes, fetch } = recording(answering(() => ok({})));
      fragment.sandbox.fetch = fetch;
      await transferWithoutNote(fragment);
      expect(writes[0]?.body).toMatchObject({
        description: fill(tableOf(fragment, key).transfer_default_description as string, {
          from: 'Main',
          to: 'Reserve',
        }),
      });
    });

    it('asks to delete the previewed entry, and confirms nothing when it is declined', async () => {
      const fragment = pageWith(tag);
      const { requested, fetch } = recording(previewingDelete(`${RENT} $& <b>`).fetch);
      fragment.sandbox.fetch = fetch;
      fragment.scope.transactions = [{ id: TX_ID, type: 'expense', description: RENT }];
      const asked: string[] = [];
      fragment.sandbox.confirm = (message: string) => (asked.push(message), false);
      await fragment.sandbox.accountsPage.deleteTx(TX_ID);
      expect(asked).toEqual([fill(tableOf(fragment, key).confirm_delete as string, { description: `${RENT} $& <b>` })]);
      expect(requested).toEqual([EDIT_URL]);
      expect(fragment.toasts).toEqual([]);
    });

    it('deletes in two steps: the preview shown, then the confirmation it issued, then the toast', async () => {
      const fragment = pageWith(tag);
      const api = previewingDelete(RENT);
      fragment.sandbox.fetch = answering(api.fetch);
      await remove(fragment);
      expect(api.writes).toEqual([
        { method: 'DELETE', url: EDIT_URL, body: {} },
        { method: 'DELETE', url: EDIT_URL, body: { confirmation: TEST_CONFIRMATION } },
      ]);
      expect(api.violations()).toEqual([]);
      expect(messagesOf(fragment)).toEqual([
        fill(tableOf(fragment, key).toast_tx_deleted as string, { description: RENT }),
      ]);
    });

    it('asks for what a form is missing before sending anything', async () => {
      const fragment = pageWith(tag);
      const { writes, fetch } = recording(() => ok({}));
      fragment.sandbox.fetch = fetch;
      const table = tableOf(fragment, key);
      const accountsPage = fragment.sandbox.accountsPage;

      inputs(fragment, { ...ADD_FIELDS, 'add-account': '' });
      await accountsPage.handleAddTxSubmit(submit);
      inputs(fragment, { ...ADD_FIELDS, 'add-category': '' });
      await accountsPage.handleAddTxSubmit(submit);
      inputs(fragment, { ...TRANSFER_FIELDS, 'tf-from': '' });
      await accountsPage.handleAddTransferSubmit(submit);
      inputs(fragment, { ...TRANSFER_FIELDS, 'tf-to': '' });
      await accountsPage.handleAddTransferSubmit(submit);
      fragment.scope.transactions = [{ id: TX_ID, type: 'expense', description: RENT }];
      inputs(fragment, { ...EDIT_FIELDS, 'edit-account': '' });
      await accountsPage.handleEditTxSubmit(submit);
      inputs(fragment, { ...EDIT_FIELDS, 'edit-category': '' });
      await accountsPage.handleEditTxSubmit(submit);

      expect(writes).toEqual([]);
      expect(messagesOf(fragment)).toEqual([
        table.toast_pick_account,
        table.toast_pick_category,
        table.toast_pick_source,
        table.toast_pick_destination,
        table.toast_pick_account,
        table.toast_pick_category,
      ]);
    });

    it('reports a failed load of the balances and of the transactions in the page language', async () => {
      const fragment = pageWith(tag);
      fragment.sandbox.fetch = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
      await fragment.scope.loadBalances();
      await fragment.scope.loadTransactions();
      const table = tableOf(fragment, key);
      expect(messagesOf(fragment)).toEqual([table.toast_balances_error, table.toast_transactions_error]);
    });

    it('shows its empty state in the page language when there is no account', async () => {
      const fragment = loadFragment('accounts', { locale: tag });
      fragment.sandbox.fetch = () => ok([]);
      await fragment.scope.fetchInitialData();
      expect(fragment.document.getElementById('accounts-container').innerHTML).toContain(
        tableOf(fragment, key).empty_accounts,
      );
      expect(fragment.document.getElementById('net-worth-summary').style.display).toBe('none');
      expect(fragment.document.getElementById('no-tx-msg').style.display).toBe('block');
    });
  });

  it('words each toast and the delete confirmation differently in each language', async () => {
    const wording = async (read: (fragment: Fragment) => Promise<string>) =>
      new Set(await Promise.all(LANGUAGES.map(([tag]) => read(pageWith(tag))))).size;
    const created = async (fragment: Fragment) => {
      fragment.sandbox.fetch = () => ok({});
      await addExpense(fragment);
      return messagesOf(fragment).join();
    };
    const asked = async (fragment: Fragment) => {
      fragment.sandbox.fetch = previewingDelete(RENT).fetch;
      fragment.scope.transactions = [{ id: TX_ID, type: 'expense', description: RENT }];
      let message = '';
      fragment.sandbox.confirm = (text: string) => ((message = text), false);
      await fragment.sandbox.accountsPage.deleteTx(TX_ID);
      return message;
    };
    expect(await wording(created)).toBe(3);
    expect(await wording(asked)).toBe(3);
  });

  it.each(ACTIONS)(
    '$name: leaves the replacement dashboard alone, no reload and no loading indicator',
    async (action) => {
      const fragment = fragmentFor(action, 'en-US');
      const cleared: string[] = [];
      fragment.document.getElementById('accounts-loading').classList.remove = () => cleared.push('accounts');
      fragment.document.getElementById('tx-loading').classList.remove = () => cleared.push('transactions');
      const answer = fragment.sandbox.fetch;
      fragment.sandbox.fetch = (url: string, init?: Init) => later(20).then(() => answer(url, init));
      const pending = action.run(fragment);
      fragment.supersede();
      await pending;
      expect(cleared).toEqual([]);
      expect(fragment.requested).toEqual([action.request.url]);
    },
  );

  it.each(ACTIONS)(
    "$name: still reports in its own words when the next dashboard's script replaced it",
    async (action) => {
      const fragment = fragmentFor(action, 'pt-BR');
      const answer = fragment.sandbox.fetch;
      fragment.sandbox.fetch = (url: string, init?: Init) => later(20).then(() => answer(url, init));
      const pending = action.run(fragment);
      fragment.replaceWith('tags');
      fragment.replaceWith('dashboards');
      await pending;
      expect(messagesOf(fragment)).toEqual([action.expected(tableOf(fragment, 'pt'))]);
    },
  );

  it('refreshes the balances after a write it answered while still on screen', async () => {
    const fragment = pageWith('en-US');
    const { requested, fetch } = recording(answering(() => ok({})));
    fragment.sandbox.fetch = fetch;
    await addExpense(fragment);
    expect(requested.map((url) => url.split('?')[0])).toEqual([
      '/api/accounts/expenses',
      '/api/accounts/balances',
      '/api/transactions',
    ]);
  });
});

describe('accounts.html modals', () => {
  it('opens a new transaction on the first day of the reference month, on the active account', () => {
    const fragment = pageWith('en-US');
    fragment.document.getElementById('month-select').value = '3';
    fragment.sandbox.accountsPage.openAddTxModal();
    expect(fragment.document.getElementById('add-date').value).toBe('2026-03-01');
    expect(fragment.document.getElementById('add-account').value).toBe('Main');
    expect(fragment.document.getElementById('add-category').value).toBe('');
    expect(fragment.document.getElementById('add-type').value).toBe('expense');
    expect(fragment.scope.openModalId).toBe('modal-add-tx');
  });

  it('opens a transfer from the active account, with no destination yet', () => {
    const fragment = pageWith('en-US');
    fragment.document.getElementById('tf-to').value = 'Reserve';
    fragment.sandbox.accountsPage.openAddTransferModal();
    expect(fragment.document.getElementById('tf-date').value).toBe('2026-07-01');
    expect(fragment.document.getElementById('tf-from').value).toBe('Main');
    expect(fragment.document.getElementById('tf-to').value).toBe('');
    expect(fragment.scope.openModalId).toBe('modal-add-transfer');
  });

  it('keeps a destination of the same currency as the source and clears one of another currency', () => {
    const fragment = pageWith('en-US', [MAIN, SAVINGS, EURO]);
    fragment.document.getElementById('tf-from').value = 'Main';
    fragment.document.getElementById('tf-to').value = 'Reserve';
    fragment.scope.handleTransferSourceChange();
    expect(fragment.document.getElementById('tf-to').value).toBe('Reserve');

    fragment.document.getElementById('tf-to').value = 'Euro';
    fragment.scope.handleTransferSourceChange();
    expect(fragment.document.getElementById('tf-to').value).toBe('');
  });

  it('opens an edit with the transaction filled in, and hides what a transfer cannot change', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [
      {
        id: 'a',
        type: 'income',
        description: RENT,
        amount: 9,
        date: '2026-07-02',
        note: 'n',
        accountName: 'Reserve',
        categoryName: 'Salary',
      },
      { id: 'b', type: 'transfer', description: 'Move', amount: 4, date: '2026-07-03' },
    ];
    const { document } = fragment;

    fragment.sandbox.accountsPage.openEditTxModal('a');
    expect(
      [
        'edit-id',
        'edit-desc',
        'edit-amount',
        'edit-date',
        'edit-note',
        'edit-type',
        'edit-account',
        'edit-category',
      ].map((id) => document.getElementById(id).value),
    ).toEqual(['a', RENT, 9, '2026-07-02', 'n', 'income', 'Reserve', 'Salary']);
    expect(document.getElementById('edit-type-container').style.display).toBe('flex');
    expect(document.getElementById('edit-transfer-note').style.display).toBe('none');

    fragment.sandbox.accountsPage.openEditTxModal('b');
    expect(document.getElementById('edit-id').value).toBe('b');
    expect(document.getElementById('edit-type-container').style.display).toBe('none');
    expect(document.getElementById('edit-account-container').style.display).toBe('none');
    expect(document.getElementById('edit-category-container').style.display).toBe('none');
    expect(document.getElementById('edit-transfer-note').style.display).toBe('block');
    expect(fragment.scope.openModalId).toBe('modal-edit-tx');
  });

  it('opens nothing for a transaction it does not hold, and closes a modal by its id', () => {
    const fragment = pageWith('en-US');
    fragment.sandbox.accountsPage.openEditTxModal('missing');
    expect(fragment.scope.openModalId).toBeNull();
    fragment.sandbox.accountsPage.openAddTxModal();
    fragment.sandbox.accountsPage.closeModal('modal-add-tx');
    expect(fragment.scope.openModalId).toBeNull();
  });

  it.each(LANGUAGES)('hands flatpickr the three date fields, with the titles and format of %s', (tag, key) => {
    const { scope, flatpickrCalls } = loadFragment('accounts', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    const [fields, options] = flatpickrCalls[0] as [unknown[], { altFormat: string; locale: Record<string, unknown> }];
    expect(fields).toHaveLength(3);
    expect(options.altFormat).toBe(table.date_picker_format);
    expect(options.locale).toMatchObject({
      scrollTitle: table.picker_scroll_title,
      toggleTitle: table.picker_toggle_title,
      monthAriaLabel: table.picker_month_label,
      yearAriaLabel: table.picker_year_label,
      hourAriaLabel: table.picker_hour_label,
      minuteAriaLabel: table.picker_minute_label,
      rangeSeparator: table.picker_range_separator,
      weekAbbreviation: table.picker_week_abbreviation,
    });
    expect((options.locale.months as { longhand: string[] }).longhand[6]).toBe(
      new Intl.DateTimeFormat(tag, { month: 'long', timeZone: 'UTC' }).format(new Date('2023-07-15')),
    );
  });
});

describe('accounts.html texts built from data', () => {
  const NET_WORTH = { baseCurrency: 'USD', total: 1234.5, excluded: ['a'] };

  it.each(LANGUAGES)('shows the consolidated net worth in the language and money format of %s', (tag, key) => {
    const fragment = pageWith(tag);
    const table = tableOf(fragment, key);
    fragment.scope.consolidatedNetWorth = NET_WORTH;
    fragment.scope.renderNetWorth();
    const summary = html(fragment, 'net-worth-summary');
    expect(summary).toContain(table.nw_label);
    expect(summary).toContain(fragment.sandbox.PATTY.formatMoney(1234.5, 'USD'));
    expect(summary).toContain(fill(table.nw_excluded_one as string, { count: '1' }));

    fragment.scope.consolidatedNetWorth = { ...NET_WORTH, excluded: ['a', 'b'] };
    fragment.scope.renderNetWorth();
    expect(html(fragment, 'net-worth-summary')).toContain(fill(table.nw_excluded_other as string, { count: '2' }));

    fragment.scope.consolidatedNetWorth = { ...NET_WORTH, excluded: [] };
    fragment.scope.renderNetWorth();
    expect(html(fragment, 'net-worth-summary')).not.toContain('nw-excluded');
  });

  it('hides the net worth when there is none, and shows a missing total as a dash, never as 0', () => {
    const fragment = pageWith('en-US');
    fragment.scope.consolidatedNetWorth = null;
    fragment.scope.renderNetWorth();
    expect(fragment.document.getElementById('net-worth-summary').style.display).toBe('none');

    fragment.scope.consolidatedNetWorth = { baseCurrency: 'USD', total: null, excluded: [] };
    fragment.scope.renderNetWorth();
    expect(html(fragment, 'net-worth-summary')).toContain('nw-total">—<');
  });

  it.each(LANGUAGES)('shows an account, its projection and its conversion in the words of %s', (tag, key) => {
    const fragment = pageWith(tag, [MAIN, EURO]);
    const table = tableOf(fragment, key);
    const money = fragment.sandbox.PATTY.formatMoney;
    fragment.scope.consolidatedNetWorth = NET_WORTH;
    fragment.scope.accountBalances = new Map([
      ['Main', { balance: 10, projectedBalance: 20 }],
      ['Euro', { balance: 10, projectedBalance: -3, converted: { value: 11, stale: true } }],
    ]);
    fragment.scope.renderAccountsGrid();
    const grid = html(fragment, 'accounts-container');
    expect(grid).toContain(`${table.projected_prefix} <span>${money(20, 'USD')}</span>`);
    expect(grid).toContain(`${table.projected_prefix} <span>${money(-3, 'EUR')}</span>`);
    expect(grid).toContain('acc-projected-bal negative');
    expect(grid).toContain(`≈ ${money(11, 'USD')}`);
    expect(grid).toContain(`title="${table.rate_stale_title}"`);
    expect(grid.match(/acc-converted-bal/g)).toHaveLength(1);

    fragment.scope.accountBalances = new Map([
      ['Main', { balance: 10, projectedBalance: 20 }],
      ['Euro', { balance: 1, projectedBalance: 1 }],
    ]);
    fragment.scope.renderAccountsGrid();
    expect(html(fragment, 'accounts-container')).toContain(table.rate_missing);
  });

  it('shows a missing balance as a dash, never as 0, and escapes the account name', () => {
    const fragment = pageWith('en-US', [{ name: '<b>x</b>', type: 'wallet', typeLabel: 'Wallet', currency: 'USD' }]);
    fragment.scope.renderAccountsGrid();
    const grid = html(fragment, 'accounts-container');
    expect(cardsOf(grid)).toEqual([['&lt;b&gt;x&lt;/b&gt;', '—']]);
    expect(grid).not.toContain('<b>x</b>');
  });

  it('keeps the type filter: only the accounts of the chosen type are listed', () => {
    const fragment = pageWith('en-US');
    fragment.sandbox.accountsPage.selectAccountTypeFilter('savings');
    expect(cardsOf(html(fragment, 'accounts-container')).map(([name]) => name)).toEqual(['Reserve']);
    fragment.sandbox.accountsPage.selectAccountTypeFilter('all');
    expect(cardsOf(html(fragment, 'accounts-container')).map(([name]) => name)).toEqual(['Main', 'Reserve']);
  });

  it.each(LANGUAGES)('names the statement of the active account in %s, escaped', (tag, key) => {
    const fragment = pageWith(tag, [{ ...MAIN, name: 'A <i>' }]);
    fragment.scope.selectAccount('A <i>');
    expect(html(fragment, 'active-account-title')).toContain(
      fill(tableOf(fragment, key).statement_of as string, { name: 'A &lt;i&gt;' }),
    );
  });

  const TRANSACTIONS = [
    {
      id: 'e1',
      type: 'expense',
      description: 'Coffee <b>',
      categoryName: 'Food',
      amount: 3,
      currency: 'USD',
      date: '2026-07-05',
      tags: ['trip'],
    },
    { id: 'e2', type: 'expense', description: 'Misc', amount: 4, currency: 'USD', date: '2026-07-04' },
    {
      id: 'i1',
      type: 'income',
      description: 'Pay',
      categoryName: 'Salary',
      amount: 9,
      currency: 'USD',
      date: '2026-07-03',
    },
    {
      id: 't1',
      type: 'transfer',
      description: 'Out',
      accountName: 'Main',
      toAccountName: 'Reserve',
      amount: 5,
      currency: 'USD',
      date: '2026-07-02',
    },
    {
      id: 't2',
      type: 'transfer',
      description: 'In',
      accountName: 'Reserve',
      toAccountName: 'Main',
      amount: 6,
      currency: 'USD',
      date: '2026-07-01',
    },
    {
      id: 't3',
      type: 'transfer',
      description: 'Bill payment: Visa',
      accountName: 'Main',
      toAccountName: 'Visa',
      amount: 7,
      currency: 'USD',
      date: '2026-06-30',
    },
    {
      id: 'm1',
      type: 'expense',
      description: 'No amount',
      categoryName: 'Food',
      amount: null,
      currency: 'USD',
      date: '2026-06-29',
    },
  ];

  it.each(LANGUAGES)('renders every kind of row in the words, dates and money format of %s', (tag, key) => {
    const fragment = pageWith(tag);
    const table = tableOf(fragment, key);
    const money = fragment.sandbox.PATTY.formatMoney;
    fragment.scope.transactions = TRANSACTIONS;
    fragment.scope.renderTransactionsTable();
    const body = html(fragment, 'table-body');

    expect(body).toContain(shortDay(tag, '2026-07-05'));
    expect(body).toContain(shortDay(tag, '2026-06-29'));
    expect(body).toContain(table.uncategorized);
    expect(body).toContain('Coffee &lt;b&gt;');
    expect(body).not.toContain('Coffee <b>');
    for (const title of [
      'type_expense',
      'type_income',
      'type_transfer',
      'action_edit',
      'action_delete',
      'bill_payment_not_editable',
      'bill_payment_not_deletable',
    ]) {
      expect(body).toContain(`title="${table[title]}"`);
    }
    expect(body).toContain(`amount-cell expense">- ${money(3, 'USD')}`);
    expect(body).toContain(`amount-cell income">+ ${money(9, 'USD')}`);
    expect(body).toContain(`amount-cell expense">- ${money(5, 'USD')}`);
    expect(body).toContain(`amount-cell income">+ ${money(6, 'USD')}`);
    expect(body).toContain('amount-cell expense">—<');
    expect(body.match(/disabled/g)).toHaveLength(2);
    expect(body).toContain('onclick="accountsPage.openEditTxModal(this.dataset.id)"');
    expect(body).toContain('onclick="accountsPage.deleteTx(this.dataset.id)"');
    expect(body).toContain('data-id="e1"');
  });

  it('filters by text, type and category, and reports an empty result', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = TRANSACTIONS;
    const rows = () =>
      (html(fragment, 'table-body').match(/data-id="(\w+)" onclick="accountsPage.openEditTxModal/g) ?? []).length;

    inputs(fragment, { 'filter-type': 'transfer' });
    fragment.sandbox.accountsPage.renderTransactionsTable();
    expect(rows()).toBe(3);

    inputs(fragment, { 'filter-type': 'all', 'filter-category': 'Food' });
    fragment.sandbox.accountsPage.renderTransactionsTable();
    expect(rows()).toBe(2);

    inputs(fragment, { 'filter-category': 'all', 'filter-text': 'zzz' });
    fragment.sandbox.accountsPage.renderTransactionsTable();
    expect(rows()).toBe(0);
    expect(fragment.document.getElementById('no-tx-msg').style.display).toBe('block');
    expect(fragment.document.getElementById('txs-table').style.display).toBe('none');
  });

  it('sorts a transfer by the account on its other side', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [TRANSACTIONS[0], TRANSACTIONS[3]];
    fragment.sandbox.accountsPage.toggleSort('category');
    const order = (html(fragment, 'table-body').match(/data-id="(\w+)"/g) ?? []).filter((_, i) => i % 2 === 0);
    expect(order).toEqual(['data-id="e1"', 'data-id="t1"']);
    fragment.sandbox.accountsPage.toggleSort('category');
    const reversed = (html(fragment, 'table-body').match(/data-id="(\w+)"/g) ?? []).filter((_, i) => i % 2 === 0);
    expect(reversed).toEqual(['data-id="t1"', 'data-id="e1"']);
  });
});

describe('accounts.html rows and cards', () => {
  const rowIds = (fragment: Fragment) =>
    (html(fragment, 'table-body').match(/data-id="(\w+)"/g) ?? []).filter((_, i) => i % 2 === 0);
  const tx = (id: string, extra: Record<string, unknown>) => ({
    id,
    type: 'expense',
    description: id,
    amount: 1,
    currency: 'USD',
    date: '2026-07-01',
    ...extra,
  });

  it('keeps the transfers together as one block when sorting by category, incoming before outgoing', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [
      tx('outReserve', { type: 'transfer', accountName: 'Main', toAccountName: 'Reserve' }),
      tx('food', { categoryName: 'Food' }),
      tx('inZeta', { type: 'transfer', accountName: 'Zeta', toAccountName: 'Main' }),
      tx('none', {}),
      tx('outAlpha', { type: 'transfer', accountName: 'Main', toAccountName: 'Alpha' }),
      tx('inBeta', { type: 'transfer', accountName: 'Beta', toAccountName: 'Main' }),
    ];
    fragment.sandbox.accountsPage.toggleSort('category');
    const ascending = ['food', 'none', 'inBeta', 'inZeta', 'outAlpha', 'outReserve'];
    expect(rowIds(fragment)).toEqual(ascending.map((id) => `data-id="${id}"`));
    fragment.sandbox.accountsPage.toggleSort('category');
    expect(rowIds(fragment)).toEqual(ascending.reverse().map((id) => `data-id="${id}"`));
  });

  it('filters by the category name, not by the words shown for a transaction with none', () => {
    const fragment = pageWith('en-US');
    const uncategorized = tableOf(fragment, 'en').uncategorized as string;
    fragment.scope.transactions = [tx('plain', {}), tx('named', { categoryName: uncategorized })];
    inputs(fragment, { 'filter-category': uncategorized });
    fragment.sandbox.accountsPage.renderTransactionsTable();
    expect(rowIds(fragment)).toEqual(['data-id="named"']);
  });

  it('puts no sign before an amount it cannot show', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [tx('none', { amount: null })];
    fragment.sandbox.accountsPage.renderTransactionsTable();
    expect(html(fragment, 'table-body')).toContain('amount-cell expense">—<');
  });

  it('shows no approximation sign before a converted value it does not have', () => {
    const fragment = pageWith('en-US', [EURO]);
    fragment.scope.consolidatedNetWorth = { baseCurrency: 'USD', total: 1, excluded: [] };
    fragment.scope.accountBalances = new Map([
      [EURO.name, { balance: 5, projectedBalance: 5, converted: { value: null, stale: false } }],
    ]);
    fragment.scope.renderAccountsGrid();
    const card = html(fragment, 'accounts-container');
    expect(card).not.toContain('≈');
    expect(card).toContain(tableOf(fragment, 'en').rate_missing);
  });

  it('treats a type named like an object member as an ordinary type', () => {
    const fragment = pageWith('en-US', [{ ...MAIN, type: 'constructor' }]);
    fragment.scope.transactions = [tx('odd', { type: 'toString' })];
    fragment.scope.renderAccountsGrid();
    fragment.sandbox.accountsPage.renderTransactionsTable();
    expect(html(fragment, 'accounts-container')).toContain('fa-wallet');
    expect(html(fragment, 'table-body')).toContain('type-expense');
  });
});

describe('accounts.html reads the REST shapes', () => {
  // The refusal is the one the API's own error schema of that status parses; the page reads nothing else of it.
  const refusedDelete = async (error: unknown, status: number = STATUS.unprocessable) => {
    const fragment = pageWith('en-US');
    const api = contract().refuse('DELETE', PATH.accountTx, status, error);
    fragment.sandbox.fetch = api.fetch;
    fragment.scope.transactions = [{ id: TX_ID, type: 'expense', description: RENT }];
    fragment.sandbox.confirm = () => true;
    await fragment.sandbox.accountsPage.deleteTx(TX_ID);
    expect(api.violations()).toEqual([]);
    return messagesOf(fragment);
  };

  it('shows the issues of a validation refusal and the operation its hint names', async () => {
    const messages = await refusedDelete({
      ...validation(['Cannot delete a bill payment']),
      hint: 'use POST /api/bills/pay',
    });
    expect(messages[0]).toContain('Cannot delete a bill payment use POST /api/bills/pay');
  });

  it('shows the hint of a refusal that has no issues', async () => {
    const hint = 'This category is for income: record this as income instead';
    const messages = await refusedDelete({ ...validation([]), hint });
    expect(messages[0]).toContain(hint);
  });

  it('falls back to the page wording for a refusal that carries no issues', async () => {
    const messages = await refusedDelete(conflict, STATUS.conflict);
    const table = tableOf(pageWith('en-US'), 'en');
    expect(messages).toEqual([
      fill(table.toast_delete_error as string, { message: table.error_delete_fallback as string }),
    ]);
  });

  it('shows an outgoing transfer as a debit to the other account, and an incoming one as a credit from it', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [
      {
        id: 'out',
        type: 'transfer',
        description: 'o',
        accountName: 'Main',
        toAccountName: 'Reserve',
        amount: 5,
        currency: 'USD',
        date: '2026-07-02',
      },
      {
        id: 'inc',
        type: 'transfer',
        description: 'i',
        accountName: 'Reserve',
        toAccountName: 'Main',
        amount: 6,
        currency: 'USD',
        date: '2026-07-01',
      },
    ];
    fragment.sandbox.accountsPage.renderTransactionsTable();
    const body = html(fragment, 'table-body');
    const money = fragment.sandbox.PATTY.formatMoney;
    expect(body).toContain(`amount-cell expense">- ${money(5, 'USD')}`);
    expect(body).toContain(`amount-cell income">+ ${money(6, 'USD')}`);
    expect(body).toContain('fa-arrow-right-long" style="margin-right:4px;"></i> Reserve');
    expect(body).toContain('fa-arrow-left-long" style="margin-right:4px;"></i> Reserve');
  });

  it('keeps a transactions answer that arrives after the last account went away out of the statement', async () => {
    const fragment = pageWith('en-US');
    let release: (value: unknown) => void = () => undefined;
    const late = new Promise((done) => {
      release = done;
    });
    fragment.sandbox.fetch = () => late;
    const pending = fragment.scope.loadTransactions();
    fragment.scope.accounts = [];
    fragment.scope.accountBalances = new Map();
    await fragment.scope.loadBalances();
    release({
      ok: true,
      json: () =>
        Promise.resolve({ items: [{ id: 'x', type: 'expense', description: 'x', amount: 1, date: '2026-07-01' }] }),
    });
    await pending;
    expect(fragment.scope.transactions).toEqual([]);
    expect(html(fragment, 'table-body')).toBe('');
  });
});

describe.each(LANGUAGES)('accounts.html in %s answers a replayed write and an emptied page', (tag, key) => {
  const replay = (body: unknown) => () => ok(body);

  it.each([
    ['an expense', 'toast_tx_already_recorded', 'creates an expense'],
    ['a transfer', 'toast_transfer_already_recorded', 'transfers'],
  ])('says %s was already recorded when the server answers created:false', async (kind, toastKey) => {
    const fragment = pageWith(tag);
    fragment.sandbox.fetch = replay({ created: false });
    if (kind === 'a transfer') {
      inputs(fragment, { 'tf-from': 'Main', 'tf-to': 'Reserve', 'tf-amount': '30', 'tf-date': '2026-07-07' });
      await fragment.sandbox.accountsPage.handleAddTransferSubmit(submit);
    } else {
      inputs(fragment, {
        'add-desc': RENT,
        'add-amount': '12.5',
        'add-date': '2026-07-05',
        'add-type': 'expense',
        'add-account': 'Main',
        'add-category': 'Housing',
      });
      await fragment.sandbox.accountsPage.handleAddTxSubmit(submit);
    }
    const table = tableOf(fragment, key);
    expect(messagesOf(fragment)).toEqual([fill(table[toastKey] as string, { description: RENT })]);
  });

  it('says it was created when the server says created:true', async () => {
    const fragment = pageWith(tag);
    fragment.sandbox.fetch = replay({ created: true });
    inputs(fragment, { 'tf-from': 'Main', 'tf-to': 'Reserve', 'tf-amount': '30', 'tf-date': '2026-07-07' });
    await fragment.sandbox.accountsPage.handleAddTransferSubmit(submit);
    expect(messagesOf(fragment)).toEqual([tableOf(fragment, key).toast_transfer_done]);
  });

  it('forgets the account of the statement heading when the last account goes away', async () => {
    const fragment = pageWith(tag);
    fragment.scope.selectAccount(MAIN.name);
    expect(html(fragment, 'active-account-title')).toContain(MAIN.name);
    fragment.scope.accounts = [];
    await fragment.scope.loadBalances();
    expect(fragment.document.getElementById('active-account-title').textContent).toBe(
      tableOf(fragment, key).active_account_statement,
    );
    expect(fragment.scope.activeAccount).toBeNull();
  });
});

describe('accounts.html reads what the API sends', () => {
  it('loads the accounts, balances, categories and transactions through fields their schemas have', async () => {
    const api = contract()
      .serve('GET', '/api/accounts', [ACCOUNT])
      .serve('GET', '/api/categories', [CATEGORY])
      .serve('GET', '/api/accounts/balances', BALANCES)
      .serve('GET', '/api/transactions', { items: [TRANSACTION] });
    const fragment = pageWith('en-US', []);
    fragment.sandbox.fetch = api.fetch;
    await fragment.scope.fetchInitialData();
    await fragment.scope.loadTransactions();
    expect(cardsOf(html(fragment, 'accounts-container'))).toEqual([
      ['Main', fragment.sandbox.PATTY.formatMoney(90, 'USD')],
    ]);
    expect(api.violations()).toEqual([]);
  });
});

describe('accounts.html sorting and small helpers', () => {
  const ids = (fragment: Fragment) =>
    (html(fragment, 'table-body').match(/data-id="(\w+)"/g) ?? [])
      .filter((_, i) => i % 2 === 0)
      .map((match) => match.slice(9, -1));
  const row = (id: string, extra: Record<string, unknown>) => ({
    id,
    type: 'expense',
    description: id,
    amount: 1,
    currency: 'USD',
    date: '2026-07-01',
    ...extra,
  });

  it('sorts by amount, ascending then descending', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [row('three', { amount: 3 }), row('one', { amount: 1 }), row('two', { amount: 2 })];
    fragment.sandbox.accountsPage.toggleSort('amount');
    expect(ids(fragment)).toEqual(['one', 'two', 'three']);
    fragment.sandbox.accountsPage.toggleSort('amount');
    expect(ids(fragment)).toEqual(['three', 'two', 'one']);
  });

  it('sorts by description and breaks a tie by date', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [
      row('b2', { description: 'B', date: '2026-07-02' }),
      row('a', { description: 'A' }),
      row('b1', { description: 'B', date: '2026-07-01' }),
    ];
    fragment.sandbox.accountsPage.toggleSort('description');
    expect(ids(fragment)).toEqual(['a', 'b1', 'b2']);
  });

  it('starts from the newest date, and reverses it on the second click on the same column', () => {
    const fragment = pageWith('en-US');
    fragment.scope.transactions = [row('old', { date: '2026-07-01' }), row('new', { date: '2026-07-09' })];
    fragment.sandbox.accountsPage.renderTransactionsTable();
    expect(ids(fragment)).toEqual(['new', 'old']);
    fragment.sandbox.accountsPage.toggleSort('date');
    expect(ids(fragment)).toEqual(['old', 'new']);
  });

  it('keeps a typed account name only when it names an option', () => {
    const { settledSelectValue } = pageWith('en-US').scope;
    const options = ['Main', 'Reserve'];
    expect(settledSelectValue('reserve', options, '')).toBe('Reserve');
    expect(settledSelectValue('Res', options, 'Main')).toBe('Main');
    expect(settledSelectValue('Res', options, '')).toBe('');
    expect(settledSelectValue('', options, 'Main')).toBe('');
  });

  it('records the chosen type of a new entry', () => {
    const fragment = pageWith('en-US');
    fragment.sandbox.accountsPage.setTransactionType('add', 'income');
    expect(fragment.document.getElementById('add-type').value).toBe('income');
  });
});

describe('accounts.html loads', () => {
  describe.each(LANGUAGES)('in %s', (tag, key) => {
    const failing = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });

    it('still shows the accounts and balances when only the categories fail, and says so', async () => {
      const fragment = loadFragment('accounts', { locale: tag });
      fragment.sandbox.fetch = (url: string) =>
        url === '/api/categories'
          ? failing()
          : ok(url === '/api/accounts' ? [MAIN] : { balances: [{ name: 'Main', balance: 7, projectedBalance: 7 }] });
      await fragment.scope.fetchInitialData();
      expect(fragment.scope.categories).toEqual([]);
      expect(messagesOf(fragment)).toEqual([tableOf(fragment, key).toast_categories_error]);
      expect(cardsOf(html(fragment, 'accounts-container'))).toEqual([
        ['Main', fragment.sandbox.PATTY.formatMoney(7, 'USD')],
      ]);
    });

    it('also copes with a categories request that fails to answer at all', async () => {
      const fragment = loadFragment('accounts', { locale: tag });
      fragment.sandbox.fetch = (url: string) =>
        url === '/api/categories' ? offline() : ok(url === '/api/accounts' ? [MAIN] : { balances: [] });
      await fragment.scope.fetchInitialData();
      expect(messagesOf(fragment)).toEqual([tableOf(fragment, key).toast_categories_error]);
      expect(fragment.scope.accounts).toHaveLength(1);
    });

    it('gives up with the load error when the accounts fail, and renders nothing', async () => {
      const fragment = loadFragment('accounts', { locale: tag });
      fragment.sandbox.fetch = (url: string) => (url === '/api/accounts' ? failing() : ok([{ name: 'Food' }]));
      await fragment.scope.fetchInitialData();
      expect(messagesOf(fragment)).toEqual([tableOf(fragment, key).toast_load_error]);
      expect(fragment.scope.accounts).toEqual([]);
    });
  });

  it('says nothing and renders nothing when a failing load answers after the page was replaced', async () => {
    const fragment = loadFragment('accounts', { locale: 'en-US' });
    fragment.document.getElementById('accounts-container').innerHTML = 'replacement';
    fragment.sandbox.fetch = (url: string) =>
      later(10).then(() =>
        url === '/api/accounts'
          ? { ok: false, status: 500, json: () => Promise.resolve({}) }
          : { ok: false, status: 500, json: () => Promise.resolve([]) },
      );
    const pending = fragment.scope.fetchInitialData();
    fragment.supersede();
    await pending;
    expect(fragment.toasts).toEqual([]);
    expect(html(fragment, 'accounts-container')).toBe('replacement');
  });

  it('keeps the account on screen when the data is fetched again, and falls back to the first one', async () => {
    const fragment = pageWith('en-US');
    fragment.sandbox.fetch = (url: string) => ok(url === '/api/accounts' ? [MAIN, SAVINGS] : []);
    fragment.scope.activeAccount = SAVINGS;
    await fragment.scope.fetchInitialData();
    expect(fragment.scope.activeAccount.name).toBe('Reserve');

    fragment.scope.activeAccount = { name: 'Gone' };
    await fragment.scope.fetchInitialData();
    expect(fragment.scope.activeAccount.name).toBe('Main');
  });

  it('reads the reference month once for every page of a walk', async () => {
    const fragment = pageWith('en-US');
    const { requested, fetch } = recording((url) => {
      fragment.document.getElementById('month-select').value = '2';
      return ok(url.includes('cursor=next') ? { items: [] } : { items: [], nextCursor: 'next' });
    });
    fragment.sandbox.fetch = fetch;
    fragment.scope.renderTransactionsTable = () => undefined;
    await fragment.scope.loadTransactions();
    expect(requested.map((url) => /month=(\d+)/.exec(url)?.[1])).toEqual(['7', '7']);
  });

  it('asks for the projection at the end of the reference month, and again when it changes', async () => {
    const fragment = pageWith('en-US');
    const { requested, fetch } = recording(() => ok({ balances: [] }));
    fragment.sandbox.fetch = fetch;
    fragment.document.getElementById('month-select').value = '2';
    fragment.document.getElementById('month-select').fireEvent('change');
    fragment.document.getElementById('year-select').value = '2028';
    fragment.document.getElementById('year-select').fireEvent('change');
    await later(10);
    expect(requested.filter((url) => url.startsWith('/api/accounts/balances'))).toEqual([
      '/api/accounts/balances?projectedAsOf=2026-02-28',
      '/api/accounts/balances?projectedAsOf=2028-02-29',
    ]);
  });

  it('walks every page of the transactions of the month', async () => {
    const fragment = pageWith('en-US');
    const { requested, fetch } = recording((url) =>
      ok(url.includes('cursor=next') ? { items: [{ id: 'b' }] } : { items: [{ id: 'a' }], nextCursor: 'next' }),
    );
    fragment.sandbox.fetch = fetch;
    fragment.scope.renderTransactionsTable = () => undefined;
    await fragment.scope.loadTransactions();
    expect(requested).toHaveLength(2);
    expect(requested[0]).toContain('account=Main');
    expect(requested[0]).toContain('month=7');
    expect(requested[0]).toContain('year=2026');
    expect(requested[1]).toContain('cursor=next');
    expect(fragment.scope.transactions.map((tx: { id: string }) => tx.id)).toEqual(['a', 'b']);
  });

  it('keeps the newest answer when an older request for the transactions answers last', async () => {
    const fragment = pageWith('en-US');
    fragment.scope.renderTransactionsTable = () => undefined;
    fragment.sandbox.fetch = () => later(30).then(() => ({ ok: true, json: () => Promise.resolve([{ id: 'older' }]) }));
    const older = fragment.scope.loadTransactions();
    fragment.sandbox.fetch = () => ok([{ id: 'newer' }]);
    await fragment.scope.loadTransactions();
    await older;
    expect(fragment.scope.transactions.map((tx: { id: string }) => tx.id)).toEqual(['newer']);
  });

  it('leaves a replacement page alone when the balances or the transactions answer after it', async () => {
    const fragment = pageWith('en-US');
    fragment.document.getElementById('accounts-container').innerHTML = 'replacement';
    fragment.document.getElementById('table-body').innerHTML = 'replacement';
    fragment.sandbox.fetch = () =>
      later(20).then(() => ({ ok: true, json: () => Promise.resolve({ balances: [], items: [{ id: 'x' }] }) }));
    const pending = Promise.all([fragment.scope.loadBalances(), fragment.scope.loadTransactions()]);
    fragment.supersede();
    await pending;
    expect(fragment.document.getElementById('accounts-container').innerHTML).toBe('replacement');
    expect(fragment.document.getElementById('table-body').innerHTML).toBe('replacement');
    expect(fragment.toasts).toEqual([]);
  });
});

describe('accounts.html names accounts that look like object members (#180)', () => {
  const NAMES = ['__proto__', 'constructor', 'prototype', 'toString'];
  const ACCOUNTS_NAMED = NAMES.map((name) => ({ ...SAVINGS, name, initialBalance: 11 }));
  const render = async (
    balances: { name: string; balance: number; projectedBalance: number }[],
    accounts = ACCOUNTS_NAMED,
  ) => {
    const fragment = pageWith('en-US', accounts);
    fragment.sandbox.fetch = (url: string) =>
      ok(url.startsWith('/api/accounts/balances') ? { balances, consolidatedNetWorth: null } : []);
    await fragment.scope.loadBalances();
    const money = (value: number) => fragment.sandbox.PATTY.formatMoney(value, 'USD');
    return { cards: cardsOf(fragment.document.getElementById('accounts-container').innerHTML), money };
  };
  const ALL_BALANCES = NAMES.map((n, i) => ({ name: n, balance: 100 + i, projectedBalance: 200 + i }));

  it.each(NAMES)('shows the balance of the account named %s that the balances answer holds', async (name) => {
    const { cards, money } = await render(ALL_BALANCES);
    expect(cards.find(([shown]) => shown === name)?.[1]).toBe(money(100 + NAMES.indexOf(name)));
  });

  it.each(NAMES)('shows a dash for the account named %s when no balance came back for it', async (name) => {
    const { cards } = await render(ALL_BALANCES.filter((balance) => balance.name !== name));
    expect(cards.find(([shown]) => shown === name)?.[1]).toBe('—');
  });

  it('shows a dash on every such account when the answer holds none', async () => {
    const { cards } = await render([]);
    expect(cards.map(([, balance]) => balance)).toEqual(NAMES.map(() => '—'));
  });
});

describe('accounts.html drops the answers that arrive out of order or late', () => {
  const deferred = () => {
    let resolve: (value: unknown) => void = () => undefined;
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  const balancesOf = (balance: number) => ({
    balances: [{ name: MAIN.name, balance, projectedBalance: balance }],
    consolidatedNetWorth: null,
  });

  it('keeps the newest balances when an older request answers last', async () => {
    const fragment = pageWith('en-US');
    const older = deferred();
    const answers = [older.promise, ok(balancesOf(2))];
    fragment.sandbox.fetch = () => answers.shift();
    const first = fragment.scope.loadBalances();
    await fragment.scope.loadBalances();
    older.resolve({ ok: true, json: () => Promise.resolve(balancesOf(1)) });
    await first;
    expect(fragment.scope.accountBalances.get(MAIN.name).balance).toBe(2);
  });

  it('leaves the page alone when the balances body is read after the page was replaced', async () => {
    const fragment = pageWith('en-US');
    const body = deferred();
    fragment.document.getElementById('accounts-container').innerHTML = 'replacement';
    fragment.sandbox.fetch = () => Promise.resolve({ ok: true, json: () => body.promise });
    const pending = fragment.scope.loadBalances();
    await later(0);
    fragment.supersede();
    body.resolve(balancesOf(1));
    await pending;
    expect(fragment.document.getElementById('accounts-container').innerHTML).toBe('replacement');
  });

  it('takes the accounts of the newest fetch when two overlap and the older answers last', async () => {
    const fragment = pageWith('en-US');
    const older = deferred();
    const respond = (accounts: unknown[]) => (url: string) =>
      ok(url === '/api/accounts' ? accounts : url.startsWith('/api/accounts/balances') ? balancesOf(1) : []);
    fragment.sandbox.fetch = (url: string) =>
      url === '/api/accounts' && older.promise ? older.promise : respond([SAVINGS])(url);
    const first = fragment.scope.fetchInitialData();
    const fetchNewer = (url: string) => respond([SAVINGS])(url);
    fragment.sandbox.fetch = fetchNewer;
    await fragment.scope.fetchInitialData();
    older.resolve({ ok: true, json: () => Promise.resolve([MAIN]) });
    await first;
    expect(fragment.scope.accounts.map((account: { name: string }) => account.name)).toEqual([SAVINGS.name]);
  });
});

describe('accounts.html keeps its script private', () => {
  it('registers no global for its custom selects, only its page object and the live-update hook', () => {
    const { sandbox } = loadFragment('accounts');
    expect('customSelectGlobalBound' in sandbox).toBe(false);
    expect(Object.keys(sandbox.accountsPage).sort()).toEqual(
      [
        'closeModal',
        'deleteTx',
        'handleAddTransferSubmit',
        'handleAddTxSubmit',
        'handleEditTxSubmit',
        'renderTransactionsTable',
        'openAddTransferModal',
        'openAddTxModal',
        'openEditTxModal',
        'selectAccountTypeFilter',
        'setTransactionType',
        'toggleSort',
      ].sort(),
    );
  });
});
