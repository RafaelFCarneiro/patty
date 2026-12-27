import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerGate } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { callDelete, callTool, callToolError, searchTransactions } from '../mcp/helpers.js';
import { connectInProcess } from '../mcp-in-process.js';
import { confirmDelete } from './setup.js';

const DATE = '2026-03-10';
// No record has this id; "C6" (an account, a category and a sub-category) and "8000" (a card) sit inside it.
const STALE_ID = '00000000-0000-4000-8000-0000000000c6';

type Row = { id: string; name: string };
type Tx = { id: string; subCategoryId?: string; categoryId?: string; accountId?: string };
type Refusal = { error: { code: string; candidates?: string[] } };

let ctx: AppContext;
let client: Client;
let closeClient: () => Promise<void>;
let dir: string;

const rest = async (opts: InjectOptions) => {
  const res = await ctx.app.inject(opts);
  return { status: res.statusCode, body: res.json() };
};
const post = async (url: string, payload: object) => (await rest({ method: 'POST', url, payload })).body;
const restDelete = async (url: string) => {
  const res = await confirmDelete((opts) => ctx.app.inject(opts), { method: 'DELETE', url, payload: {} });
  return { status: res.statusCode, body: res.json() };
};
const call = async <T>(name: string, args: Record<string, unknown> = {}) =>
  (await callTool(client, { name, args })) as T;
const refused = async (name: string, args: Record<string, unknown>) =>
  ((await callToolError(client, { name, args })) as Refusal).error;
const written = async () => (await searchTransactions(client)).length;
const stored = async () => ({
  transactions: await written(),
  budgets: await call('list_budgets'),
  subCategories: (await rest({ method: 'GET', url: '/api/sub-categories' })).body,
});
const setLocale = (locale: string) => call('set_locale', { locale, source: 'explicit' });

const category = (name: string): Promise<Row> => post('/api/categories', { name, kind: 'expense' });
const subCategory = (name: string, parentId: string): Promise<Row> => post('/api/sub-categories', { name, parentId });

let account: Row;
let card: Row;
let home: Row;
let beach: Row;
const subs = {} as Record<'food' | 'home' | 'beach' | 'bakery' | 'gym', Row>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'patty-name-or-id-'));
  ctx = await buildApp({ dbPath: join(dir, 'test.db') });
  await ctx.app.ready();
  ({ client, close: closeClient } = await connectInProcess(
    buildMcpServer(ctx.runtime, ctx.version, { gate: ownerGate }),
  ));
  await setLocale('en');
  account = await post('/api/accounts', { name: 'C6', type: 'checking', currency: 'BRL', initialBalance: 0 });
  card = await post('/api/credit-cards', { name: 'Visa', currency: 'BRL', closingDay: 1, dueDay: 8 });
  await category('C6');
  home = await category('Home');
  beach = await category('Casa (praia)');
  subs.food = await subCategory('Groceries', 'cat-food');
  subs.bakery = await subCategory('Bakery', 'cat-food');
  subs.home = await subCategory('Groceries', home.id);
  subs.beach = await subCategory('Groceries', beach.id);
  subs.gym = await subCategory('Gym (monthly)', home.id);
  await subCategory('C6', home.id);
  await post('/api/credit-cards', { name: '8000', currency: 'BRL', closingDay: 1, dueDay: 8 });
});

afterAll(async () => {
  await closeClient();
  await ctx.app.close();
  rmSync(dir, { recursive: true, force: true });
});

// Each write its own amount: two writes alike in every other field are one, by their idempotency key.
let serial = 0;
const expense = (extra: Record<string, unknown>): Record<string, unknown> => ({
  description: 'buy',
  amount: ++serial,
  date: DATE,
  account: account.name,
  ...extra,
});
const purchase = (extra: Record<string, unknown>): Record<string, unknown> => ({
  description: 'card',
  amount: ++serial,
  date: DATE,
  type: 'expense',
  card: card.name,
  ...extra,
});

const addExpenseOverMcp = async (subCategory: string): Promise<string | undefined> =>
  (await call<{ transaction: Tx }>('add_account_expense', expense({ subCategory }))).transaction.subCategoryId;

