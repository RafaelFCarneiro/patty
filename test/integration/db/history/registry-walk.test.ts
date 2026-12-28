import { eq } from 'drizzle-orm';
import { okAsync } from 'neverthrow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RECORDED_ENTITIES } from '../../../../src/diplomat/db/history/entities.js';
import { tags } from '../../../../src/diplomat/db/schema.js';
import * as persistence from '../../../../src/logic/persistence.js';
import type { DomainEntityTag, HistoryChangeKind } from '../../../../src/models/history.js';
import { TRANSACTION_TAG_ENTITY_TAG } from '../../../../src/models/transaction-tag.js';
import { startHistoryHarness, type Harness } from './helpers.js';

/** Every registered entity, driven through its real tools. A new entity fails the type check until it has a case. */

type Step = { kind: HistoryChangeKind; act: (h: Harness) => Promise<unknown> };

let h: Harness;

beforeAll(async () => {
  h = await startHistoryHarness();
  await h.call('create_account', { name: 'Walk bank', initialBalance: 100 });
  await h.call('create_account', { name: 'Walk broker', type: 'investment', initialBalance: 1000 });
  await h.call('register_asset', {
    symbol: 'HELD',
    exchange: 'ZZX',
    name: 'Held',
    assetClass: 'stock',
    currency: 'USD',
    pricing: 'market',
  });
});

afterAll(() => h.close());

const state: Record<string, string> = {};

const expense = async (key: string, args: Record<string, unknown>) => {
  const added = await h.call('add_account_expense', { amount: 10, account: 'Walk bank', ...args });
  state[key] = added.transaction.id;
};

const PRICE_AT = '2026-09-01T12:00:00.000Z';

const SCENARIOS: Record<DomainEntityTag, Step[]> = {
  transaction: [
    { kind: 'created', act: () => expense('tx', { description: 'walk lunch' }) },
    { kind: 'edited', act: () => h.call('update_account_transaction', { id: state['tx'], amount: 12 }) },
    { kind: 'deleted', act: () => h.remove('delete_account_transaction', { id: state['tx'] }) },
  ],
  transactionTag: [
    {
      kind: 'created',
      act: async () => {
        await h.call('create_tag', { name: 'walk-a' });
        await h.call('create_tag', { name: 'walk-b' });
        await expense('tagged', { description: 'walk tagged', tags: ['walk-a'] });
      },
    },
    { kind: 'edited', act: () => h.call('update_account_transaction', { id: state['tagged'], tags: ['walk-b'] }) },
  ],
  account: [
    { kind: 'created', act: () => h.call('create_account', { name: 'Walk savings' }) },
    { kind: 'edited', act: () => h.call('update_account', { name: 'Walk savings', newName: 'Walk vault' }) },
    { kind: 'deleted', act: () => h.remove('delete_account', { name: 'Walk vault' }) },
  ],
  creditCard: [
    { kind: 'created', act: () => h.call('create_credit_card', { name: 'Walk card', closingDay: 10, dueDay: 20 }) },
    { kind: 'edited', act: () => h.call('update_credit_card', { name: 'Walk card', limit: 500 }) },
    { kind: 'deleted', act: () => h.remove('delete_credit_card', { card: 'Walk card' }) },
  ],
  bill: [
    {
      kind: 'created',
      act: async () => {
        await h.call('create_credit_card', { name: 'Bill card', closingDay: 10, dueDay: 20 });
        await h.call('add_card_purchase', {
          card: 'Bill card',
          type: 'expense',
          description: 'walk purchase',
          amount: 30,
          date: '2026-09-01',
        });
      },
    },
    {
      kind: 'edited',
      act: () => h.call('pay_bill', { card: 'Bill card', month: 9, year: 2026, account: 'Walk bank' }),
    },
    { kind: 'deleted', act: () => h.remove('delete_credit_card', { card: 'Bill card' }) },
  ],
  budget: [
    {
      kind: 'created',
      act: async () => {
        const budget = await h.call('create_budget', { category: 'Food', currency: 'USD', limit: 100 });
        state['budget'] = budget.id;
      },
    },
    { kind: 'edited', act: () => h.call('update_budget', { id: state['budget'], limit: 150 }) },
    { kind: 'deleted', act: () => h.remove('delete_budget', { id: state['budget'] }) },
  ],
  tag: [
    {
      kind: 'created',
      act: async () => {
        state['tag'] = (await h.call('create_tag', { name: 'walk-own' })).id;
      },
    },
    { kind: 'deleted', act: () => h.remove('delete_tag', { id: state['tag'] }) },
  ],
  category: [
    { kind: 'created', act: () => h.call('create_category', { name: 'Walk pets', kind: 'expense' }) },
    { kind: 'deleted', act: () => h.remove('delete_category', { name: 'Walk pets' }) },
  ],
  recurring: [
    {
      kind: 'created',
      act: () =>
        h.call('create_recurring', {
          description: 'walk rent',
          amount: 5,
          type: 'expense',
          period: 'monthly',
          startDate: '2026-09-01',
          account: 'Walk bank',
        }),
    },
    { kind: 'edited', act: () => h.call('apply_due_recurring', { through: '2026-09-15' }) },
  ],
  investment_event: [
    {
      kind: 'created',
      act: async () => {
        const opened = await h.call('open_position', {
          account: 'Walk broker',
          asset: 'HELD',
          quantity: 2,
          avgCost: 10,
          remainingCash: 980,
        });
        state['event'] = opened.id;
      },
    },
    { kind: 'edited', act: () => h.call('update_investment_event', { id: state['event'], note: 'checked' }) },
    { kind: 'deleted', act: () => h.remove('delete_investment_event', { id: state['event'] }) },
  ],
  asset: [
    {
      kind: 'created',
      act: () =>
        h.call('register_asset', {
          symbol: 'WALK',
          exchange: 'ZZX',
          name: 'Walk',
          assetClass: 'stock',
          currency: 'USD',
          pricing: 'market',
        }),
    },
    { kind: 'edited', act: () => h.call('update_asset', { asset: 'WALK', name: 'Walk Inc' }) },
    { kind: 'deleted', act: () => h.remove('delete_asset', { asset: 'WALK' }) },
  ],
  asset_price: [
    {
      kind: 'created',
      act: () => h.call('set_asset_prices', { prices: [{ asset: 'HELD', price: 11, asOf: PRICE_AT }] }),
    },
    {
      kind: 'edited',
      act: () => h.call('set_asset_prices', { prices: [{ asset: 'HELD', price: 12, asOf: PRICE_AT }] }),
    },
    { kind: 'deleted', act: () => h.remove('delete_asset_price', { asset: 'HELD', asOf: PRICE_AT }) },
  ],
  currency_rate: [
    { kind: 'created', act: () => h.call('set_exchange_rate', { from: 'USD', to: 'BRL', rate: 5, asOf: PRICE_AT }) },
    { kind: 'edited', act: () => h.call('set_exchange_rate', { from: 'USD', to: 'BRL', rate: 6, asOf: PRICE_AT }) },
  ],
  dashboard: [
    { kind: 'created', act: () => h.call('save_dashboard', { name: 'walk-board', html: '<p>one</p>' }) },
    { kind: 'edited', act: () => h.call('save_dashboard', { name: 'walk-board', html: '<p>two</p>' }) },
    { kind: 'deleted', act: () => h.remove('delete_dashboard', { name: 'walk-board' }) },
  ],
  userSettings: [
    { kind: 'created', act: () => h.call('set_base_currency', { baseCurrency: 'BRL' }) },
    { kind: 'edited', act: () => h.call('set_base_currency', { baseCurrency: 'USD' }) },
  ],
  merchant: [{ kind: 'created', act: () => expense('shop', { description: 'walkshop alpha' }) }],
  merchantCategory: [
    {
      kind: 'created',
      act: async () => {
        await expense('learned', { description: 'walkshop beta' });
        await h.call('update_account_transaction', { id: state['learned'], category: 'Food' });
      },
    },
  ],
};

