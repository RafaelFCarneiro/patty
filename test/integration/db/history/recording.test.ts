import { eq, sql } from 'drizzle-orm';
import { okAsync, ResultAsync } from 'neverthrow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as transactionAdapters from '../../../../src/adapters/transactions.js';
import { updateAccountTransaction } from '../../../../src/controllers/account/transaction.js';
import type { Deps } from '../../../../src/controllers/deps.js';
import type { Tx } from '../../../../src/diplomat/db/driver.js';
import * as names from '../../../../src/diplomat/db/history/names.js';
import { CHANGES_PER_INSERT } from '../../../../src/diplomat/db/history/recorder.js';
import { accounts, budgets, categories, tags, transactions } from '../../../../src/diplomat/db/schema.js';
import * as persistence from '../../../../src/logic/persistence.js';
import { BudgetKind, NO_END_MONTH, SINCE_ALWAYS_MONTH } from '../../../../src/models/budget.js';
import { MERCHANT_ENTITY_TAG } from '../../../../src/models/merchant.js';
import { TAG_ENTITY_TAG } from '../../../../src/models/tag.js';
import { OWNER_USER_ID } from '../../../../src/models/auth/owner.js';
import { fieldOf, startHistoryHarness, summaryOf, type Harness, type Recorded } from './helpers.js';

let h: Harness;

beforeAll(async () => {
  h = await startHistoryHarness();
  await h.call('create_account', { name: 'Bank', initialBalance: 100 });
  await h.call('create_credit_card', { name: 'Card', closingDay: 10, dueDay: 20 });
  await h.call('create_tag', { name: 'work' });
  await h.call('create_tag', { name: 'trip' });
});

afterAll(() => h.close());

const spend = async (description: string, extra: Record<string, unknown> = {}) =>
  (await h.call('add_account_expense', { account: 'Bank', amount: 15.27, date: '2026-09-02', description, ...extra }))
    .transaction;

const failInserts = async (table: string, act: () => Promise<void>): Promise<void> => {
  await h.ctx.db.run(
    sql.raw(`CREATE TRIGGER fail_${table} BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'refused'); END`),
  );
  try {
    await act();
  } finally {
    await h.ctx.db.run(sql.raw(`DROP TRIGGER fail_${table}`));
  }
};

describe('what an edit records', () => {
  it('names the record and holds the old and new value, with the owner as a caller without a name', async () => {
    const uber = await spend('Uber');

    const recorded = await h.recordedBy(() => h.call('update_account_transaction', { id: uber.id, amount: 51.27 }));

    expect(recorded.actions).toEqual([expect.objectContaining({ via: 'owner', callerName: null, credentialId: null })]);
    const [change] = recorded.changes;
    expect(change).toMatchObject({ recordType: 'transaction', recordId: uber.id, currency: 'USD', change: 'edited' });
    expect(change?.label).toEqual({ name: 'Uber' });
    expect(change?.fields).toEqual([{ field: 'amount', from: 15.27, to: 51.27 }]);
  });

  it('shows references by name, a built-in category with its translations, and drops empty values', async () => {
    const recorded = await h.recordedBy(() => spend('Lunch out', { category: 'Food' }));

    const change = recorded.changes.find((c) => c.recordType === 'transaction');
    expect(fieldOf(change, 'account')).toMatchObject({ to: { name: 'Bank' } });
    expect(fieldOf(change, 'category')).toMatchObject({ to: { name: 'Food', names: { pt: 'Alimentação' } } });
    expect(fieldOf(change, 'note')).toBeUndefined();
    expect(change?.fields.map((entry) => entry.field)).not.toContain('source');
  });

  it('records tags added and removed on the transaction, as one change', async () => {
    const tagged = await spend('Tagged', { tags: ['work'] });

    const recorded = await h.recordedBy(() => h.call('update_account_transaction', { id: tagged.id, tags: ['trip'] }));

    expect(recorded.changes).toHaveLength(1);
    expect(fieldOf(recorded.changes[0], 'tags')).toMatchObject({
      added: [{ name: 'trip' }],
      removed: [{ name: 'work' }],
    });
  });

  it("says only that a dashboard's HTML changed", async () => {
    await h.call('save_dashboard', { name: 'board', html: '<p>first-secret-html</p>' });

    const recorded = await h.recordedBy(() =>
      h.call('save_dashboard', { name: 'board', html: '<p>second-secret-html</p>' }),
    );

    expect(recorded.changes[0]?.fields).toEqual([{ field: 'content', contentChanged: true }]);
    expect(JSON.stringify(await h.history())).not.toContain('secret-html');
  });
});

