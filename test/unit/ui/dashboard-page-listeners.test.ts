import { describe, expect, it } from 'vitest';
import { contract, PATH } from './api-contract.js';
import { BUDGET_STATUS, DASHBOARD_LIST_ITEM, INCOME_TRANSACTION, TRANSACTION } from './api-examples.js';
import { dashboardSource, markupOf } from './dashboard-sources.js';
import { loadFragment, makeStubElement, type Fragment } from './fragment-sandbox.js';

// A page with a script file answers its controls through listeners on its own elements: each control names its action
// in data-action, and the page's ACTIONS table says which function runs, with what.
type Case = {
  page: string;
  root: string;
  type: string;
  action: string;
  data?: Record<string, string>;
  runs: string;
  with: (control: unknown, event: unknown) => unknown[];
};

const control = (action: string, dataset: Record<string, string> = {}) => {
  const element = makeStubElement();
  element.dataset = { action, ...dataset };
  element.closest = () => element;
  return element;
};

const itself = (element: unknown) => [element];
const nothing = () => [];
const theEvent = (_control: unknown, event: unknown) => [event];
const data =
  (...values: unknown[]) =>
  () =>
    values;

const valueOf = (element: unknown) => [(element as { value: string }).value];

const ID_AND_NAME = { id: 't1', name: `O'Neil "x"` };
const ROW = { id: 't1', description: `O'Neil "x"`, date: '2026-09-05', amount: '10.5' };
const ROW_VALUES = [ROW.id, ROW.description, ROW.date, 10.5];
const PICKED = { id: ROW.id, description: ROW.description };
const NAME = { name: 'Food' };

type Row = [string, string, string, string, Record<string, string>, string, Case['with']];

const activity = (action: string, runs: string, args: Case['with'], data: Record<string, string> = {}): Row => [
  'activity',
  'activity-panel',
  action === 'filter' ? 'change' : 'click',
  action,
  data,
  runs,
  args,
];

