import { describe, expect, it } from 'vitest';
import {
  type CategoryReferences,
  CategorySchema,
  categoryErrors,
  SubCategorySchema,
} from '../../../src/models/category.js';
import { notFound, validation } from '../../../src/models/error.js';
import { SHARED_DEFAULT_READ_ONLY_MESSAGE, sharedDefaultErrors } from '../../../src/models/tenancy.js';
import { contract, PATH, requestIssues, STATUS, TEST_CONFIRMATION, type Init, type Sent } from './api-contract.js';
import {
  LANGUAGES,
  loadFragment,
  makeStubElement,
  type StubElement,
  submit,
  tableOf,
  messagesOf,
  fill,
  later,
  type Fragment,
} from './fragment-sandbox.js';

// ui/dashboards/categories.html runs next to the real shell helpers (fragment-sandbox.ts); `fetch` answers nothing
// unless a test gives it an answer, so the page's own first load stays dormant.
type Answer = (url: string, init?: Init) => Promise<unknown>;

const ok = (body: unknown) => Promise.resolve({ ok: true, status: STATUS.ok, json: () => Promise.resolve(body) });
// A refusal that is not one of the API's replies, as a proxy or a crashed server sends it.
const refusedMalformed = (status: number, error?: Record<string, unknown>) => () =>
  Promise.resolve({
    ok: false,
    status,
    json: () => (error ? Promise.resolve({ error }) : Promise.reject(new Error('not json'))),
  });
const offline = () => Promise.reject(new Error('offline'));

// Both deletes in their two steps: a preview naming the node and its merchant rules, then the deletion.
const previewingDeletes = () =>
  contract()
    .previewFirst('DELETE', PATH.categoryByName, { name: 'Food', kind: 'expense', merchantRules: 2 })
    .serve('DELETE', PATH.categoryByName, { deleted: true })
    .previewFirst('DELETE', PATH.subCategoryByName, { name: 'Groceries', kind: 'expense', merchantRules: 0 })
    .serve('DELETE', PATH.subCategoryByName, { deleted: true });
const WRITE_ROUTES = [
  ['POST', PATH.categories],
  ['POST', PATH.subCategories],
  ['DELETE', PATH.categoryByName],
  ['DELETE', PATH.subCategoryByName],
] as const;
// The contract answering every write the page makes with the same refusal, built by the API's own error schema.
const refusing = (status: number, error: unknown) =>
  WRITE_ROUTES.reduce((api, [method, path]) => api.refuse(method, path, status, error), contract());

type Row = Record<string, unknown>;
// A default is shared by every user: the seed's id and its localized names. The rest are a user's own (names: null).
const EDUCATION: Row = {
  id: 'cat-education',
  name: 'Education',
  kind: 'expense',
  kindLabel: 'Expense',
  names: { pt: 'Educação', es: 'Educación' },
};
const FOOD: Row = { id: 'u-food', name: 'Food', kind: 'expense', kindLabel: 'Expense', names: null };
const SALARY: Row = { id: 'u-salary', name: 'Salary', kind: 'income', kindLabel: 'Income', names: null };
const REFUNDS: Row = { id: 'u-refunds', name: 'Refunds', kind: 'both', kindLabel: 'Both', names: null };
const GROCERIES: Row = {
  id: 'sub-groceries',
  name: 'Groceries',
  parentId: 'u-food',
  parentName: 'Food',
  kind: 'expense',
};
const BAKERY: Row = { id: 'sub-bakery', name: 'Bakery', parentId: 'u-food', parentName: 'Food', kind: 'expense' };