describe('what records nothing', () => {
  it('a duplicate, a preview, a refusal and an edit without a difference', async () => {
    const coffee = await spend('Coffee');

    const recorded = await h.recordedBy(async () => {
      await spend('Coffee');
      await h.call('delete_account_transaction', { id: coffee.id });
      await h.call('add_account_expense', { account: 'No such account', amount: 1, description: 'x' }).catch(() => 0);
      await h.call('update_account_transaction', { id: coffee.id, amount: 15.27 });
      await h.call('set_base_currency', { baseCurrency: 'USD' });
      await h.call('set_base_currency', { baseCurrency: 'USD' });
    });

    expect(summaryOf(recorded)).toEqual(['settings:created']);
    expect(recorded.actions).toHaveLength(1);
  });

  it('a batch whose only difference is a learned merchant', async () => {
    const recorded = await h.recordedBy(async () => {
      await h.ctx.runEffects(() =>
        okAsync({
          persist: [persistence.insert({ entity: MERCHANT_ENTITY_TAG, model: { key: 'only learned' } })],
          response: null,
        }),
      );
    });

    expect(recorded).toEqual({ actions: [], changes: [] });
  });
});

describe('what goes with a change', () => {
  it('a learned merchant is a detail of the purchase that taught it', async () => {
    const recorded = await h.recordedBy(() => spend('newshop gamma'));

    expect(summaryOf(recorded)).toEqual(['merchant:created:detail', 'transaction:created']);
  });

  it('deleting a tag names the transactions that had it', async () => {
    const tag = await h.call('create_tag', { name: 'doomed' });
    const one = await spend('With doomed tag', { tags: ['doomed'] });

    const recorded = await h.recordedBy(() => h.remove('delete_tag', { id: tag.id }));

    expect(summaryOf(recorded)).toEqual(['tag:deleted']);
    expect(fieldOf(recorded.changes[0], 'transactions')).toEqual({
      field: 'transactions',
      removed: [{ id: one.id, name: 'With doomed tag' }],
    });
  });

  it('deleting a category names the merchants learned for it', async () => {
    await h.call('create_category', { name: 'Pets', kind: 'expense' });
    const vet = await spend('vetshop');
    await h.call('update_account_transaction', { id: vet.id, category: 'Pets' });
    await h.remove('delete_account_transaction', { id: vet.id });

    const recorded = await h.recordedBy(() => h.remove('delete_category', { name: 'Pets' }));

    expect(fieldOf(recorded.changes[0], 'merchants')).toEqual({
      field: 'merchants',
      removed: [{ id: 'vetshop', name: 'vetshop' }],
    });
  });

  it("a card's creation shows its internal account as a detail", async () => {
    const recorded = await h.recordedBy(() =>
      h.call('create_credit_card', { name: 'Second', closingDay: 1, dueDay: 8 }),
    );

    expect(summaryOf(recorded)).toEqual(['account:created:detail', 'credit_card:created']);
  });
});