const ROWS: Row[] = [
  activity('toggle', 'toggleAction', data('a1'), { id: 'a1' }),
  activity('show-record', 'showRecord', data('t1', ID_AND_NAME.name), ID_AND_NAME),
  activity('leave-record', 'leaveRecord', nothing),
  activity('more-changes', 'loadChanges', data('a1'), { id: 'a1' }),
  activity('load-older', 'loadOlder', nothing),
  activity('refresh', 'loadActivity', nothing),
  activity('clear-filters', 'clearFilters', nothing),
  activity('filter', 'applyFilters', nothing),
  activity('clear-day', 'clearDay', data('filter-from'), { id: 'filter-from' }),
  [
    'overview',
    'pending-items-container',
    'click',
    'confirm-pending',
    PICKED,
    'confirmPendingTransaction',
    data(ROW.id, ROW.description),
  ],
  ['pending', 'pending-grid', 'click', 'sort', { column: 'type' }, 'toggleSort', data('type')],
  ['pending', 'pending-grid', 'click', 'confirm-tx', ROW, 'confirmTx', data(...ROW_VALUES)],
  ['pending', 'pending-grid', 'click', 'delete-tx', PICKED, 'deleteTx', data(ROW.id, ROW.description)],
  [
    'pending',
    'modal-confirm-tx',
    'click',
    'close-modal',
    { modal: 'modal-confirm-tx' },
    'closeModal',
    data('modal-confirm-tx'),
  ],
  ['pending', 'modal-confirm-tx', 'submit', 'confirm', {}, 'handleConfirmSubmit', theEvent],
  [
    'accounts',
    'accounts-workspace',
    'click',
    'filter-accounts',
    { filter: 'savings' },
    'selectAccountTypeFilter',
    data('savings'),
  ],
  ['accounts', 'accounts-workspace', 'click', 'open-add-tx', {}, 'openAddTxModal', nothing],
  ['accounts', 'accounts-workspace', 'click', 'open-add-transfer', {}, 'openAddTransferModal', nothing],
  ['accounts', 'accounts-workspace', 'click', 'sort', { column: 'amount' }, 'toggleSort', data('amount')],
  ['accounts', 'accounts-workspace', 'click', 'edit-tx', { id: 't1' }, 'openEditTxModal', data('t1')],
  ['accounts', 'accounts-workspace', 'click', 'delete-tx', { id: 't1' }, 'deleteTx', data('t1')],
  ['accounts', 'accounts-workspace', 'input', 'filter-text', {}, 'renderTransactionsTable', nothing],
  ['accounts', 'accounts-workspace', 'change', 'filter-select', {}, 'renderTransactionsTable', nothing],
  [
    'accounts',
    'modal-add-tx',
    'click',
    'set-type',
    { prefix: 'add', type: 'income' },
    'setTransactionType',
    data('add', 'income'),
  ],
  ['accounts', 'modal-add-tx', 'click', 'close-modal', { modal: 'modal-add-tx' }, 'closeModal', data('modal-add-tx')],
  ['accounts', 'modal-add-tx', 'submit', 'create-tx', {}, 'handleAddTxSubmit', theEvent],
  [
    'accounts',
    'modal-add-transfer',
    'click',
    'close-modal',
    { modal: 'modal-add-transfer' },
    'closeModal',
    data('modal-add-transfer'),
  ],
  ['accounts', 'modal-add-transfer', 'submit', 'create-transfer', {}, 'handleAddTransferSubmit', theEvent],
  [
    'accounts',
    'modal-edit-tx',
    'click',
    'set-type',
    { prefix: 'edit', type: 'expense' },
    'setTransactionType',
    data('edit', 'expense'),
  ],
  [
    'accounts',
    'modal-edit-tx',
    'click',
    'close-modal',
    { modal: 'modal-edit-tx' },
    'closeModal',
    data('modal-edit-tx'),
  ],
  ['accounts', 'modal-edit-tx', 'submit', 'save-tx', {}, 'handleEditTxSubmit', theEvent],
  ['cards', 'bill-workspace', 'click', 'edit-card', {}, 'openEditCardModal', nothing],
  ['cards', 'bill-workspace', 'click', 'add-card', {}, 'openAddCardModal', nothing],
  ['cards', 'bill-workspace', 'click', 'select-bill', { type: 'past' }, 'selectBillType', data('past')],
  ['cards', 'bill-workspace', 'click', 'pay-bill', {}, 'openPayModal', nothing],
  ['cards', 'bill-workspace', 'click', 'revert-payment', {}, 'revertBillPayment', nothing],
  ['cards', 'bill-statement', 'click', 'sort', { column: 'category' }, 'toggleSort', data('category')],
  ['cards', 'bill-statement', 'click', 'add-charge', {}, 'openAddTxModal', nothing],
  ['cards', 'bill-statement', 'click', 'confirm-tx', ROW, 'confirmTx', data(...ROW_VALUES)],
  ['cards', 'bill-statement', 'click', 'move-tx', ROW, 'openReassignModal', data(...ROW_VALUES)],
  ['cards', 'bill-statement', 'click', 'delete-tx', PICKED, 'deleteTx', data(ROW.id, ROW.description)],
  ['cards', 'bill-statement', 'input', 'search-charges', {}, 'handleTxSearch', valueOf],
  ['cards', 'bill-statement', 'focusin', 'search-charges', {}, 'highlightSearch', itself],
  ['cards', 'bill-statement', 'focusout', 'search-charges', {}, 'restoreSearch', itself],
  ['cards', 'modal-add-tx', 'click', 'new-purchase', {}, 'startNewPurchase', nothing],
  ['cards', 'modal-add-tx', 'click', 'close-modal', { modal: 'modal-add-tx' }, 'closeModal', data('modal-add-tx')],
  ['cards', 'modal-add-tx', 'submit', 'create-charge', {}, 'handleAddTxSubmit', theEvent],
  ['cards', 'modal-add-card', 'input', 'preview-card', {}, 'updateCardPreview', nothing],
  ['cards', 'modal-add-card', 'change', 'preview-card-currency', {}, 'updateCardPreview', nothing],
  [
    'cards',
    'modal-add-card',
    'click',
    'close-modal',
    { modal: 'modal-add-card' },
    'closeModal',
    data('modal-add-card'),
  ],
  ['cards', 'modal-add-card', 'submit', 'create-card', {}, 'handleAddCardSubmit', theEvent],
  ['cards', 'modal-edit-card', 'input', 'preview-card-edit', {}, 'updateCardEditPreview', nothing],
  [
    'cards',
    'modal-edit-card',
    'click',
    'close-modal',
    { modal: 'modal-edit-card' },
    'closeModal',
    data('modal-edit-card'),
  ],
  ['cards', 'modal-edit-card', 'submit', 'save-card', {}, 'handleEditCardSubmit', theEvent],
  [
    'cards',
    'modal-reassign',
    'click',
    'close-modal',
    { modal: 'modal-reassign' },
    'closeModal',
    data('modal-reassign'),
  ],
  ['cards', 'modal-reassign', 'submit', 'save-bill-link', {}, 'handleReassignSubmit', theEvent],
  [
    'cards',
    'modal-revert-payment',
    'click',
    'close-modal',
    { modal: 'modal-revert-payment' },
    'closeModal',
    data('modal-revert-payment'),
  ],
  ['cards', 'modal-revert-payment', 'submit', 'revert', {}, 'handleRevertSubmit', theEvent],
  [
    'cards',
    'modal-pay-bill',
    'click',
    'close-modal',
    { modal: 'modal-pay-bill' },
    'closeModal',
    data('modal-pay-bill'),
  ],
  ['cards', 'modal-pay-bill', 'submit', 'pay', {}, 'handlePaySubmit', theEvent],
  [
    'cards',
    'modal-confirm-tx',
    'click',
    'close-modal',
    { modal: 'modal-confirm-tx' },
    'closeModal',
    data('modal-confirm-tx'),
  ],
  ['cards', 'modal-confirm-tx', 'submit', 'confirm', {}, 'handleConfirmSubmit', theEvent],
  ['tags', 'tags-panel', 'click', 'toggle-tag-form', {}, 'toggleAddTagForm', nothing],
  ['tags', 'tags-panel', 'click', 'delete-tag', ID_AND_NAME, 'handleDeleteTag', data('t1', ID_AND_NAME.name)],
  ['tags', 'tags-panel', 'submit', 'create-tag', {}, 'handleCreateTag', theEvent],
  ['dashboards', 'modal-view-code', 'click', 'close-code', {}, 'closeModal', data('modal-view-code')],
  ['dashboards', 'dashboard-panels', 'click', 'view-code', NAME, 'viewDashboardHtml', data('Food')],
  ['dashboards', 'dashboard-panels', 'click', 'download', NAME, 'downloadDashboard', data('Food')],
  ['dashboards', 'dashboard-panels', 'click', 'delete-dashboard', NAME, 'deleteDashboard', data('Food')],
  ['dashboards', 'dashboard-panels', 'change', 'read-file', {}, 'handleFileChange', theEvent],
  ['dashboards', 'dashboard-panels', 'submit', 'upload', {}, 'handleUploadDashboard', theEvent],
  ['categories', 'categories-panel', 'click', 'toggle-category-form', {}, 'toggleAddCategoryForm', nothing],
  ['categories', 'categories-panel', 'click', 'set-kind', { kind: 'both' }, 'setCategoryKind', data('both')],
  ['categories', 'categories-panel', 'click', 'toggle-node', {}, 'toggleCategoryNode', itself],
  ['categories', 'categories-panel', 'click', 'add-subcategory', {}, 'toggleAddSubcatForm', (el) => [el, true]],
  ['categories', 'categories-panel', 'click', 'save-subcategory', {}, 'saveSubcategory', itself],
  ['categories', 'categories-panel', 'click', 'cancel-subcategory', {}, 'toggleAddSubcatForm', itself],
  [
    'categories',
    'categories-panel',
    'click',
    'delete-category',
    ID_AND_NAME,
    'handleDeleteCategory',
    data('t1', ID_AND_NAME.name),
  ],
  [
    'categories',
    'categories-panel',
    'click',
    'delete-subcategory',
    ID_AND_NAME,
    'handleDeleteSubcategory',
    data('t1', ID_AND_NAME.name),
  ],
  ['categories', 'categories-panel', 'keydown', 'name-subcategory', {}, 'handleSubcatKeyDown', (el, e) => [e, el]],
  ['categories', 'categories-panel', 'submit', 'create-category', {}, 'handleCreateCategory', theEvent],
  ['comparative', 'categories-grid', 'click', 'toggle-category', {}, 'toggleCategory', itself],
  ['comparative', 'categories-grid', 'keydown', 'toggle-category', {}, 'handleCategoryKey', (el, e) => [e, el]],
  ['projections', 'heatmap-card', 'click', 'show-details', {}, 'showCellDetails', itself],
  ['projections', 'modal-cell-details', 'click', 'close-details', {}, 'closeModal', nothing],
  ['budget', 'budget-filters', 'change', 'filter', {}, 'onFilterChange', nothing],
  ['budget', 'budget-filters', 'change', 'pick-currency', {}, 'onCurrencyChange', nothing],
  ['budget', 'budget-categories', 'click', 'toggle-row', { row: 'exp-cat-0' }, 'toggleAccordion', data('exp-cat-0')],
];

