import { describe, expect, it } from 'vitest';
import {
  investmentErrors,
  RecordDividendSchema,
  RecordSplitSchema,
  TradeSchema,
  UpdateInvestmentEventSchema,
} from '../../../../src/models/investment/core.js';

const TRADE = { account: 'Broker', asset: 'NU', quantity: 1, price: 10, date: '2026-05-01' };
const SPLIT = { account: 'Broker', asset: 'NU', ratioFrom: 1, ratioTo: 2, date: '2026-05-01' };
const DIVIDEND = { cashAccount: 'Cash', asset: 'NU', amount: 5, date: '2026-05-01' };

describe('TradeSchema', () => {
  it('accepts a trade, a free (bonus) price of 0 and fees of 0', () => {
    expect(TradeSchema.safeParse(TRADE).success).toBe(true);
    expect(TradeSchema.safeParse({ ...TRADE, price: 0, fees: 0 }).success).toBe(true);
  });

  it.each([
    ['a quantity of 0', { quantity: 0 }],
    ['a negative quantity', { quantity: -1 }],
    ['negative fees', { fees: -1 }],
    ['a negative price', { price: -1 }],
    ['a malformed date', { date: '01/05/2026' }],
    ['an empty account', { account: '' }],
  ])('refuses %s', (_label, patch) => {
    expect(TradeSchema.safeParse({ ...TRADE, ...patch }).success).toBe(false);
  });
});

describe('RecordSplitSchema', () => {
  it('accepts positive integer ratios', () => {
    expect(RecordSplitSchema.safeParse(SPLIT).success).toBe(true);
  });

  it.each([
    ['ratioFrom 0', { ratioFrom: 0 }],
    ['ratioTo 0', { ratioTo: 0 }],
    ['a fractional ratio', { ratioTo: 1.5 }],
    ['a malformed date', { date: '2026-5-1' }],
  ])('refuses %s', (_label, patch) => {
    expect(RecordSplitSchema.safeParse({ ...SPLIT, ...patch }).success).toBe(false);
  });
});

describe('RecordDividendSchema', () => {
  it('accepts a dividend', () => {
    expect(RecordDividendSchema.safeParse(DIVIDEND).success).toBe(true);
  });

  it.each([
    ['an amount of 0', { amount: 0 }],
    ['a negative amount', { amount: -5 }],
    ['a malformed date', { date: 'yesterday' }],
    ['an empty description', { description: '' }],
  ])('refuses %s', (_label, patch) => {
    expect(RecordDividendSchema.safeParse({ ...DIVIDEND, ...patch }).success).toBe(false);
  });
});

describe('UpdateInvestmentEventSchema', () => {
  it('accepts a price of 0 and fees of 0', () => {
    expect(UpdateInvestmentEventSchema.safeParse({ id: 'ev-1', price: 0, fees: 0 }).success).toBe(true);
  });

  it.each([
    ['a negative price', { price: -1 }],
    ['negative fees', { fees: -1 }],
    ['a fractional ratio', { ratioFrom: 0.5 }],
  ])('refuses %s', (_label, patch) => {
    expect(UpdateInvestmentEventSchema.safeParse({ id: 'ev-1', ...patch }).success).toBe(false);
  });
});

describe('investmentErrors.negativePosition — the shortfall reads as typed', () => {
  it.each([
    [0.1, '0.1'],
    [2.5, '2.5'],
    [2.000001, '2.000001'],
    [5e-10, '0.0000000005'],
    [1e-21, '0.000000000000000000001'],
    [3, '3'],
  ])('prints %s as %s', (quantity, text) => {
    expect(investmentErrors.negativePosition('NYSE:NU', { date: '2026-03-01', quantity })).toEqual({
      code: 'validation',
      issues: [`NYSE:NU would be short by ${text} unit(s) on 2026-03-01 — more is sold than held`],
    });
  });
});