const SURFACES: [string, (subCategory: string) => Promise<string | undefined>][] = [
  [
    'add_card_purchase',
    async (name) =>
      (await call<{ transaction: Tx }>('add_card_purchase', purchase({ subCategory: name }))).transaction.subCategoryId,
  ],
  [
    'POST /api/credit-cards/purchases',
    async (name) =>
      (await post('/api/credit-cards/purchases', purchase({ subCategory: name }))).transaction.subCategoryId,
  ],
  ['add_account_expense', addExpenseOverMcp],
  [
    'POST /api/accounts/expenses',
    async (name) => (await post('/api/accounts/expenses', expense({ subCategory: name }))).transaction.subCategoryId,
  ],
  [
    'update_account_transaction',
    async (name) => {
      const { transaction } = await call<{ transaction: Tx }>('add_account_expense', expense({}));
      return (await call<Tx>('update_account_transaction', { id: transaction.id, subCategory: name })).subCategoryId;
    },
  ],
  [
    'PATCH /api/accounts/transactions/:id',
    async (name) => {
      const { transaction } = await post('/api/accounts/expenses', expense({}));
      const url = `/api/accounts/transactions/${transaction.id}`;
      return (await rest({ method: 'PATCH', url, payload: { subCategory: name } })).body.subCategoryId;
    },
  ],
];

describe('a sub-category name that two parents share', () => {
  describe.each(SURFACES)('on %s', (_surface, use) => {
    it('takes the only one by its name', async () => {
      expect(await use('Bakery')).toBe(subs.bakery.id);
    });

    it.each(['food', 'home'] as const)('takes "Name (Parent)" for the %s one', async (key) => {
      expect(await use(`Groceries (${key})`)).toBe(subs[key].id);
    });
  });

  const AMBIGUOUS = ['Groceries (Casa (praia))', 'Groceries (Food)', 'Groceries (Home)'];

  it.each([
    ['add_card_purchase', () => purchase({ subCategory: 'Groceries' })],
    ['add_account_expense', () => expense({ subCategory: 'Groceries' })],
    ['search_transactions', () => ({ subCategory: 'Groceries' })],
    ['create_budget', () => ({ subCategory: 'Groceries', currency: 'BRL', limit: 10 })],
    ['delete_sub_category', () => ({ name: 'Groceries' })],
  ])('%s refuses the bare name, listing both with their parents, and writes nothing', async (tool, args) => {
    const before = await stored();
    const error = await refused(tool, args());
    expect(error.code).toBe('ambiguous_sub_category');
    expect([...error.candidates!].sort()).toEqual(AMBIGUOUS);
    expect(await stored()).toEqual(before);
  });

  const BARE_OVER_REST: [NonNullable<InjectOptions['method']>, string, () => Record<string, unknown> | undefined][] = [
    ['POST', '/api/credit-cards/purchases', () => purchase({ subCategory: 'Groceries' })],
    ['POST', '/api/accounts/expenses', () => expense({ subCategory: 'Groceries' })],
    ['GET', '/api/transactions?subCategory=Groceries', () => undefined],
    ['DELETE', '/api/sub-categories/Groceries', () => ({})],
  ];

  it.each(BARE_OVER_REST)('%s %s refuses the bare name the same way', async (method, url, payload) => {
    const res = await rest({ method, url, payload: payload() });
    expect(res.status).toBe(409);
    expect([...res.body.error.candidates].sort()).toEqual(AMBIGUOUS);
  });

  it('refuses a written parent that does not have it, over MCP and REST', async () => {
    const before = await written();
    for (const subCategory of ['Bakery (Home)', 'Groceries (Hoem)', '(Food)']) {
      expect((await refused('add_account_expense', expense({ subCategory }))).code).toBe('unknown_sub_category');
      const res = await rest({ method: 'POST', url: '/api/accounts/expenses', payload: expense({ subCategory }) });
      expect([res.status, res.body.error.code]).toEqual([404, 'unknown_sub_category']);
    }
    expect(await written()).toBe(before);
  });

  it('refuses a full name whose parent does not exist, though a longer name ends in it', async () => {
    const weekly = await subCategory('Weekly Groceries (Cabin)', 'cat-food');
    const before = await written();
    const error = await refused('add_account_expense', expense({ subCategory: 'Groceries (Cabin)' }));
    expect(error.code).toBe('unknown_sub_category');
    expect(await written()).toBe(before);
    expect(await addExpenseOverMcp('Weekly Groceries (Cabin)')).toBe(weekly.id);
  });

  it('refuses an update the same way, leaving the sub-category it had, over MCP and REST', async () => {
    const { transaction } = await call<{ transaction: Tx }>('add_account_expense', expense({ subCategory: 'Bakery' }));
    const url = `/api/accounts/transactions/${transaction.id}`;
    const refusals = [
      ['Groceries', 'ambiguous_sub_category', 409],
      ['Bakery (Home)', 'unknown_sub_category', 404],
    ] as const;
    for (const [subCategory, code, status] of refusals) {
      expect((await refused('update_account_transaction', { id: transaction.id, subCategory })).code).toBe(code);
      const res = await rest({ method: 'PATCH', url, payload: { subCategory } });
      expect([res.status, res.body.error.code]).toEqual([status, code]);
    }
    const rows = (await searchTransactions(client)) as Tx[];
    expect(rows.find((tx) => tx.id === transaction.id)?.subCategoryId).toBe(subs.bakery.id);
  });

  it('searches the one the parent names', async () => {
    const { transaction } = await call<{ transaction: Tx }>(
      'add_account_expense',
      expense({ subCategory: 'Groceries (Casa (praia))' }),
    );
    const found = (await searchTransactions(client, { subCategory: 'Groceries (Casa (praia))' })) as Tx[];
    expect(found.map((tx) => tx.id)).toContain(transaction.id);
    expect(found.every((tx) => tx.subCategoryId === subs.beach.id)).toBe(true);
    const res = await rest({
      method: 'GET',
      url: `/api/transactions?subCategory=${encodeURIComponent('Groceries (Casa (praia))')}`,
    });
    expect(res.body.items.map((tx: Tx) => tx.id)).toContain(transaction.id);
  });

  it('budgets the one the parent names', async () => {
    const created = await call('create_budget', { subCategory: 'Groceries (Home)', currency: 'BRL', limit: 10 });
    expect(created).toMatchObject({ category: 'Home', subCategory: 'Groceries' });
  });

  it('reads a parent in Portuguese, without accents and in any case, and lists candidates that work', async () => {
    await setLocale('pt');
    try {
      for (const name of ['Groceries (Alimentação)', 'groceries (ALIMENTACAO)', 'Groceries (Food)']) {
        expect(await addExpenseOverMcp(name)).toBe(subs.food.id);
      }
      const { candidates } = await refused('search_transactions', { subCategory: 'nothing-like-it' });
      expect(candidates).toContain('Groceries (Alimentação)');
      expect(candidates).toContain('Gym (monthly) (Home)');
      for (const candidate of candidates!) {
        await call('search_transactions', { subCategory: candidate });
      }
    } finally {
      await setLocale('en');
    }
  });

  it('takes a name that has parentheses of its own', async () => {
    expect(await addExpenseOverMcp('Gym (monthly)')).toBe(subs.gym.id);
  });
});

