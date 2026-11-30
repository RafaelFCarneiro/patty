import { describe, expect, it } from 'vitest';
import { loadFragment, type StubElement } from './fragment-sandbox.js';

// cards.html builds its currency selects from the shell's currency metadata and falls back to the
// user's base currency, never a hardcoded BRL/USD pair.
const optionValues = (select: StubElement) => [...select.innerHTML.matchAll(/value="([^"]+)"/g)].map((m) => m[1]);
const ALL_CURRENCIES = ['BRL', 'BTC', 'COP', 'MXN', 'USD', 'USDC'].sort();

const card = (currency: string) => ({
  id: `card-${currency}`,
  name: `Card ${currency}`,
  currency,
  limit: 1000,
  closingDay: 5,
  dueDay: 15,
});

describe('cards.html currency handling', () => {
  it('lists every seeded currency in the add form and preselects the base currency', () => {
    const { sandbox, scope, document } = loadFragment('cards', { baseCurrency: 'USD' });
    scope.accounts = [];
    sandbox.cardsPage.openAddCardModal();
    const select = document.getElementById('card-add-currency');
    expect(optionValues(select)).toEqual(ALL_CURRENCIES);
    expect(select.innerHTML).toContain('MXN (MX$)');
    expect(select.value).toBe('USD');
  });

  it('preselects the last-resort default in the add form when no base currency is set', () => {
    const { sandbox, scope, document } = loadFragment('cards');
    scope.accounts = [];
    sandbox.cardsPage.openAddCardModal();
    expect(document.getElementById('card-add-currency').value).toBe('BRL');
  });

  it('keeps the card own currency in the edit form, whatever the base currency is', () => {
    const { sandbox, scope, document } = loadFragment('cards', { baseCurrency: 'USD' });
    scope.accounts = [];
    scope.activeCard = card('COP');
    sandbox.cardsPage.openEditCardModal();
    const select = document.getElementById('card-edit-currency');
    expect(optionValues(select)).toEqual(ALL_CURRENCIES);
    expect(select.value).toBe('COP');
  });

  it('formats an MXN card day-group totals in MXN', () => {
    const { sandbox, scope, document } = loadFragment('cards', { baseCurrency: 'USD' });
    scope.renderTxItem = () => {};
    scope.activeCard = card('MXN');
    scope.currentBill = { transactions: [{ type: 'expense', date: '2026-10-01', description: 'a', amount: 1234.5 }] };
    scope.renderTransactionsTable();
    const list = document.getElementById('bill-txs-list');
    const format = sandbox.formatMoney as (value: number, code: string) => string;
    expect(list.innerHTML).toContain(format(1234.5, 'MXN'));
    expect(list.innerHTML).toContain('MX$');
  });

  it.each(['MXN', 'COP'])('offers a %s account as payment account for a card in that currency', (currency) => {
    const { sandbox, scope, document } = loadFragment('cards');
    scope.activeCard = card(currency);
    scope.currentBill = { total: 10, bill: { month: 10, year: 2026 } };
    scope.accounts = [
      { id: 'a1', name: `Main ${currency}`, type: 'checking', currency },
      { id: 'a2', name: 'Other BRL', type: 'checking', currency: 'BRL' },
    ];
    sandbox.cardsPage.openPayModal();
    const names = document.getElementById('pay-account').children.map((option) => option.textContent);
    expect(names).toEqual([`Main ${currency}`]);
  });

  it.each([
    ['BTC', '0.00000001'],
    ['USDC', '0.000001'],
    ['MXN', '0.01'],
  ])('lets the confirm-amount input take %s precision', (currency, step) => {
    const { sandbox, scope, document } = loadFragment('cards');
    scope.activeCard = card(currency);
    sandbox.cardsPage.confirmTx('t1', 'Coffee', '2026-10-01', 0.0001);
    expect(document.getElementById('confirm-tx-amount').step).toBe(step);
    expect(document.getElementById('confirm-tx-amount').min).toBe(step);
  });
});
