import { describe, expect, it } from 'vitest';
import { computeBalance, computeProjectedBalance, legsNet } from '../../../src/logic/balance.js';

const NONE = { income: 0, expenses: 0, transfersIn: 0, transfersOut: 0, buyLegs: 0, sellLegs: 0 };

describe('computeBalance', () => {
  it('combines initial balance, transactions, and transfers', () => {
    expect(
      computeBalance({
        ...NONE,
        initialBalance: 1000,
        income: 5000,
        expenses: 1200,
        transfersIn: 300,
        transfersOut: 2000,
      }),
    ).toBe(3100);
  });

  it('handles empty account', () => {
    expect(computeBalance({ ...NONE, initialBalance: 0 })).toBe(0);
  });

  it('can go negative', () => {
    expect(computeBalance({ ...NONE, initialBalance: 0, expenses: 50 })).toBe(-50);
  });

  it('takes the cash of buys out and the cash of sells in: − buy legs + sell legs', () => {
    expect(computeBalance({ ...NONE, initialBalance: 1000, buyLegs: 400, sellLegs: 150 })).toBe(750);
    expect(computeBalance({ ...NONE, initialBalance: 0, buyLegs: 51 })).toBe(-51);
  });
});

describe('computeProjectedBalance', () => {
  it('adds the pending movements and the legs that fall due before the horizon', () => {
    expect(computeProjectedBalance(100, { income: 20, expenses: 5, transfersIn: 3, transfersOut: 1 }, -40)).toBe(77);
    expect(computeProjectedBalance(100, { income: 20, expenses: 5, transfersIn: 3, transfersOut: 1 })).toBe(117);
  });
});

describe('legsNet', () => {
  it('is what sells brought in less what buys took out', () => {
    expect(legsNet({ buyLegs: 51, sellLegs: 26 })).toBe(-25);
  });
});