const CASES: Case[] = ROWS.map(([page, root, type, action, dataset, runs, args]) => ({
  page,
  root,
  type,
  action,
  data: dataset,
  runs,
  with: args,
}));

const PAGES = [...new Set(CASES.map(({ page }) => page))];

const CONTROL_CONTAINERS: Record<string, string[]> = {
  activity: ['activity-list'],
  overview: ['pending-items-container'],
  pending: ['table-body'],
  accounts: ['table-body'],
  cards: ['bill-txs-list'],
  tags: ['tags-list'],
  dashboards: ['dashboard-list'],
  categories: ['income-tree-list', 'expense-tree-list'],
  comparative: ['income-categories-list', 'expense-categories-list'],
  projections: ['heatmap-income-body', 'heatmap-expense-body'],
  budget: ['income-categories-list', 'expense-categories-list'],
};

const VOID_ELEMENTS = new Set(['br', 'hr', 'img', 'input', 'link', 'meta']);

const elementsOf = (page: string) => {
  const open: { tag: string; id?: string }[] = [];
  const elements: { id?: string; action?: string; data: string[]; within: string[] }[] = [];
  const markup = markupOf(page).replace(/<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, '');
  for (const [, closing, tag = '', attributes = ''] of markup.matchAll(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|[^>"])*)>/gi)) {
    if (closing) {
      open.splice(open.map((each) => each.tag).lastIndexOf(tag));
      continue;
    }
    const id = /\sid="([^"]*)"/.exec(attributes)?.[1];
    const action = /\sdata-action="([^"]*)"/.exec(attributes)?.[1];
    const within = [...open.map((each) => each.id), id].filter((each) => each !== undefined);
    const data = [...attributes.matchAll(/\sdata-(?!action=|i18n)([\w-]+)="([^"]*)"/g)].map(
      ([, name, value]) => `${name}=${value}`,
    );
    elements.push({ id, action, data, within });
    if (!VOID_ELEMENTS.has(tag) && !attributes.endsWith('/')) open.push({ tag, id });
  }
  return elements;
};