describe('one engine call is one action', () => {
  it('an import with a failing line, which records the others', async () => {
    const item = { type: 'expense', amount: 1, date: '2026-09-03' };

    const recorded = await h.recordedBy(() =>
      h.call('import_account_statement', {
        account: 'Bank',
        items: [
          { ...item, description: 'import one' },
          { ...item, description: 'import bad', category: 'No such category' },
          { ...item, description: 'import two' },
        ],
      }),
    );

    expect(recorded.actions).toHaveLength(1);
    const labels = recorded.changes.filter((c) => c.recordType === 'transaction').map((c) => c.label.name);
    expect(labels).toEqual(['import one', 'import two']);
    expect(new Set(recorded.changes.map((c) => c.actionId))).toEqual(new Set([recorded.actions[0]?.id]));
  });

  it('a bill payment: the transfer and the bill, and the bill opened by a purchase is a detail', async () => {
    const purchase = await h.recordedBy(() =>
      h.call('add_card_purchase', {
        card: 'Card',
        type: 'expense',
        description: 'card thing',
        amount: 40,
        date: '2026-09-01',
      }),
    );
    expect(summaryOf(purchase)).toContain('bill:created:detail');

    const payment = await h.recordedBy(() =>
      h.call('pay_bill', { card: 'Card', month: 9, year: 2026, account: 'Bank' }),
    );

    expect(payment.actions).toHaveLength(1);
    expect(summaryOf(payment)).toEqual(['bill:edited', 'transaction:created']);
    expect(payment.changes.find((c) => c.recordType === 'bill')?.label).toEqual({ name: 'Card 2026-09' });
  });

  it('a recurring run', async () => {
    await h.call('create_recurring', {
      description: 'gym',
      amount: 30,
      type: 'expense',
      period: 'monthly',
      startDate: '2026-07-05',
      account: 'Bank',
    });

    const recorded = await h.recordedBy(() => h.call('apply_due_recurring', { through: '2026-09-30' }));

    expect(recorded.actions).toHaveLength(1);
    expect(summaryOf(recorded)).toEqual([
      'recurring_rule:edited',
      'transaction:created',
      'transaction:created',
      'transaction:created',
    ]);
  });

  it('keeps the order records were touched in, across more rows than one insert holds', async () => {
    const names = Array.from({ length: CHANGES_PER_INSERT + 5 }, (_, index) => `bulk-${index}`);

    const recorded = await h.recordedBy(async () => {
      await h.ctx.runEffects(() =>
        okAsync({
          persist: names.map((name, index) =>
            persistence.insert({ entity: TAG_ENTITY_TAG, model: { id: `bulk-${index}`, name, version: 0 } }),
          ),
          response: null,
        }),
      );
    });

    expect(recorded.changes.map((change) => change.label.name)).toEqual(names);
  });
});

describe('saved together', () => {
  it('a change whose history cannot be saved is not saved either', async () => {
    const before = await h.history();

    await failInserts('history_changes', async () => {
      await expect(spend('never saved')).rejects.toThrow();
    });

    expect(await h.ctx.db.select().from(transactions).where(eq(transactions.description, 'never saved'))).toEqual([]);
    expect(await h.history()).toEqual(before);
  });

  it('a batch that fails at a later write leaves no history of the earlier ones', async () => {
    const before = await h.history();

    await failInserts('credit_cards', async () => {
      await expect(h.call('create_credit_card', { name: 'Never', closingDay: 1, dueDay: 8 })).rejects.toThrow();
    });

    expect(await h.ctx.db.select().from(accounts).where(eq(accounts.name, 'Card: Never'))).toEqual([]);
    expect(await h.history()).toEqual(before);
  });
});

describe('a conflict that runs again', () => {
  it('records only the saved attempt, with the value it really replaced', async () => {
    const taxi = await spend('Taxi', { amount: 10 });
    const scoped = h.ctx.scopedAs({ userId: OWNER_USER_ID });
    const edit = (deps: Deps, amount: number) =>
      scoped.runEffects(() =>
        updateAccountTransaction(deps, { id: taxi.id, amount }).map(transactionAdapters.outcomeToDb),
      );
    let reads = 0;
    const losing: Deps = {
      ...scoped.deps,
      transactions: {
        ...scoped.deps.transactions,
        getById: async (id) => {
          const read = await scoped.deps.transactions.getById(id);
          reads += 1;
          if (reads === 1) (await edit(scoped.deps, 20))._unsafeUnwrap();
          return read;
        },
      },
    };

    const recorded = await h.recordedBy(async () => {
      (await edit(losing, 30))._unsafeUnwrap();
    });

    expect(reads).toBe(2);
    expect(recorded.actions).toHaveLength(2);
    expect(recorded.changes.map((change) => change.fields)).toEqual([
      [{ field: 'amount', from: 10, to: 20 }],
      [{ field: 'amount', from: 20, to: 30 }],
    ]);
  });
});

