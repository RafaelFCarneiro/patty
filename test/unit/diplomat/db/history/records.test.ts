import { getTableColumns, getTableName } from 'drizzle-orm';
import * as R from 'remeda';
import { describe, expect, it } from 'vitest';
import { INTERNAL } from '../../../../../src/diplomat/db/history/columns.js';
import { RECORDED_ENTITIES } from '../../../../../src/diplomat/db/history/entities.js';
import { merchantCategory, transactionTags } from '../../../../../src/diplomat/db/schema.js';

const tables = R.pipe(
  Object.values(RECORDED_ENTITIES),
  R.map(({ record }) => record.own),
  R.unique(),
);

describe('record descriptions', () => {
  it.each(tables.map((entry) => [getTableName(entry.table), entry] as const))(
    'say what history makes of every column of %s',
    (_name, { table, rules }) => {
      expect(Object.keys(rules).sort()).toEqual(Object.keys(getTableColumns(table)).sort());
    },
  );

  // Design 031 § 3: these never reach history, so showing one of them has to be a decision made here.
  it('keeps the internal columns out of history', () => {
    const internal = Object.fromEntries(
      tables.map(({ table, rules }) => [
        getTableName(table),
        Object.keys(rules)
          .filter((column) => rules[column] === INTERNAL)
          .sort()
          .join(' '),
      ]),
    );

    expect(internal).toEqual({
      transactions: 'classificationMethod confidence id idempotencyKey rawInput source userId version',
      accounts: 'cashBeforeHoldings id userId version',
      credit_cards: 'accountId id userId version',
      bills: 'id userId version',
      budgets: 'endMonth id kind startMonth userId version',
      tags: 'id userId version',
      categories: 'id names userId version',
      recurring_rules: 'id userId version',
      investment_events: 'id idempotencyKey userId version',
      assets: 'id version',
      asset_prices: 'id version',
      currency_rates: 'id version',
      dashboards: 'id path source updatedAt userId version',
      user_settings: 'localeSource userId version',
      merchants: '',
      merchant_category: 'lastSeen origin userId weight',
    });
  });

  // A record reads these through a join of its own (a tag's transactions, a category's merchants): a new column
  // fails here until someone says whether history should show it.
  it.each([
    [transactionTags, ['tagId', 'transactionId']],
    [merchantCategory, ['categoryId', 'lastSeen', 'merchantKey', 'origin', 'userId', 'weight']],
  ])('read only the known columns of a linking table (%#)', (table, columns) => {
    expect(Object.keys(getTableColumns(table)).sort()).toEqual(columns);
  });
});