const recordDocumentListeners = (document: { addEventListener: unknown; removeEventListener: unknown }) => {
  const listeners: { type: string; listener: (event: unknown) => void }[] = [];
  document.addEventListener = (type: string, listener: (event: unknown) => void) =>
    void listeners.push({ type, listener });
  document.removeEventListener = (type: string, listener: (event: unknown) => void) => {
    const at = listeners.findIndex((entry) => entry.type === type && entry.listener === listener);
    if (at !== -1) listeners.splice(at, 1);
  };
  return {
    types: () => listeners.map((entry) => entry.type).sort(),
  };
};

const recordCalls = (fragment: Fragment, name: string) => {
  const calls: unknown[][] = [];
  fragment.scope[name] = (...args: unknown[]) => void calls.push(args);
  return calls;
};

const SORT = (root: string, columns: string[]) => columns.map((column) => `${root} sort column=${column}`);
const close = (modal: string) => `${modal} close-modal modal=${modal}`;
const dialog = (modal: string, ...controls: string[]) => [
  close(modal),
  ...controls.map((control) => `${modal} ${control}`),
  close(modal),
];

const STATIC_CONTROLS: Record<string, string[]> = {
  overview: [],
  pending: [
    ...SORT('pending-grid', ['date', 'type', 'description', 'category', 'account', 'amount']),
    ...dialog('modal-confirm-tx', 'confirm'),
  ],
  accounts: [
    ...['all', 'checking', 'savings', 'investment', 'wallet'].map(
      (filter) => `accounts-workspace filter-accounts filter=${filter}`,
    ),
    ...['open-add-tx', 'open-add-transfer', 'filter-text', 'filter-select', 'filter-select'].map(
      (action) => `accounts-workspace ${action}`,
    ),
    ...SORT('accounts-workspace', ['date', 'description', 'category', 'amount']),
    ...dialog('modal-add-tx', 'create-tx', 'set-type prefix=add type=expense', 'set-type prefix=add type=income'),
    ...dialog('modal-add-transfer', 'create-transfer'),
    ...dialog('modal-edit-tx', 'save-tx', 'set-type prefix=edit type=expense', 'set-type prefix=edit type=income'),
  ],
  cards: [
    ...[
      'edit-card',
      'add-card',
      'select-bill type=past',
      'select-bill type=current',
      'select-bill type=future',
      'pay-bill',
      'revert-payment',
    ].map((control) => `bill-workspace ${control}`),
    ...SORT('bill-statement', ['date', 'description', 'category', 'amount']),
    'bill-statement add-charge',
    'bill-statement search-charges',
    ...dialog('modal-add-tx', 'create-charge', 'new-purchase'),
    ...dialog('modal-add-card', 'create-card', 'preview-card', 'preview-card', 'preview-card-currency'),
    ...dialog('modal-edit-card', 'save-card', 'preview-card-edit', 'preview-card-edit'),
    ...dialog('modal-reassign', 'save-bill-link'),
    ...dialog('modal-revert-payment', 'revert'),
    ...dialog('modal-pay-bill', 'pay'),
    ...dialog('modal-confirm-tx', 'confirm'),
  ],
};

