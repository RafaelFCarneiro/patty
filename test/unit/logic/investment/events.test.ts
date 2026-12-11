import { describe, expect, it } from 'vitest';
import { InvestmentEventType, type InvestmentEventEntity } from '../../../../src/models/investment/core.js';
import { investmentAccount, nuAsset, openingEvent } from '../../fixtures/investment.js';
import * as investmentEvents from '../../../../src/logic/investment/events.js';

describe('events: views and patches', () => {
  const entity: InvestmentEventEntity = { ...openingEvent(), version: 2 };

  it('shows an event with its account name and asset label', () => {
    expect(investmentEvents.view(openingEvent(), investmentAccount(), nuAsset())).toEqual({
      id: 'event-1',
      account: 'Nu Holdings (NYSE:NU)',
      asset: 'NYSE:NU',
      type: 'opening',
      date: '2026-11-01',
      quantity: 10,
      avgCost: 8,
      fees: null,
      cashAccount: null,
      ratioFrom: null,
      ratioTo: null,
      note: null,
    });
  });

  it('lays the patch over the event, keeping what it omits and the version', () => {
    expect(investmentEvents.mergePatch(entity, { id: 'event-1', quantity: 12, avgCost: 0 })).toEqual({
      ...entity,
      quantity: 12,
      unitCost: 0,
    });
  });

  it('sets, keeps and clears the note', () => {
    expect(investmentEvents.mergePatch(entity, { id: 'e', note: 'hi' }).note).toBe('hi');
    expect(investmentEvents.mergePatch({ ...entity, note: 'hi' }, { id: 'e' }).note).toBe('hi');
    expect(investmentEvents.mergePatch({ ...entity, note: 'hi' }, { id: 'e', note: null }).note).toBeNull();
  });
});

describe('investmentEvents.mergePatch — each field is kept unless given', () => {
  const existing: InvestmentEventEntity = { ...openingEvent({ note: 'old' }), version: 3 };
  const merged = (patch: Omit<Parameters<typeof investmentEvents.mergePatch>[1], 'id'>) =>
    investmentEvents.mergePatch(existing, { id: existing.id, ...patch });

  it.each([
    ['quantity', { quantity: 12 }, { quantity: 12 }],
    ['avgCost', { avgCost: 9 }, { unitCost: 9 }],
    ['date', { date: '2026-12-01' }, { date: '2026-12-01' }],
    ['note', { note: 'new' }, { note: 'new' }],
  ])('%s given replaces only itself', (_field, patch, expected) => {
    expect(merged(patch)).toEqual({ ...existing, ...expected });
  });

  it('omitted fields keep their values, the version and the replaced cash', () => {
    expect(merged({})).toEqual(existing);
  });

  it('a given zero is a value, not an omission', () => {
    expect(merged({ avgCost: 0 }).unitCost).toBe(0);
  });

  it('a null note clears it; an omitted one keeps it', () => {
    expect(merged({ note: null }).note).toBeNull();
    expect(merged({}).note).toBe('old');
  });
});

describe('events: the fields each type stores', () => {
  const entity: InvestmentEventEntity = { ...openingEvent(), version: 2 };
  const trade = { ...entity, type: InvestmentEventType.enum.buy, fees: 1, cashAccountId: 'acc-cash' };
  const split = { ...entity, type: InvestmentEventType.enum.split, ratioFrom: 1, ratioTo: 2 };

  it('lists the given fields an event type does not store', () => {
    expect(
      investmentEvents.unstoredFields(InvestmentEventType.enum.opening, { id: 'e', fees: 1, ratioTo: 2, quantity: 3 }),
    ).toEqual(['fees', 'ratioTo']);
    expect(
      investmentEvents.unstoredFields(InvestmentEventType.enum.buy, { id: 'e', avgCost: 1, price: 2, fees: 3 }),
    ).toEqual(['avgCost']);
    expect(
      investmentEvents.unstoredFields(InvestmentEventType.enum.split, { id: 'e', quantity: 1, date: '2026-01-01' }),
    ).toEqual(['quantity']);
    expect(investmentEvents.unstoredFields(InvestmentEventType.enum.sell, { id: 'e', note: null })).toEqual([]);
  });

  it('edits a trade’s price, fees and cash account, a split’s ratio, and keeps the rest', () => {
    expect(investmentEvents.mergePatch(trade, { id: 'e', price: 9, fees: 0 }, { id: 'acc-other' })).toMatchObject({
      unitCost: 9,
      fees: 0,
      cashAccountId: 'acc-other',
      quantity: entity.quantity,
    });
    expect(investmentEvents.mergePatch(trade, { id: 'e', quantity: 2 })).toMatchObject({
      fees: 1,
      cashAccountId: 'acc-cash',
    });
    expect(investmentEvents.mergePatch(split, { id: 'e', ratioFrom: 5, ratioTo: 1 })).toMatchObject({
      ratioFrom: 5,
      ratioTo: 1,
    });
  });

  it('shows a trade with its fees and cash account, and a split with its ratio and no quantity', () => {
    expect(
      investmentEvents.view(trade, investmentAccount(), nuAsset(), investmentAccount({ name: 'Cash' })),
    ).toMatchObject({
      type: 'buy',
      quantity: 10,
      fees: 1,
      cashAccount: 'Cash',
    });
    expect(investmentEvents.view(split, investmentAccount(), nuAsset())).toMatchObject({
      type: 'split',
      quantity: null,
      avgCost: null,
      ratioFrom: 1,
      ratioTo: 2,
    });
  });
});

describe('events: views and account writes', () => {
  const cash = investmentAccount({ id: 'acc-cash', name: 'Cash' });
  const bought = openingEvent({ id: 'b', type: InvestmentEventType.enum.buy, cashAccountId: 'acc-cash' });

  it('joins events to their account, asset and cash account, and drops an event whose account or asset is gone', () => {
    const orphan = openingEvent({ id: 'o', assetId: 'gone' });
    const shown = investmentEvents.views([bought, orphan], [investmentAccount(), cash], [nuAsset()]);
    expect(shown.map((v) => [v.id, v.cashAccount])).toEqual([['b', 'Cash']]);
  });

  it('writes each account once, the first occurrence winning, skipping the absent ones', () => {
    const snapshot = { ...investmentAccount(), version: 1 };
    const staleCopy = { ...snapshot, version: 9 };
    const writes = investmentEvents.accountWrites([snapshot, undefined, staleCopy, { ...cash, version: 2 }]);
    expect(writes.map((write) => (write as { model: { id: string; version: number } }).model)).toEqual([
      expect.objectContaining({ id: 'acc-inv', version: 1 }),
      expect.objectContaining({ id: 'acc-cash', version: 2 }),
    ]);
  });
});

describe('events: replayChecks', () => {
  it('guards the account version a replay was read at, and writes nothing', () => {
    const [check, ...rest] = investmentEvents.replayChecks({ ...investmentAccount(), version: 4 });
    expect(check).toMatchObject({ op: 'check', entity: 'account', id: 'acc-inv', version: 4 });
    expect(rest).toEqual([]);
  });
});
