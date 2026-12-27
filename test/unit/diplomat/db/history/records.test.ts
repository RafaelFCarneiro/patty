import { getTableColumns, getTableName } from 'drizzle-orm';
import * as R from 'remeda';
import { describe, expect, it } from 'vitest';
import { RECORDED_ENTITIES } from '../../../../../src/diplomat/db/history/entities.js';

const tables = R.pipe(
  Object.values(RECORDED_ENTITIES),
  R.flatMap(({ record }) => record.tables),
  R.unique(),
);

describe('record descriptions', () => {
  it.each(tables.map((entry) => [getTableName(entry.table), entry] as const))(
    'say what history makes of every column of %s',
    (_name, { table, rules }) => {
      expect(Object.keys(rules).sort()).toEqual(Object.keys(getTableColumns(table)).sort());
    },
  );
});