const DOCUMENT_LISTENERS: Record<string, string[]> = {
  overview: ['click'],
  pending: ['click', 'click', 'keydown'],
  accounts: ['click', 'keydown'],
  cards: ['click', 'keydown'],
};

describe.each(Object.keys(STATIC_CONTROLS))('%s static controls', (page) => {
  it('each keeps its action and its data, under its root', () => {
    const roots = loadFragment(page).delegatedRoots;
    const found = elementsOf(page)
      .filter(({ action }) => action !== undefined)
      .map(({ action, data, within }) =>
        [[...within].reverse().find((id) => roots.includes(id)), action, ...data].join(' '),
      );
    expect(found).toEqual(STATIC_CONTROLS[page]);
  });
});

describe.each(Object.keys(DOCUMENT_LISTENERS))('%s document listeners', (page) => {
  it('are the same after the first load and after the fifth visit, and leave with the page', () => {
    let listeners!: ReturnType<typeof recordDocumentListeners>;
    const fragment = loadFragment(page, {
      beforeRun: (document) => void (listeners = recordDocumentListeners(document)),
    });
    expect(listeners.types()).toEqual(DOCUMENT_LISTENERS[page]);

    [2, 3, 4, 5].forEach(() => fragment.reload());
    expect(listeners.types()).toEqual(DOCUMENT_LISTENERS[page]);

    fragment.supersede();
    expect(listeners.types()).toEqual([]);
  });
});

// A text box fires `change` on blur, and a render there swaps the row under the click that took the focus away.
describe.each([
  ['accounts', 'filter-text', 'input', 'renderTransactionsTable'],
  ['accounts', 'filter-type', 'change', 'renderTransactionsTable'],
  ['accounts', 'filter-category', 'change', 'renderTransactionsTable'],
  ['cards', 'card-add-name', 'input', 'updateCardPreview'],
  ['cards', 'card-add-limit', 'input', 'updateCardPreview'],
  ['cards', 'card-add-currency', 'change', 'updateCardPreview'],
  ['cards', 'card-edit-name', 'input', 'updateCardEditPreview'],
  ['cards', 'card-edit-limit', 'input', 'updateCardEditPreview'],
] as const)('%s: #%s', (page, id, type, runs) => {
  it(`runs ${runs} on ${type} and on nothing else`, () => {
    const fragment = loadFragment(page);
    const calls = recordCalls(fragment, runs);
    const { action = '', within } = elementsOf(page).find((each) => each.id === id)!;
    const root = fragment.document.getElementById(
      [...within].reverse().find((each) => fragment.delegatedRoots.includes(each))!,
    );

    root.fireEvent(type === 'input' ? 'change' : 'input', { target: control(action) });
    expect(calls).toEqual([]);

    root.fireEvent(type, { target: control(action) });
    expect(calls).toHaveLength(1);
  });
});

describe.each(CASES)('$page: $type on $action', ({ page, root, type, action, data: dataset, runs, with: args }) => {
  it(`runs ${runs}, from the listener on #${root}`, () => {
    const fragment = loadFragment(page);
    const calls = recordCalls(fragment, runs);
    const element = control(action, dataset);
    const event = { target: element, preventDefault() {} };

    fragment.document.getElementById(root).fireEvent(type, event);

    expect(calls).toEqual([args(element, event)]);
  });
});

