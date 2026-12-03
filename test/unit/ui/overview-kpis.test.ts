import { describe, expect, it } from 'vitest';
import { loadFragment } from './fragment-sandbox.js';

// ui/dashboards/overview.html is a plain browser-global fragment script (no build step, no module system), so
// renderKPIs() is reached through the fragment sandbox, which runs the real file next to the real ui/money.js and
// the shell's own formatters. Covers issue #174: every KPI accumulator must be a {currency: amount} map, never a
// single blended-and-mislabeled total.
// A deterministic money format, so assertions below do not depend on Intl locale data.
const loadOverviewSandbox = () => {
  const { sandbox, scope, document } = loadFragment('overview');
  sandbox.formatMoney = (value: number, currency: string) => `${currency} ${value}`;
  return { sandbox, scope, documentStub: document };
};

type Tx = {
  type: 'income' | 'expense' | 'transfer';
  status: 'effective' | 'pending';
  amount: number;
  currency?: string;
};

const tx = (overrides: Partial<Tx>): Tx => ({ type: 'expense', status: 'effective', amount: 0, ...overrides });

describe('renderKPIs (ui/dashboards/overview.html)', () => {
  it('keeps each currency in its own bucket instead of blending them into one BRL-labeled total', () => {
    const { scope, documentStub } = loadOverviewSandbox();
    scope.allTransactions = [
      tx({ type: 'income', amount: 1000, currency: 'BRL' }),
      tx({ type: 'income', amount: 50, currency: 'USD' }),
      tx({ type: 'expense', amount: 0.0015, currency: 'BTC' }),
    ];
    scope.creditCards = [];
    scope.renderKPIs([]);

    expect(documentStub.getElementById('kpi-income-val').textContent).toBe('BRL 1000 / USD 50');
    expect(documentStub.getElementById('kpi-expense-val').textContent).toBe('BTC 0.0015');
  });

  it('defaults a transaction with no currency field to DEFAULT_CURRENCY rather than dropping it', () => {
    const { sandbox, scope, documentStub } = loadOverviewSandbox();
    const { DEFAULT_CURRENCY } = sandbox as unknown as { DEFAULT_CURRENCY: string };
    scope.allTransactions = [tx({ type: 'income', amount: 200 })];
    scope.creditCards = [];
    scope.renderKPIs([]);

    expect(documentStub.getElementById('kpi-income-val').textContent).toBe(`${DEFAULT_CURRENCY} 200`);
  });

  it('splits effective vs. pending per currency, not just for the primary one', () => {
    const { scope, documentStub } = loadOverviewSandbox();
    scope.allTransactions = [
      tx({ type: 'expense', status: 'effective', amount: 100, currency: 'BRL' }),
      tx({ type: 'expense', status: 'pending', amount: 10, currency: 'BRL' }),
      tx({ type: 'expense', status: 'effective', amount: 20, currency: 'USD' }),
      tx({ type: 'expense', status: 'pending', amount: 5, currency: 'USD' }),
    ];
    scope.creditCards = [];
    scope.renderKPIs([]);

    expect(documentStub.getElementById('kpi-expense-eff').textContent).toBe('BRL 100 / USD 20');
    expect(documentStub.getElementById('kpi-expense-pend').textContent).toBe('BRL 10 / USD 5');
  });

  it('excludes transfers from every KPI bucket', () => {
    const { scope, documentStub } = loadOverviewSandbox();
    scope.allTransactions = [
      tx({ type: 'income', amount: 100, currency: 'BRL' }),
      tx({ type: 'transfer', amount: 999999, currency: 'BRL' }),
    ];
    scope.creditCards = [];
    scope.renderKPIs([]);

    expect(documentStub.getElementById('kpi-income-val').textContent).toBe('BRL 100');
  });

  it('colors the balance KPI from its own primary currency, never a cross-currency blend', () => {
    // BRL is negative (expense-heavy) while USD is positive — primaryCurrencyOf must pick BRL
    // (the base currency, present in the data) and color from BRL's own sign, not some blended
    // cross-currency number that ADR-026 explicitly forbids computing.
    const { sandbox, scope, documentStub } = loadOverviewSandbox();
    sandbox.BASE_CURRENCY = 'BRL'; // the user's base currency wins when the data has it
    scope.allTransactions = [
      tx({ type: 'expense', amount: 500, currency: 'BRL' }),
      tx({ type: 'income', amount: 1000, currency: 'USD' }),
    ];
    scope.creditCards = [];
    scope.renderKPIs([]);

    const balanceEl = documentStub.getElementById('kpi-balance-val');
    expect(balanceEl.textContent).toBe('BRL -500 / USD 1000');
    expect(balanceEl.style.color).toBe('var(--expense-color)');
  });

  it('renders the DEFAULT_CURRENCY zero fallback for an empty month, the empty/fallback case', () => {
    const { sandbox, scope, documentStub } = loadOverviewSandbox();
    const { DEFAULT_CURRENCY } = sandbox as unknown as { DEFAULT_CURRENCY: string };
    scope.allTransactions = [];
    scope.creditCards = [];
    scope.renderKPIs([]);

    expect(documentStub.getElementById('kpi-income-val').textContent).toBe(`${DEFAULT_CURRENCY} 0`);
    expect(documentStub.getElementById('kpi-expense-val').textContent).toBe(`${DEFAULT_CURRENCY} 0`);
    expect(documentStub.getElementById('kpi-balance-val').textContent).toBe(`${DEFAULT_CURRENCY} 0`);
    expect(documentStub.getElementById('kpi-cards-val').textContent).toBe(`${DEFAULT_CURRENCY} 0`);
  });

  it("sums each card's open bill in that card's own (fixed-at-creation) currency", () => {
    const { scope, documentStub } = loadOverviewSandbox();
    scope.allTransactions = [];
    scope.creditCards = [
      { name: 'Nubank Ultravioleta', currency: 'BRL' },
      { name: 'Global Card', currency: 'USD' },
    ];
    const cardBills = [
      { cardName: 'Nubank Ultravioleta', data: { total: 300 } },
      { cardName: 'Global Card', data: { total: 40 } },
    ];
    scope.renderKPIs(cardBills);

    expect(documentStub.getElementById('kpi-cards-val').textContent).toBe('BRL 300 / USD 40');
  });

  it('falls back to DEFAULT_CURRENCY for a bill whose card lookup finds no match', () => {
    const { sandbox, scope, documentStub } = loadOverviewSandbox();
    const { DEFAULT_CURRENCY } = sandbox as unknown as { DEFAULT_CURRENCY: string };
    scope.allTransactions = [];
    scope.creditCards = []; // no card named 'Ghost Card' — the find() below returns undefined
    const cardBills = [{ cardName: 'Ghost Card', data: { total: 75 } }];
    scope.renderKPIs(cardBills);

    expect(documentStub.getElementById('kpi-cards-val').textContent).toBe(`${DEFAULT_CURRENCY} 75`);
  });
});