const recording = (answer: Answer) => {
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

const listsOf =
  (categories: unknown[], subCategories: unknown[]): Answer =>
  (url, init) =>
    init?.method ? ok({}) : ok(url === PATH.categories ? categories : subCategories);

const html = (fragment: Fragment, id: string) => fragment.document.getElementById(id).innerHTML as string;
const inputs = (fragment: Fragment, values: Record<string, string>) =>
  Object.entries(values).forEach(([id, value]) => {
    fragment.document.getElementById(id).value = value;
  });

const pageWith = (
  locale: string,
  { categories = [FOOD, SALARY], subs = [GROCERIES], confirmed = true } = {},
): Fragment => {
  const fragment = loadFragment('categories', { locale });
  fragment.sandbox.confirm = () => confirmed;
  fragment.scope.categories = categories;
  fragment.scope.subcategories = subs;
  fragment.scope.renderTreeView();
  return fragment;
};

// A category drawn in the tree: the node and the parts a control finds from the node it sits in. A category of kind
// both is drawn twice, so a test can hold two copies and see that a click touches only its own.
type Part = StubElement & { classes: Set<string> };
const part = (initial: string[] = []): Part => {
  const classes = new Set(initial);
  const element = makeStubElement() as Part;
  element.classes = classes;
  element.classList = {
    add: (name: string) => void classes.add(name),
    remove: (name: string) => void classes.delete(name),
    toggle: (name: string, force?: boolean) =>
      (force ?? !classes.has(name)) ? void classes.add(name) : void classes.delete(name),
    contains: (name: string) => classes.has(name),
  } as never;
  return element;
};
const nodeCopy = (id: string, { collapsed = false } = {}) => {
  const node = part(collapsed ? ['collapsed'] : []);
  const nest = part(collapsed ? ['hidden'] : []);
  const toggle = part(collapsed ? ['collapsed'] : []);
  const form = part(['hidden']);
  const input = part();
  const parts: Record<string, Part> = {
    '.subcategories-nest': nest,
    '.btn-collapse': toggle,
    '.inline-subcat-form': form,
    '.inline-subcat-form input': input,
  };
  Object.assign(node, { dataset: { id }, closest: () => node, querySelector: (selector: string) => parts[selector] });
  return { node, nest, toggle, form, input, trigger: { closest: () => node } };
};

describe('categories.html answers every action in the page language', () => {
  type Prepared = { run: () => Promise<unknown>; typed?: { value: string } };
  type Action = {
    name: string;
    prepare: (fragment: Fragment) => Prepared;
    request: Sent;
    // The success toast, the fallback for a refusal that says nothing, and the name the toast is about.
    success: string;
    fallback: string;
    subject: string;
  };

  const CATEGORY_FIELDS = { 'cat-name': ' Leisure ', 'cat-kind': 'income' };
  const ACTIONS: Action[] = [
    {
      name: 'create a category',
      prepare: (fragment) => {
        inputs(fragment, CATEGORY_FIELDS);
        return {
          run: () => fragment.sandbox.categoriesPage.handleCreateCategory(submit),
          typed: fragment.document.getElementById('cat-name'),
        };
      },
      request: { method: 'POST', url: PATH.categories, body: { name: 'Leisure', kind: 'income' } },
      success: 'toast_category_created',
      fallback: 'error_create_category_fallback',
      subject: 'Leisure',
    },
    {
      name: 'create a sub-category',
      prepare: (fragment) => {
        const copy = nodeCopy('u-food');
        copy.input.value = ' Snacks ';
        return { run: () => fragment.sandbox.categoriesPage.saveSubcategory(copy.trigger), typed: copy.input };
      },
      request: { method: 'POST', url: PATH.subCategories, body: { parentId: 'u-food', name: 'Snacks' } },
      success: 'toast_subcategory_created',
      fallback: 'error_create_subcategory_fallback',
      subject: 'Snacks',
    },
    {
      name: 'delete a category',
      prepare: (fragment) => ({
        run: () => fragment.sandbox.categoriesPage.handleDeleteCategory('u-drink', 'Food & Drink'),
      }),
      request: { method: 'DELETE', url: '/api/categories/u-drink', body: {} },
      success: 'toast_category_deleted',
      fallback: 'error_delete_category_fallback',
      subject: 'Food & Drink',
    },
    {
      name: 'delete a sub-category',
      prepare: (fragment) => ({
        run: () => fragment.sandbox.categoriesPage.handleDeleteSubcategory('sub-groceries', 'Groceries'),
      }),
      request: { method: 'DELETE', url: '/api/sub-categories/sub-groceries', body: {} },
      success: 'toast_subcategory_deleted',
      fallback: 'error_delete_subcategory_fallback',
      subject: 'Groceries',
    },
  ];

  describe.each(LANGUAGES)('in %s', (tag, key) => {
    describe.each(ACTIONS)('$name', (action) => {
      const table = (fragment: Fragment) => tableOf(fragment, key);

      it('sends a request its route takes', () => {
        expect(requestIssues(action.request)).toEqual([]);
      });

      it('sends the write and reports it in the page language, then reloads the tree', async () => {
        const fragment = pageWith(tag);
        const { writes, requested, fetch } = recording(listsOf([], []));
        fragment.sandbox.fetch = fetch;

        const { run, typed } = action.prepare(fragment);
        await run();

        expect(writes).toEqual([action.request]);
        expect(messagesOf(fragment)).toEqual([fill(table(fragment)[action.success] ?? '', { name: action.subject })]);
        expect(fragment.toasts[0]?.kind).toBe('success');
        expect(requested.slice(-2).sort()).toEqual([PATH.categories, PATH.subCategories]);
        if (typed) expect(typed.value).toBe('');
      });

      it('keeps what was typed and reloads nothing when the server refuses', async () => {
        const fragment = pageWith(tag);
        const api = refusing(STATUS.unprocessable, validation(['no']));
        fragment.sandbox.fetch = api.fetch;
        const { run, typed } = action.prepare(fragment);
        await run();

        expect(api.sent.map((request) => request.url)).toEqual([action.request.url]);
        expect(api.violations()).toEqual([]);
        if (typed) expect(typed.value).not.toBe('');
      });

      it.each([
        ['succeeds', listsOf([], [])],
        ['is refused', refusing(STATUS.unprocessable, validation(['no'])).fetch],
        ['is lost to the network', offline],
      ])('shows the loading overlay for the whole write and hides it once it %s', async (_outcome, answer) => {
        const fragment = pageWith(tag);
        const overlay: string[] = [];
        const { classList } = fragment.document.getElementById('list-loading');
        classList.toggle = ((_name: string, force?: boolean) => overlay.push(force ? 'add' : 'remove')) as never;
        fragment.sandbox.fetch = answer;

        await action.prepare(fragment).run();

        expect(overlay[0]).toBe('add');
        expect(overlay.at(-1)).toBe('remove');
      });

      // A validation refusal of a delete reads as the read-only sentence, so only a create shows the server's reasons.
      if (action.request.method === 'POST') {
        it('reports the server’s own words when it refuses with issues and a hint', async () => {
          const fragment = pageWith(tag);
          const api = refusing(STATUS.unprocessable, { ...validation(['too short', 'no']), hint: 'try again' });
          fragment.sandbox.fetch = api.fetch;

          await action.prepare(fragment).run();

          expect(api.violations()).toEqual([]);
          expect(messagesOf(fragment)).toEqual(['too short no try again']);
          expect(fragment.toasts[0]?.kind).toBe('error');
        });
      }

      it.each([
        ['an empty 500', refusedMalformed(500)],
        ['an error without issues', refusedMalformed(500, { code: 'something_else' })],
        ['a lost network', offline],
      ])('falls back to the write’s own message for %s', async (_name, answer) => {
        const fragment = pageWith(tag);
        fragment.sandbox.fetch = answer;

        await action.prepare(fragment).run();

        expect(messagesOf(fragment)).toEqual([table(fragment)[action.fallback]]);
      });

      it('does not treat a code that looks like an object member as one it knows', async () => {
        const fragment = pageWith(tag);
        fragment.sandbox.fetch = refusedMalformed(409, { code: 'constructor', issues: ['plain issue'] });
        await action.prepare(fragment).run();
        expect(messagesOf(fragment)).toEqual(['plain issue']);
      });

      it('shows its answer but leaves the page that replaced it alone when it answers late', async () => {
        const fragment = pageWith(tag);
        const cleared: string[] = [];
        fragment.document.getElementById('list-loading').classList.remove = () => cleared.push('loading');
        const { requested, fetch } = recording(() =>
          later(20).then(() => ({ ok: true, json: () => Promise.resolve({}) })),
        );
        fragment.sandbox.fetch = fetch;
        const list = fragment.document.getElementById('expense-tree-list');
        list.innerHTML = 'replacement';

        const pending = action.prepare(fragment).run();
        fragment.supersede();
        await pending;

        expect(messagesOf(fragment)).toEqual([fill(table(fragment)[action.success] ?? '', { name: action.subject })]);
        expect(requested).toEqual([action.request.url]);
        expect(list.innerHTML).toBe('replacement');
        expect(cleared).toEqual([]);
      });
    });
  });

  it('confirms nothing when the user declines the preview of a delete', async () => {
    const fragment = pageWith('en-US', { confirmed: false });
    const api = previewingDeletes();
    const { writes, fetch } = recording(api.fetch);
    fragment.sandbox.fetch = fetch;

    await fragment.sandbox.categoriesPage.handleDeleteCategory('u-food', 'Food');
    await fragment.sandbox.categoriesPage.handleDeleteSubcategory('sub-groceries', 'Groceries');

    expect(writes).toEqual([
      { method: 'DELETE', url: '/api/categories/u-food', body: {} },
      { method: 'DELETE', url: '/api/sub-categories/sub-groceries', body: {} },
    ]);
    expect(api.violations()).toEqual([]);
    expect(fragment.toasts).toEqual([]);
  });

  it('deletes in two steps: the preview, then the confirmation it issued', async () => {
    const fragment = pageWith('en-US');
    const api = previewingDeletes();
    const { writes, fetch } = recording((url, init) => (init?.method ? api.fetch(url, init) : ok([])));
    fragment.sandbox.fetch = fetch;

    await fragment.sandbox.categoriesPage.handleDeleteCategory('u-food', 'Food');

    expect(writes).toEqual([
      { method: 'DELETE', url: '/api/categories/u-food', body: {} },
      { method: 'DELETE', url: '/api/categories/u-food', body: { confirmation: TEST_CONFIRMATION } },
    ]);
    expect(api.violations()).toEqual([]);
    expect(fragment.toasts.map((toast) => toast.kind)).toEqual(['success']);
  });

  describe.each(LANGUAGES)('the confirm prompts in %s', (tag, key) => {
    it('are the page language, name the item and say it cannot be undone', async () => {
      const fragment = pageWith(tag);
      const asked: string[] = [];
      fragment.sandbox.confirm = (question: string) => (asked.push(question), false);
      fragment.sandbox.fetch = previewingDeletes().fetch;

      await fragment.sandbox.categoriesPage.handleDeleteCategory('u-food', 'Food');
      await fragment.sandbox.categoriesPage.handleDeleteSubcategory('sub-groceries', 'Groceries');

      const table = tableOf(fragment, key);
      expect(asked).toEqual([
        fill(table.confirm_delete_category ?? '', { name: 'Food', merchantRules: '2' }),
        fill(table.confirm_delete_subcategory ?? '', { name: 'Groceries', merchantRules: '0' }),
      ]);
    });
  });

  it('creates nothing for a blank category name, and asks for the name of a blank sub-category', async () => {
    const fragment = pageWith('en-US');
    const { requested, fetch } = recording(listsOf([], []));
    fragment.sandbox.fetch = fetch;
    const copy = nodeCopy('u-food');
    copy.input.value = '  ';
    inputs(fragment, { 'cat-name': '   ' });

    await fragment.sandbox.categoriesPage.handleCreateCategory(submit);
    await fragment.sandbox.categoriesPage.saveSubcategory(copy.trigger);

    expect(requested).toEqual([]);
    expect(messagesOf(fragment)).toEqual([tableOf(fragment, 'en').toast_subcategory_name_required]);
  });
});

describe.each(LANGUAGES)('categories.html in %s refuses with its own message by code', (tag, key) => {
  // The reply is the one the API's error schema of that status parses.
  const refusal =
    (write: () => Promise<unknown>, error: unknown, status: number = STATUS.conflict) =>
    async (fragment: Fragment) => {
      const api = refusing(status, error);
      fragment.sandbox.fetch = api.fetch;
      await write();
      expect(api.violations()).toEqual([]);
      return messagesOf(fragment).at(-1);
    };

  it('a duplicate category name', async () => {
    const fragment = pageWith(tag);
    inputs(fragment, { 'cat-name': 'Food', 'cat-kind': 'expense' });
    const message = await refusal(
      () => fragment.sandbox.categoriesPage.handleCreateCategory(submit),
      categoryErrors.duplicateName('category', 'Food'),
    )(fragment);
    expect(message).toBe(fill(tableOf(fragment, key).error_duplicate_category ?? '', { name: 'Food' }));
  });

  it('a duplicate sub-category name, worded differently from the category one', async () => {
    const fragment = pageWith(tag);
    const copy = nodeCopy('u-food');
    copy.input.value = 'Groceries';
    const message = await refusal(
      () => fragment.sandbox.categoriesPage.saveSubcategory(copy.trigger),
      categoryErrors.duplicateName('sub_category', 'Groceries'),
    )(fragment);
    const table = tableOf(fragment, key);
    expect(message).toBe(fill(table.error_duplicate_subcategory ?? '', { name: 'Groceries' }));
    expect(message).not.toBe(fill(table.error_duplicate_category ?? '', { name: 'Groceries' }));
  });

  it('a category in use, with the references the API counted', async () => {
    const fragment = pageWith(tag);
    const message = await refusal(
      () => fragment.sandbox.categoriesPage.handleDeleteCategory('u-food', 'Food'),
      categoryErrors.inUse('category', 'Food', { transactions: 1234, recurring: 2, subCategories: 3, budgets: 1 }),
    )(fragment);
    expect(message).toBe(
      fill(tableOf(fragment, key).error_category_in_use ?? '', {
        name: 'Food',
        transactions: fragment.sandbox.PATTY.formatNumber(1234),
        recurring: '2',
        subCategories: '3',
        budgets: '1',
      }),
    );
  });

  it('a sub-category in use', async () => {
    const fragment = pageWith(tag);
    const message = await refusal(
      () => fragment.sandbox.categoriesPage.handleDeleteSubcategory('sub-groceries', 'Groceries'),
      categoryErrors.inUse('sub_category', 'Groceries', {
        transactions: 4,
        recurring: 0,
        subCategories: 0,
        budgets: 2,
      }),
    )(fragment);
    expect(message).toBe(
      fill(tableOf(fragment, key).error_subcategory_in_use ?? '', {
        name: 'Groceries',
        transactions: '4',
        recurring: '0',
        budgets: '2',
      }),
    );
  });

  it('an in-use answer without references shows the missing counts as a dash, never as 0', async () => {
    const fragment = pageWith(tag);
    const message = await refusal(
      () => fragment.sandbox.categoriesPage.handleDeleteCategory('u-food', 'Food'),
      categoryErrors.inUse('category', 'Food', {} as CategoryReferences),
    )(fragment);
    expect(message).not.toContain('{');
    expect(message).toContain('—');
  });

  it.each([
    [
      'a category',
      (fragment: Fragment) => fragment.sandbox.categoriesPage.handleDeleteCategory('cat-education', 'Education'),
    ],
    [
      'a sub-category',
      (fragment: Fragment) => fragment.sandbox.categoriesPage.handleDeleteSubcategory('sub-groceries', 'Groceries'),
    ],
  ])(
    'deleting %s the server calls read-only: the translated sentence, not the server’s English',
    async (_name, run) => {
      const fragment = pageWith(tag);
      const message = await refusal(() => run(fragment), sharedDefaultErrors.readOnly, STATUS.unprocessable)(fragment);
      expect(message).toBe(tableOf(fragment, key).error_default_read_only);
      expect(message).not.toContain(SHARED_DEFAULT_READ_ONLY_MESSAGE);
    },
  );

  it.each([
    [
      'a category',
      notFound('category', 'u-gone', []),
      'error_unknown_category',
      (f: Fragment) => f.sandbox.categoriesPage.handleDeleteCategory('u-gone', 'Gone'),
    ],
    [
      'a sub-category',
      notFound('sub_category', 'sub-gone', []),
      'error_unknown_subcategory',
      (f: Fragment) => f.sandbox.categoriesPage.handleDeleteSubcategory('sub-gone', 'Gone'),
    ],
  ])('deleting %s that no longer exists says so by name', async (_name, error, messageKey, run) => {
    const fragment = pageWith(tag);
    const message = await refusal(() => run(fragment), error, STATUS.notFound)(fragment);
    expect(message).toBe(fill(tableOf(fragment, key)[messageKey] ?? '', { name: 'Gone' }));
  });

  it('any validation refusal of a delete reads as the read-only sentence (known limit)', async () => {
    const fragment = pageWith(tag);
    const message = await refusal(
      () => fragment.sandbox.categoriesPage.handleDeleteCategory('u-food', 'Food'),
      validation(['some other reason']),
      STATUS.unprocessable,
    )(fragment);
    expect(message).toBe(tableOf(fragment, key).error_default_read_only);
  });
});

describe('categories.html sends what the API accepts', () => {
  const sentBy = async (run: (fragment: Fragment) => Promise<unknown>) => {
    const fragment = pageWith('en-US');
    const { writes, fetch } = recording(listsOf([], []));
    fragment.sandbox.fetch = fetch;
    await run(fragment);
    return writes[0] as Sent;
  };

  it.each(['expense', 'income', 'both'])(
    'a %s category is one the create route takes, with no extra field',
    async (kind) => {
      const sent = await sentBy((fragment) => {
        inputs(fragment, { 'cat-name': 'Leisure', 'cat-kind': kind });
        return fragment.sandbox.categoriesPage.handleCreateCategory(submit);
      });
      expect(requestIssues(sent)).toEqual([]);
      expect(sent.body).toEqual({ name: 'Leisure', kind });
    },
  );

  it('a sub-category is one the create route takes: the parent travels as parentId, with no extra field', async () => {
    const sent = await sentBy((fragment) => {
      const copy = nodeCopy('u-food');
      copy.input.value = 'Snacks';
      return fragment.sandbox.categoriesPage.saveSubcategory(copy.trigger);
    });
    expect(requestIssues(sent)).toEqual([]);
    expect(sent.body).toEqual({ parentId: 'u-food', name: 'Snacks' });
  });

  it('the old sub-category body (categoryId) is what the route refuses', () => {
    expect(
      requestIssues({ method: 'POST', url: PATH.subCategories, body: { categoryId: 'u-food', name: 'x' } }),
    ).not.toEqual([]);
  });
});

describe('categories.html reads the REST shapes', () => {
  it('the rows it is given are rows the output schemas describe, and it reads only their fields', async () => {
    const api = contract()
      .serve('GET', PATH.categories, [FOOD, SALARY, REFUNDS])
      .serve('GET', PATH.subCategories, [GROCERIES, BAKERY]);
    const fragment = loadFragment('categories', { locale: 'en-US' });
    fragment.sandbox.fetch = api.fetch;
    await fragment.scope.loadData();
    expect(html(fragment, 'expense-tree-list')).toContain('Groceries');
    expect(api.violations()).toEqual([]);
  });

  it('answers every delete with the shape the routes send', () => {
    expect(() =>
      contract()
        .serve('DELETE', PATH.categoryByName, { deleted: true })
        .serve('DELETE', PATH.subCategoryByName, { deleted: true }),
    ).not.toThrow();
  });

  it('draws a tree from only id, name and kind of a category and id, name and parentId of a sub-category', () => {
    const fragment = pageWith('en-US', {
      categories: [CategorySchema.pick({ id: true, name: true, kind: true }).parse(FOOD)],
      subs: [SubCategorySchema.pick({ id: true, name: true, parentId: true }).parse(GROCERIES)],
    });
    const expenses = html(fragment, 'expense-tree-list');
    expect(expenses).toContain('Food');
    expect(expenses).toContain('Groceries');
    expect(html(fragment, 'income-tree-list')).toContain(tableOf(fragment, 'en').empty_income);
  });

  it('loads the tree from a bare array of each list, and nests a sub-category under its parentId', async () => {
    const fragment = loadFragment('categories', { locale: 'en-US' });
    fragment.sandbox.fetch = listsOf([FOOD, SALARY, REFUNDS], [BAKERY, GROCERIES]);

    await fragment.scope.loadData();

    const expenses = html(fragment, 'expense-tree-list');
    expect(expenses.indexOf('Food')).toBeLessThan(expenses.indexOf('Bakery'));
    expect(expenses.indexOf('Bakery')).toBeLessThan(expenses.indexOf('Groceries'));
    expect(html(fragment, 'income-tree-list')).toContain('Salary');
  });

  it('shows the name the API returns, never a page-side translation of a seeded name', () => {
    const fragment = pageWith('pt-BR', {
      categories: [{ ...EDUCATION, name: 'Saúde', names: { en: 'Health' } }],
      subs: [],
    });
    expect(html(fragment, 'expense-tree-list')).toContain('Saúde');
    expect(html(fragment, 'expense-tree-list')).not.toContain('Health');
  });
});

describe.each(LANGUAGES)('categories.html in %s draws the tree', (tag, key) => {
  it('puts a category of kind both in each column, with the Both badge in the page language', () => {
    const fragment = pageWith(tag, { categories: [FOOD, SALARY, REFUNDS], subs: [] });
    const table = tableOf(fragment, key);
    const badge = `category-badge">${table.kind_both}<`;
    expect(html(fragment, 'income-tree-list')).toContain(badge);
    expect(html(fragment, 'expense-tree-list')).toContain(badge);
    expect(html(fragment, 'expense-tree-list')).not.toContain('Salary');
    expect(html(fragment, 'income-tree-list')).not.toContain('Food');
  });

  it('offers no delete for a default category, and a delete for one of the user’s own', () => {
    const defaults = html(pageWith(tag, { categories: [EDUCATION], subs: [] }), 'expense-tree-list');
    const own = html(pageWith(tag, { categories: [FOOD], subs: [] }), 'expense-tree-list');
    const deleteTitle = `title="${tableOf(pageWith(tag), key).title_delete_category}"`;
    expect(defaults).not.toContain('data-action="delete-category"');
    expect(defaults).not.toContain(deleteTitle);
    expect(defaults).toContain('Education');
    expect(own).toContain('data-action="delete-category"');
    expect(own).toContain(deleteTitle);
  });

  it('says in the page language that a column and a category are empty', () => {
    const table = tableOf(pageWith(tag), key);
    const empty = pageWith(tag, { categories: [], subs: [] });
    expect(html(empty, 'income-tree-list')).toContain(table.empty_income);
    expect(html(empty, 'expense-tree-list')).toContain(table.empty_expense);
    const bare = pageWith(tag, { categories: [FOOD], subs: [] });
    expect(html(bare, 'expense-tree-list')).toContain(table.no_subcategories);
  });

  it('words the titles, labels and placeholders of every control in the page language', () => {
    const fragment = pageWith(tag);
    const table = tableOf(fragment, key);
    const expenses = html(fragment, 'expense-tree-list');
    expect(expenses).toContain(`title="${table.title_toggle}"`);
    expect(expenses).toContain(`aria-label="${table.title_add_subcategory}"`);
    expect(expenses).toContain(`title="${table.title_delete_category}"`);
    expect(expenses).toContain(`title="${table.title_delete_subcategory}"`);
    expect(expenses).toContain(`placeholder="${table.placeholder_subcategory}"`);
    expect(expenses).toContain(`>${table.btn_save}<`);
    expect(expenses).toContain(`>${table.btn_cancel}<`);
  });

  it('writes the static text of its markup in the page language', () => {
    const { scope, markupNodes } = loadFragment('categories', { locale: tag, markup: true });
    const table = tableOf({ scope } as Fragment, key);
    const heading = markupNodes.find((node) => node.attributes['data-i18n'] === 'page_title');
    const placeholder = markupNodes.find(
      (node) => node.attributes['data-i18n-placeholder'] === 'placeholder_category_name',
    );
    expect(heading?.textContent).toBe(table.page_title);
    expect(placeholder?.placeholder).toBe(table.placeholder_category_name);
  });
});

describe('categories.html escapes what the API names', () => {
  const TRICKY = `O'Neil "<b>"`;

  it('carries a name to its handler in a data attribute, never inside a script string', () => {
    const fragment = pageWith('en-US', {
      categories: [{ ...FOOD, name: TRICKY }],
      subs: [{ ...GROCERIES, name: TRICKY }],
    });
    const expenses = html(fragment, 'expense-tree-list');
    expect(expenses).not.toContain(`'${TRICKY}'`);
    expect(expenses).not.toContain('<b>');
    const escaped = 'data-name="O&#039;Neil &quot;&lt;b&gt;&quot;"';
    expect(expenses).toContain(`${escaped} data-action="delete-category"`);
    expect(expenses).toContain(`${escaped} data-action="delete-subcategory"`);
  });

  it('encodes the id it sends in the path', async () => {
    const fragment = pageWith('en-US');
    const { writes, fetch } = recording(listsOf([], []));
    fragment.sandbox.fetch = fetch;
    await fragment.sandbox.categoriesPage.handleDeleteCategory(TRICKY, 'Food');
    expect(writes[0]?.url).toBe(`/api/categories/${encodeURIComponent(TRICKY)}`);
  });
});

describe('categories.html with two sub-categories of one name', () => {
  const HOME: Row = { ...FOOD, id: 'u-home', name: 'Home' };
  const HOME_GROCERIES: Row = { ...GROCERIES, id: 'sub-home-groceries', parentId: 'u-home', parentName: 'Home' };

  // The button of one row, as the shell's delegation hands it to the page's click action.
  const clickDelete = async (fragment: Fragment, action: 'delete-category' | 'delete-subcategory', id: string) => {
    const buttons = new RegExp(`<button[^>]*data-action="${action}">`, 'g');
    const row = [...html(fragment, 'expense-tree-list').matchAll(buttons)]
      .map(([tag]) => Object.fromEntries([...tag.matchAll(/data-([a-z]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])))
      .find((dataset) => dataset.id === id);
    await fragment.scope.ACTIONS.click[action]({ dataset: row });
  };

  it.each([
    ['delete-category', 'u-home', '/api/categories/u-home'],
    ['delete-subcategory', 'sub-home-groceries', '/api/sub-categories/sub-home-groceries'],
  ] as const)('%s deletes the one that was clicked, after the preview', async (action, id, url) => {
    const fragment = pageWith('en-US', { categories: [FOOD, HOME], subs: [GROCERIES, HOME_GROCERIES] });
    const api = previewingDeletes();
    const { writes, fetch } = recording((url, init) => (init?.method ? api.fetch(url, init) : ok([])));
    fragment.sandbox.fetch = fetch;

    await clickDelete(fragment, action, id);

    expect(writes.map((write) => write.url)).toEqual([url, url]);
    expect(api.violations()).toEqual([]);
  });

  it.each(LANGUAGES)('shows the name, never the id, when a delete is refused (%s)', async (tag, key) => {
    const fragment = pageWith(tag);
    fragment.sandbox.fetch = refusing(STATUS.notFound, notFound('sub_category', 'sub-groceries', [])).fetch;

    await fragment.sandbox.categoriesPage.handleDeleteSubcategory('sub-groceries', 'Groceries');

    expect(messagesOf(fragment)).toEqual([
      fill(tableOf(fragment, key).error_unknown_subcategory ?? '', { name: 'Groceries' }),
    ]);
  });
});

describe('categories.html inline forms and keys', () => {
  const key = (name: string) => ({ key: name });

  it('saves a sub-category on Enter, closes and clears its form on Escape, and ignores other keys', async () => {
    const fragment = pageWith('en-US');
    const { writes, fetch } = recording(listsOf([], []));
    fragment.sandbox.fetch = fetch;
    const copy = nodeCopy('u-food');
    copy.input.value = 'Snacks';
    fragment.sandbox.categoriesPage.toggleAddSubcatForm(copy.trigger, true);

    await fragment.sandbox.categoriesPage.handleSubcatKeyDown(key('a'), copy.trigger);
    expect(writes).toEqual([]);
    await fragment.sandbox.categoriesPage.handleSubcatKeyDown(key('Enter'), copy.trigger);
    expect(writes).toHaveLength(1);
    await later(20);
    expect(copy.form.classes.has('hidden')).toBe(true);

    fragment.sandbox.categoriesPage.toggleAddSubcatForm(copy.trigger, true);
    copy.input.value = 'typed';
    fragment.sandbox.categoriesPage.handleSubcatKeyDown(key('Escape'), copy.trigger);
    expect(copy.form.classes.has('hidden')).toBe(true);
    expect(copy.input.value).toBe('');
  });

  it('opens a collapsed category when a sub-category is added to it', () => {
    const fragment = pageWith('en-US', { categories: [FOOD], subs: [] });
    const copy = nodeCopy('u-food', { collapsed: true });
    fragment.sandbox.categoriesPage.toggleAddSubcatForm(copy.trigger, true);
    expect(copy.node.classes.has('collapsed')).toBe(false);
    expect(copy.nest.classes.has('hidden')).toBe(false);
    expect(copy.form.classes.has('hidden')).toBe(false);
  });

  it('starts a category open when it has sub-categories and keeps what the user flipped across a reload', async () => {
    const fragment = pageWith('en-US', { categories: [FOOD, SALARY], subs: [GROCERIES] });
    expect(fragment.scope.isCollapsed('u-food')).toBe(false);
    expect(fragment.scope.isCollapsed('u-salary')).toBe(true);
    fragment.sandbox.categoriesPage.toggleCategoryNode(nodeCopy('u-food').trigger);
    fragment.sandbox.fetch = listsOf([FOOD, SALARY], [GROCERIES]);
    await fragment.scope.loadData();
    expect(fragment.scope.isCollapsed('u-food')).toBe(true);
    expect(html(fragment, 'expense-tree-list')).toContain('subcategories-nest hidden');
  });

  describe('a category of kind both, drawn in both columns', () => {
    it('is drawn without an id, so the two copies share none', () => {
      const fragment = pageWith('en-US', { categories: [REFUNDS], subs: [] });
      const drawn = html(fragment, 'income-tree-list') + html(fragment, 'expense-tree-list');
      expect(drawn.match(/tree-node-parent[^"]*" data-id="u-refunds"/g)).toHaveLength(2);
      expect(drawn).not.toMatch(/\sid="/);
    });

    it('collapses, opens "+" and saves from the Expenses copy without touching the Income one', async () => {
      const fragment = pageWith('en-US', { categories: [REFUNDS], subs: [] });
      const { writes, fetch } = recording(listsOf([], []));
      fragment.sandbox.fetch = fetch;
      const income = nodeCopy('u-refunds', { collapsed: true });
      const expense = nodeCopy('u-refunds', { collapsed: true });
      const incomeBefore = [...income.node.classes, ...income.nest.classes, ...income.form.classes];

      fragment.sandbox.categoriesPage.toggleCategoryNode(expense.trigger);
      expect(expense.node.classes.has('collapsed')).toBe(false);
      expect(expense.nest.classes.has('hidden')).toBe(false);
      expect(expense.toggle.classes.has('collapsed')).toBe(false);

      fragment.sandbox.categoriesPage.toggleAddSubcatForm(expense.trigger, true);
      expect(expense.form.classes.has('hidden')).toBe(false);

      expense.input.value = 'Gifts';
      income.input.value = 'not this one';
      await fragment.sandbox.categoriesPage.saveSubcategory(expense.trigger);

      expect(writes).toEqual([
        { method: 'POST', url: PATH.subCategories, body: { parentId: 'u-refunds', name: 'Gifts' } },
      ]);
      expect(income.input.value).toBe('not this one');
      expect([...income.node.classes, ...income.nest.classes, ...income.form.classes]).toEqual(incomeBefore);
    });
  });

  it('resets the kind to expense when the category form opens, and follows the chosen kind', () => {
    const fragment = pageWith('en-US');
    fragment.sandbox.categoriesPage.setCategoryKind('both');
    expect(fragment.document.getElementById('cat-kind').value).toBe('both');
    fragment.sandbox.categoriesPage.toggleAddCategoryForm();
    expect(fragment.document.getElementById('cat-kind').value).toBe('expense');
  });
});

describe('categories.html loads and live updates', () => {
  it('shows a load error in the page language when either list is refused, and keeps the tree it had', async () => {
    const fragment = pageWith('pt-BR');
    fragment.sandbox.fetch = (url: string) => (url === PATH.categories ? ok([]) : refusedMalformed(500)());
    const before = html(fragment, 'expense-tree-list');

    await fragment.scope.loadData();

    expect(messagesOf(fragment)).toEqual([tableOf(fragment, 'pt').toast_load_error]);
    expect(html(fragment, 'expense-tree-list')).toBe(before);
  });

  it('drops the answer of an older load that arrives after a newer one', async () => {
    const fragment = loadFragment('categories', { locale: 'en-US' });
    fragment.sandbox.fetch = (url: string) =>
      later(40).then(() => ({ ok: true, json: () => Promise.resolve(url === PATH.categories ? [FOOD] : []) }));
    const older = fragment.scope.loadData();
    fragment.sandbox.fetch = listsOf([SALARY], []);
    const newer = fragment.scope.loadData();
    await Promise.all([older, newer]);
    expect(html(fragment, 'income-tree-list')).toContain('Salary');
    expect(html(fragment, 'expense-tree-list')).not.toContain('Food');
  });

  it('registers its live-update handler on the window, and refetches only for the category tag', () => {
    const fragment = loadFragment('categories', { locale: 'en-US' });
    const { requested, fetch } = recording(listsOf([], []));
    fragment.sandbox.fetch = fetch;

    fragment.sandbox.onAppDataChanged(['transaction', 'account']);
    expect(requested).toEqual([]);
    fragment.sandbox.onAppDataChanged(['account', 'category']);
    expect([...requested].sort()).toEqual([PATH.categories, PATH.subCategories]);
  });

  it('names the handler of a page reloaded in the same window as its own, not the former page’s', () => {
    const fragment = loadFragment('categories', { locale: 'en-US' });
    const first = fragment.sandbox.onAppDataChanged;
    fragment.reload();
    expect(fragment.sandbox.onAppDataChanged).not.toBe(first);
  });
});