describe.each(PAGES)('%s controls', (page) => {
  it('name only actions its table has, and the table only actions a control names', () => {
    const { scope } = loadFragment(page);
    const named = [...dashboardSource(page).matchAll(/data-action="([\w-]+)"/g)].map((match) => match[1]);
    const listed = Object.values(scope.ACTIONS as Record<string, object>).flatMap((actions) => Object.keys(actions));
    expect([...new Set(named)].sort()).toEqual([...new Set(listed)].sort());
  });

  const elements = elementsOf(page);
  const roots = loadFragment(page).delegatedRoots;
  const isUnderRoot = (within: string[]) => within.some((id) => roots.includes(id));

  it('delegates on the roots its cases name', () => {
    const cases = CASES.filter((each) => each.page === page).map(({ root }) => root);
    expect([...roots].sort()).toEqual([...new Set(cases)].sort());
  });

  it('delegates on ids its markup has', () => {
    expect(roots.filter((root) => !elements.some(({ id }) => id === root))).toEqual([]);
  });

  it('has none of those inside another, so one event runs one listener', () => {
    const nested = elements.filter(
      ({ id = '', within }) => roots.includes(id) && within.some((each) => each !== id && roots.includes(each)),
    );
    expect(nested).toEqual([]);
  });

  it('has every control of its markup, and every place it builds controls in, under one of those', () => {
    const controls = elements.filter(({ action, within }) => action !== undefined && !isUnderRoot(within));
    const containers = CONTROL_CONTAINERS[page]!.filter(
      (container) => !isUnderRoot(elements.find(({ id }) => id === container)?.within ?? []),
    );
    expect({ controls, containers }).toEqual({ controls: [], containers: [] });
  });

  it('ignores a click or a key outside every control', () => {
    const fragment = loadFragment(page);
    const target = { closest: () => null };
    const listened = CASES.filter((each) => each.page === page);
    expect(() =>
      listened.forEach(({ root, type }) => fragment.document.getElementById(root).fireEvent(type, { target })),
    ).not.toThrow();
  });
});

describe.each(PAGES.filter((page) => !(page in DOCUMENT_LISTENERS)))('%s on the document', (page) => {
  it('leaves no extra listener after five visits', () => {
    const fragment = loadFragment(page);
    const listeners = recordDocumentListeners(fragment.document);
    fragment.reload();
    const oneVisit = listeners.types();
    [2, 3, 4, 5].forEach(() => fragment.reload());

    expect(listeners.types()).toEqual(oneVisit);
  });
});

describe('budget.html category rows from the keyboard', () => {
  const press = (key: string) => {
    const fragment = loadFragment('budget');
    const toggled = recordCalls(fragment, 'toggleAccordion');
    let prevented = false;
    const target = control('toggle-row', { row: 'inc-cat-1' });
    fragment.document.getElementById('budget-categories').fireEvent('keydown', {
      target,
      key,
      preventDefault: () => (prevented = true),
    });
    return { toggled, prevented };
  };

  it.each(['Enter', ' '])('opens the row on %j without scrolling the page', (key) => {
    expect(press(key)).toEqual({ toggled: [['inc-cat-1']], prevented: true });
  });

  it('leaves other keys alone', () => {
    expect(press('Tab')).toEqual({ toggled: [], prevented: false });
  });
});

describe('dashboards.html upload area', () => {
  it('opens the file chooser on a click', () => {
    const fragment = loadFragment('dashboards');
    let chosen = 0;
    fragment.document.getElementById('dash-file').click = () => void (chosen += 1);
    const target = control('pick-file');

    fragment.document.getElementById('dashboard-panels').fireEvent('click', { target });

    expect(chosen).toBe(1);
  });
});

describe('categories.html kind buttons', () => {
  it.each(['expense', 'income', 'both'])('carry the %s kind the set-kind action reads', (kind) => {
    expect(markupOf('categories')).toContain(`id="btn-kind-${kind}" data-kind="${kind}" data-action="set-kind"`);
  });
});