describe('an id wherever a name works', () => {
  it('records on an account, a card, a category and a sub-category by id', async () => {
    const byAccount = await call<{ transaction: Tx }>(
      'add_account_expense',
      expense({ account: account.id, category: home.id }),
    );
    expect(byAccount.transaction).toMatchObject({ accountId: account.id, categoryId: home.id });
    const byCard = await post('/api/credit-cards/purchases', purchase({ card: card.id, subCategory: subs.home.id }));
    expect(byCard.transaction.subCategoryId).toBe(subs.home.id);
    const builtIn = await call<{ transaction: Tx }>('add_account_income', expense({ category: 'cat-extra-income' }));
    expect(builtIn.transaction.categoryId).toBe('cat-extra-income');
  });

  it('takes an import line’s category by id, and refuses a stale one', async () => {
    const lines = [
      { description: 'by id', amount: 1001, type: 'expense', date: DATE, category: home.id },
      { description: 'stale', amount: 1002, type: 'expense', date: DATE, category: STALE_ID },
    ];
    const before = await written();
    const overMcp = await call<{ items: { status: string }[] }>('import_card_statement', {
      card: card.id,
      items: lines,
    });
    expect(overMcp.items.map((item) => item.status)).toEqual(['created', 'error']);
    const overRest = await post('/api/accounts/statement', { account: account.id, items: lines });
    expect(overRest.items.map((item: { status: string }) => item.status)).toEqual(['created', 'error']);
    expect(await written()).toBe(before + 2);
  });

  it.each([
    ['unknown_account', () => expense({ account: STALE_ID })],
    ['unknown_category', () => expense({ category: STALE_ID })],
    ['unknown_sub_category', () => expense({ subCategory: STALE_ID })],
  ])('refuses an id that no longer exists (%s) though a name sits inside it, writing nothing', async (code, args) => {
    const before = await written();
    expect((await refused('add_account_expense', args())).code).toBe(code);
    const res = await rest({ method: 'POST', url: '/api/accounts/expenses', payload: args() });
    expect(res.body.error.code).toBe(code);
    expect(await written()).toBe(before);
  });

  it('refuses a stale card id, writing nothing', async () => {
    const before = await written();
    expect((await refused('add_card_purchase', purchase({ card: STALE_ID }))).code).toBe('unknown_card');
    const res = await rest({
      method: 'POST',
      url: '/api/credit-cards/purchases',
      payload: purchase({ card: STALE_ID }),
    });
    expect(res.body.error.code).toBe('unknown_card');
    expect(await written()).toBe(before);
  });

  it.each(['accounts', 'credit-cards', 'categories', 'sub-categories'])(
    'refuses a stale id in the path of a delete (%s)',
    async (kind) => {
      expect((await restDelete(`/api/${kind}/${STALE_ID}`)).status).toBe(404);
    },
  );

  it.each(['accounts', 'credit-cards'])('refuses a stale id in the path of a rename (%s)', async (kind) => {
    const res = await rest({ method: 'PATCH', url: `/api/${kind}/${STALE_ID}`, payload: { newName: 'Stolen' } });
    expect(res.status).toBe(404);
  });

  it('renames an account and a card, and deletes each of the four kinds, by id', async () => {
    const other: Row = await post('/api/accounts', {
      name: 'Spare',
      type: 'checking',
      currency: 'BRL',
      initialBalance: 0,
    });
    const spareCard: Row = await post('/api/credit-cards', {
      name: 'Spare card',
      currency: 'BRL',
      closingDay: 1,
      dueDay: 8,
    });
    const parent = await category('Spare category');
    const first = await subCategory('Spare sub', parent.id);
    const second = await subCategory('Spare sub', home.id);

    const renamed = await rest({ method: 'PATCH', url: `/api/accounts/${other.id}`, payload: { newName: 'Spare 2' } });
    expect(renamed.status).toBe(200);
    const recarded = await rest({
      method: 'PATCH',
      url: `/api/credit-cards/${spareCard.id}`,
      payload: { newName: 'Spare card 2' },
    });
    expect([recarded.status, recarded.body.name]).toEqual([200, 'Spare card 2']);
    expect((await restDelete(`/api/accounts/${other.id}`)).body).toEqual({ deleted: true });
    expect((await restDelete(`/api/credit-cards/${spareCard.id}`)).status).toBe(200);
    await callDelete(client, { name: 'delete_sub_category', args: { name: second.id } });
    expect((await restDelete(`/api/sub-categories/${first.id}`)).body).toEqual({ deleted: true });
    await callDelete(client, { name: 'delete_category', args: { name: parent.id } });

    const left = (await rest({ method: 'GET', url: '/api/sub-categories' })).body as Row[];
    expect(left.map((sub) => sub.id)).not.toContain(first.id);
    expect(left.map((sub) => sub.id)).not.toContain(second.id);
  });

  it('deletes the sub-category "Name (Parent)" names, over MCP and REST', async () => {
    const parent = await category('Doomed');
    const overMcp = await subCategory('Twin', parent.id);
    const kept = await subCategory('Twin', home.id);
    const overRest = await subCategory('Other twin', parent.id);
    await subCategory('Other twin', home.id);

    await callDelete(client, { name: 'delete_sub_category', args: { name: 'Twin (Doomed)' } });
    const res = await restDelete(`/api/sub-categories/${encodeURIComponent('Other twin (Doomed)')}`);
    expect(res.status).toBe(200);

    const left = ((await rest({ method: 'GET', url: '/api/sub-categories' })).body as Row[]).map((sub) => sub.id);
    expect(left).toContain(kept.id);
    expect(left).not.toContain(overMcp.id);
    expect(left).not.toContain(overRest.id);
  });
});