describe('a discarded attempt', () => {
  it('leaves nothing of what it wrote, even when the run again does not write it', async () => {
    const tag = await h.call('create_tag', { name: 'first attempt only' });
    const rename = (name: string) => h.ctx.db.update(tags).set({ name }).where(eq(tags.id, tag.id));
    let attempts = 0;

    const recorded = await h.recordedBy(async () => {
      await h.ctx.runEffects(() => {
        attempts += 1;
        const other = persistence.insert({
          entity: TAG_ENTITY_TAG,
          model: { id: `run-${attempts}`, name: `attempt ${attempts}`, version: 0 },
        });
        if (attempts > 1) {
          // Meanwhile the record the first attempt wrote was changed by someone else.
          return ResultAsync.fromSafePromise(rename('changed elsewhere')).map(() => ({
            persist: [other],
            response: null,
          }));
        }
        const write = persistence.update({
          entity: TAG_ENTITY_TAG,
          model: { id: tag.id, name: 'written then discarded', version: 0 },
        });
        const stale = persistence.check({ entity: TAG_ENTITY_TAG, id: tag.id, version: 99 });
        return okAsync({ persist: [other, write, stale], response: null });
      });
    });

    expect(attempts).toBe(2);
    expect(recorded.changes.map((change) => change.label.name)).toEqual(['attempt 2']);
  });
});

describe('not a secret store', () => {
  it('keeps no confirmation of the delete it confirmed', async () => {
    const tag = await h.call('create_tag', { name: 'confirmed away' });
    const { confirmation } = await h.call('delete_tag', { id: tag.id });

    await h.call('delete_tag', { id: tag.id, confirmation });

    expect(await h.ctx.db.select().from(tags).where(eq(tags.id, tag.id))).toEqual([]);
    const stored = await h.ctx.db.all(sql`SELECT * FROM history_changes`);
    const actions = await h.ctx.db.all(sql`SELECT * FROM history_actions`);
    expect(JSON.stringify([stored, actions])).not.toContain(confirmation);
  });
});

describe('a bill’s name', () => {
  it('never comes from another person’s card', async () => {
    await h.call('create_credit_card', { name: 'Scoped card', closingDay: 10, dueDay: 20 });
    await h.call('add_card_purchase', {
      card: 'Scoped card',
      type: 'expense',
      description: 'scoped',
      amount: 1,
      date: '2026-09-01',
    });
    const db = h.ctx.db;
    const [card] = await db.all<{ id: string }>(sql`SELECT id FROM credit_cards WHERE name = 'Scoped card'`);
    const [bill] = await db.all<{ id: string }>(sql`SELECT id FROM bills WHERE credit_card_id = ${card!.id}`);
    const nameOfBill = () => names.bill(db as unknown as Tx, OWNER_USER_ID, bill!.id);
    expect(await nameOfBill()).toBeDefined();

    await db.run(sql`INSERT INTO users (id, role, created_at) VALUES ('other', 'member', '2026-01-01T00:00:00.000Z')`);
    await db.run(sql`UPDATE credit_cards SET user_id = 'other' WHERE id = ${card!.id}`);

    expect(await nameOfBill()).toBeUndefined();
  });
});