describe('the attributes a built control carries', () => {
  const NAME = `O'Neil "<b>"`;
  const ESCAPED = 'O&#039;Neil &quot;&lt;b&gt;&quot;';

  const built = async (page: string, load: string, api: ReturnType<typeof contract>, lists: string[]) => {
    const fragment = loadFragment(page, { locale: 'en-US' });
    fragment.sandbox.fetch = api.fetch;
    await fragment.scope[load]();
    return lists.map((list) => fragment.document.getElementById(list).innerHTML).join('');
  };

  it('tags: the id and the name of the tag to delete', async () => {
    const api = contract().serve('GET', PATH.tags, [{ id: 'tag-1', name: NAME }]);
    const html = await built('tags', 'loadTagsData', api, ['tags-list']);
    expect(html).toContain(`data-action="delete-tag" data-id="tag-1" data-name="${ESCAPED}"`);
  });

  it('dashboards: the name on each button of a row', async () => {
    const api = contract().serve('GET', PATH.dashboards, [{ ...DASHBOARD_LIST_ITEM, name: NAME }]);
    const html = await built('dashboards', 'loadDashboards', api, ['dashboard-list']);
    ['view-code', 'download', 'delete-dashboard'].forEach((action) =>
      expect(html).toContain(`data-action="${action}" data-name="${ESCAPED}"`),
    );
  });

  it('budget: the row to open, beside an escaped category name', async () => {
    const named = { categoryName: NAME };
    const api = contract()
      .serve('GET', PATH.budgetStatus, BUDGET_STATUS)
      .serve('GET', PATH.transactions, {
        items: [
          { ...INCOME_TRANSACTION, ...named },
          { ...TRANSACTION, ...named },
        ],
      });
    const fragment = loadFragment('budget', { locale: 'en-US' });
    fragment.sandbox.fetch = api.fetch;
    fragment.document.getElementById('month-select').value = '7';
    fragment.document.getElementById('year-select').value = '2026';
    fragment.document.getElementById('currency-select').value = 'USD';
    fragment.scope.currentDisplayCurrency = 'USD';
    await fragment.scope.loadDashboardData();

    ['income', 'expense'].forEach((kind) => {
      const html = fragment.document.getElementById(`${kind}-categories-list`).innerHTML;
      const row = `${kind.slice(0, 3)}-cat-0`;
      expect(html).toContain(`id="${row}"`);
      expect(html).toContain(`data-action="toggle-row" data-row="${row}"`);
      expect(html).toContain(ESCAPED);
      expect(html).not.toContain('<b>');
    });
  });
});

// The data attributes of each control with that action in the HTML a page built, read as the browser would.
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'" };
const datasetsOf = (html: string, action: string) =>
  [...html.matchAll(/<button\b[^>]*>/g)]
    .filter(([tag]) => tag.includes(`data-action="${action}"`))
    .map(([tag]) =>
      Object.fromEntries(
        [...tag.matchAll(/data-([\w-]+)="([^"]*)"/g)].map(([, name = '', value = '']) => [
          name,
          value.replace(/&(?:amp|lt|gt|quot|#039);/g, (entity) => ENTITIES[entity] ?? entity),
        ]),
      ),
    );

const HOSTILE = `O'Neil "<b>" & \\ co\nline 2`;
const HOSTILE_ROW = { id: `id"'<>`, description: HOSTILE, date: '2026-09-05', type: 'expense', currency: 'USD' };

const clicked = (fragment: Fragment, action: string, html: string, runs: string) => {
  const calls = recordCalls(fragment, runs);
  const [dataset] = datasetsOf(html, action);
  fragment.scope.ACTIONS.click[action]({ dataset });
  return calls;
};

const builtRows = {
  overview: (row: Record<string, unknown>) => {
    const fragment = loadFragment('overview', { locale: 'en-US' });
    fragment.scope.allTransactions = [{ ...row, status: 'pending' }];
    fragment.scope.renderPendingWidget();
    return { fragment, html: fragment.document.getElementById('pending-items-container').innerHTML };
  },
  pending: (row: Record<string, unknown>) => {
    const fragment = loadFragment('pending', { locale: 'en-US' });
    const html = fragment.scope.renderTableRow({ ...row, accountName: 'Wallet' }, '2026-01-01').innerHTML as string;
    return { fragment, html };
  },
  cards: (row: Record<string, unknown>) => {
    const fragment = loadFragment('cards', { locale: 'en-US' });
    fragment.scope.currentBill = { bill: { status: 'open' } };
    const container = fragment.document.getElementById('bill-txs-list');
    fragment.scope.renderTxItem({ ...row, status: 'pending' }, container, false);
    return { fragment, html: container.innerHTML };
  },
};

