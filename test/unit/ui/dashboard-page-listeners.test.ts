import { describe, expect, it } from 'vitest';
import { dashboardSource } from './dashboard-sources.js';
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

const ID_AND_NAME = { id: 't1', name: `O'Neil "x"` };
const NAME = { name: 'Food' };

type Row = [string, string, string, string, Record<string, string>, string, Case['with']];

const ROWS: Row[] = [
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
  ['categories', 'categories-panel', 'click', 'delete-category', NAME, 'handleDeleteCategory', data('Food')],
  ['categories', 'categories-panel', 'click', 'delete-subcategory', NAME, 'handleDeleteSubcategory', data('Food')],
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

const recordCalls = (fragment: Fragment, name: string) => {
  const calls: unknown[][] = [];
  fragment.scope[name] = (...args: unknown[]) => void calls.push(args);
  return calls;
};

describe.each(CASES)('$page: $type on $action', ({ page, root, type, action, data: dataset, runs, with: args }) => {
  it(`runs ${runs}, from the listener on #${root}`, () => {
    const fragment = loadFragment(page);
    const calls = recordCalls(fragment, runs);
    const element = control(action, dataset);
    const event = { target: element };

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

  it('ignores a click or a key outside every control', () => {
    const fragment = loadFragment(page);
    const target = { closest: () => null };
    const roots = CASES.filter((each) => each.page === page);
    expect(() =>
      roots.forEach(({ root, type }) => fragment.document.getElementById(root).fireEvent(type, { target })),
    ).not.toThrow();
  });

  it('leaves no extra listener on the document after five visits', () => {
    const fragment = loadFragment(page);
    const listeners: { type: string; listener: (event: unknown) => void }[] = [];
    fragment.document.addEventListener = (type: string, listener: (event: unknown) => void) =>
      void listeners.push({ type, listener });
    fragment.document.removeEventListener = (type: string, listener: (event: unknown) => void) => {
      const at = listeners.findIndex((entry) => entry.type === type && entry.listener === listener);
      if (at !== -1) listeners.splice(at, 1);
    };
    fragment.reload();
    const oneVisit = listeners.map((entry) => entry.type).sort();
    [2, 3, 4, 5].forEach(() => fragment.reload());

    [...listeners].forEach((entry) => entry.listener({ type: entry.type, target: { closest: () => null } }));

    expect(listeners.map((entry) => entry.type).sort()).toEqual(oneVisit);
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
