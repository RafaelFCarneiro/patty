import { describe, expect, it } from 'vitest';
import { actionToDb, changeToDb, dbToAction, dbToChange } from '../../../src/adapters/history.js';
import type { HistoryAction, RecordedChange } from '../../../src/models/history.js';

const action: HistoryAction = {
  id: 'a1',
  at: '2026-09-01T10:00:00.000Z',
  via: 'token',
  credentialId: 't1',
  callerName: 'Muse',
};

const change: RecordedChange = {
  recordType: 'category',
  recordId: 'c1',
  label: { name: 'Food', names: { pt: 'Alimentação' } },
  change: 'edited',
  currency: null,
  detail: false,
  fields: [
    { field: 'name', from: 'Food', to: 'Meals' },
    { field: 'merchants', removed: [{ id: 'shop', name: 'shop' }] },
    { field: 'content', contentChanged: true },
  ],
};

describe('history rows', () => {
  it('stamp the owner and read back as written', () => {
    const actionRow = actionToDb(action, 'u1');
    const changeRow = { id: 1, ...changeToDb(change, 'a1', 'u1') };

    expect(actionRow.userId).toBe('u1');
    expect(changeRow).toMatchObject({ userId: 'u1', actionId: 'a1', isDetail: false });
    expect(dbToAction(actionRow)).toEqual(action);
    expect(dbToChange(changeRow)).toEqual({ ...change, actionId: 'a1' });
  });

  it('refuse a stored field entry that is not one', () => {
    const row = { id: 1, ...changeToDb(change, 'a1', 'u1'), fields: '[{"field":"password","to":"x"}]' };

    expect(() => dbToChange(row)).toThrow();
  });
});