describe('what a budget records of its months', () => {
  const TODAY = new Date(2026, 8, 10, 12);
  let restoreClock: () => void;

  beforeAll(() => {
    restoreClock = h.ctx.setClock(() => TODAY);
  });

  afterAll(() => restoreClock());

  /** A category per test, so that no budget meets another test's. */
  const budgetOn = async (category: string, months: Record<string, string> = {}) => {
    await h.call('create_category', { name: category, kind: 'expense' });
    return h.call('create_budget', { category, currency: 'USD', limit: 100, ...months });
  };

  const budgetTermsOf = (recorded: Recorded) =>
    recorded.changes.map(({ change, recordId, fields }) => ({
      change,
      recordId,
      terms: fields.filter((entry) => ['kind', 'startMonth', 'endMonth', 'limit'].includes(entry.field)),
    }));

  const expectNoSentinel = (recorded: Recorded) => {
    const stored = JSON.stringify(recorded);
    expect(stored).not.toContain(SINCE_ALWAYS_MONTH);
    expect(stored).not.toContain(NO_END_MONTH);
  };

  it('records an ongoing budget with its start and no end', async () => {
    await h.call('create_category', { name: 'Ongoing', kind: 'expense' });

    const recorded = await h.recordedBy(() =>
      h.call('create_budget', { category: 'Ongoing', currency: 'USD', limit: 100 }),
    );

    expect(budgetTermsOf(recorded)[0]?.terms).toEqual([
      { field: 'limit', to: 100 },
      { field: 'kind', to: BudgetKind.enum.ongoing },
      { field: 'startMonth', to: '2026-09' },
    ]);
    expectNoSentinel(recorded);
  });

  it('records the kind and both months of a temporary budget', async () => {
    await h.call('create_category', { name: 'Temporary', kind: 'expense' });
    const months = { startMonth: '2026-12', endMonth: '2027-01' };

    const recorded = await h.recordedBy(() =>
      h.call('create_budget', { category: 'Temporary', currency: 'USD', limit: 300, ...months }),
    );

    expect(budgetTermsOf(recorded)[0]?.terms).toEqual([
      { field: 'limit', to: 300 },
      { field: 'kind', to: BudgetKind.enum.temporary },
      { field: 'startMonth', to: '2026-12' },
      { field: 'endMonth', to: '2027-01' },
    ]);
  });

  const raises: [string, (category: string, id: string) => Promise<unknown>][] = [
    ['update_budget', (_category, id) => h.call('update_budget', { id, limit: 150 })],
    ['create_budget', (category) => h.call('create_budget', { category, currency: 'USD', limit: 150 })],
  ];

  it.each(raises)('records a raise by %s as one action: the old budget ended and a new one', async (tool, raise) => {
    const category = `Raised by ${tool}`;
    const old = await budgetOn(category, { startMonth: '2026-01' });

    const recorded = await h.recordedBy(() => raise(category, old.id));

    expect(recorded.actions).toHaveLength(1);
    const changes = budgetTermsOf(recorded).sort((a, b) => b.change.localeCompare(a.change));
    expect(changes).toEqual([
      { change: 'edited', recordId: old.id, terms: [{ field: 'endMonth', to: '2026-08' }] },
      {
        change: 'created',
        recordId: expect.any(String),
        terms: [
          { field: 'limit', to: 150 },
          { field: 'kind', to: BudgetKind.enum.ongoing },
          { field: 'startMonth', to: '2026-09' },
        ],
      },
    ]);
    expect(changes[1]?.recordId).not.toBe(old.id);
    expectNoSentinel(recorded);
  });

  it('records an end month removed', async () => {
    const budget = await budgetOn('Stopped');
    await h.call('update_budget', { id: budget.id, endMonth: '2027-06' });

    const recorded = await h.recordedBy(() => h.call('update_budget', { id: budget.id, endMonth: null }));

    expect(recorded.changes.map((change) => change.fields)).toEqual([[{ field: 'endMonth', from: '2027-06' }]]);
    expectNoSentinel(recorded);
  });

  it('records no month for "since always" and "no end" when a budget from before months changes', async () => {
    await h.call('create_category', { name: 'Always', kind: 'expense' });
    const [category] = await h.ctx.db.select().from(categories).where(eq(categories.name, 'Always'));
    const row = { id: 'since-always', categoryId: category!.id, currency: 'USD', limitAmount: 100 };
    await h.ctx.db.insert(budgets).values({ ...row, userId: OWNER_USER_ID });

    const recorded = await h.recordedBy(() => h.call('update_budget', { id: row.id, startMonth: '2026-02' }));

    expect(recorded.changes.map((change) => change.fields)).toEqual([[{ field: 'startMonth', to: '2026-02' }]]);
    expectNoSentinel(recorded);
  });
});