// `bill` is paid from the account and the walk's order matters, so the entities run as one sequence.
describe.each(Object.keys(RECORDED_ENTITIES) as DomainEntityTag[])('%s', (tag) => {
  it('records each change it has a tool for, under its record type', async () => {
    const { recordType } = RECORDED_ENTITIES[tag].record;
    for (const step of SCENARIOS[tag]) {
      const recorded = await h.recordedBy(() => step.act(h));
      expect(
        recorded.changes.map((change) => `${change.recordType}:${change.change}`),
        `${tag} ${step.kind}`,
      ).toContain(`${recordType}:${step.kind}`);
    }
  });
});

describe('the links between a transaction and its tags', () => {
  it('a batch that writes only the links edits the transaction', async () => {
    await h.call('create_tag', { name: 'link-only' });
    const [tag] = await h.ctx.db.select().from(tags).where(eq(tags.name, 'link-only'));
    await expense('linked', { description: 'walk linked' });
    const link = (tagIds: string[]) => () =>
      h.ctx.runEffects(() =>
        okAsync({
          persist: [
            persistence.insert({
              entity: TRANSACTION_TAG_ENTITY_TAG,
              model: { transactionId: state['linked']!, tagIds },
            }),
          ],
          response: null,
        }),
      );

    const added = await h.recordedBy(async () => void (await link([tag!.id])()));
    const removed = await h.recordedBy(async () => void (await link([])()));

    const reference = [{ id: tag!.id, name: 'link-only' }];
    expect(added.changes).toEqual([
      expect.objectContaining({ recordType: 'transaction', change: 'edited', recordId: state['linked'] }),
    ]);
    expect(added.changes[0]?.fields).toEqual([{ field: 'tags', added: reference }]);
    expect(removed.changes[0]?.fields).toEqual([{ field: 'tags', removed: reference }]);
  });
});