describe('the values a built row hands its action', () => {
  it.each([
    ['overview', 'confirm-pending', 'confirmPendingTransaction', [HOSTILE_ROW.id, HOSTILE]],
    ['pending', 'confirm-tx', 'confirmTx', [HOSTILE_ROW.id, HOSTILE, HOSTILE_ROW.date, 12.5]],
    ['pending', 'delete-tx', 'deleteTx', [HOSTILE_ROW.id, HOSTILE]],
    ['cards', 'confirm-tx', 'confirmTx', [HOSTILE_ROW.id, HOSTILE, HOSTILE_ROW.date, 12.5]],
    ['cards', 'move-tx', 'openReassignModal', [HOSTILE_ROW.id, HOSTILE, HOSTILE_ROW.date, 12.5]],
    ['cards', 'delete-tx', 'deleteTx', [HOSTILE_ROW.id, HOSTILE]],
  ] as const)('%s: %s gets them back as they were, from escaped attributes', (page, action, runs, expected) => {
    const { fragment, html } = builtRows[page]({ ...HOSTILE_ROW, amount: 12.5 });

    expect(html).not.toContain('<b>');
    expect(clicked(fragment, action, html, runs)).toEqual([expected]);
  });

  it.each([
    ['null', null, 'confirm-tx', 'confirmTx'],
    ['absent', undefined, 'confirm-tx', 'confirmTx'],
    ['null', null, 'move-tx', 'openReassignModal'],
    ['absent', undefined, 'move-tx', 'openReassignModal'],
  ] as const)('cards: a charge whose amount is %s still reaches %s without one', (_case, amount, action, runs) => {
    const { fragment, html } = builtRows.cards({ ...HOSTILE_ROW, amount });
    const calls = clicked(fragment, action, html, runs);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.[3]).toBe(amount);
  });

  it('accounts: the id of the row, escaped, on both its buttons', () => {
    const fragment = loadFragment('accounts', { locale: 'en-US' });
    fragment.scope.activeAccount = { name: 'Wallet', type: 'wallet' };
    const html = fragment.scope.transactionRowHtml({ ...HOSTILE_ROW, amount: 1, accountName: 'Wallet' }) as string;

    expect(clicked(fragment, 'edit-tx', html, 'openEditTxModal')).toEqual([[HOSTILE_ROW.id]]);
    expect(clicked(fragment, 'delete-tx', html, 'deleteTx')).toEqual([[HOSTILE_ROW.id]]);
  });
});

describe('cards.html search box', () => {
  it('is highlighted while it has the focus, and restored when it loses it', () => {
    const fragment = loadFragment('cards');
    const input = control('search-charges');
    const style = input.style as Record<string, unknown>;
    const root = fragment.document.getElementById('bill-statement');

    root.fireEvent('focusin', { target: input });
    expect(style.borderColor).toBe('var(--accent-primary)');
    expect(style.boxShadow).toBe('0 0 0 3px rgba(139, 92, 246, 0.15)');

    root.fireEvent('focusout', { target: input });
    expect(style.borderColor).toBe('rgba(255, 255, 255, 0.08)');
    expect(style.boxShadow).toBe('none');
  });
});

// A dropdown option only reaches the page's change listener if the event it dispatches bubbles.
describe.each(['accounts', 'cards'])('%s.html custom dropdown', (page) => {
  it('announces a picked option with a change that bubbles', () => {
    const fragment = loadFragment(page);
    fragment.sandbox.Event = class {
      bubbles: boolean;
      constructor(
        public type: string,
        init?: { bubbles?: boolean },
      ) {
        this.bubbles = init?.bubbles ?? false;
      }
    };
    const announced: unknown[] = [];
    const select = {
      ...makeStubElement(),
      nextElementSibling: null,
      parentNode: { insertBefore() {} },
      options: Object.assign([{ value: 'BTC', textContent: 'BTC' }], {}),
      selectedIndex: 0,
      dispatchEvent: (event: unknown) => void announced.push(event),
    };
    const created: ReturnType<typeof makeStubElement>[] = [];
    fragment.document.createElement = () => {
      const element = Object.assign(makeStubElement(), { append() {} });
      created.push(element);
      return element;
    };
    fragment.document.querySelectorAll = () => [select] as never;

    fragment.scope.initCustomSelects();
    const option = created.find((element) => element.className === 'select-option-custom');
    option?.fireEvent('click', { stopPropagation() {} });

    expect(announced).toEqual([expect.objectContaining({ type: 'change', bubbles: true })]);
  });
});
