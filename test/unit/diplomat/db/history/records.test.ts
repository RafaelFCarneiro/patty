import { getTableColumns, getTableName } from 'drizzle-orm';
import * as R from 'remeda';
import { describe, expect, it } from 'vitest';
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

  // A record reads these through a join of its own (a tag's transactions, a category's merchants): a new column
  // fails here until someone says whether history should show it.
  it.each([
    [transactionTags, ['tagId', 'transactionId']],
    [merchantCategory, ['categoryId', 'lastSeen', 'merchantKey', 'origin', 'userId', 'weight']],
  ])('read only the known columns of a linking table (%#)', (table, columns) => {
    expect(Object.keys(getTableColumns(table)).sort()).toEqual(columns);
  });
});
