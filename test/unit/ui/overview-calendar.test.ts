import { describe, expect, it } from 'vitest';
import { loadFragment } from './fragment-sandbox.js';

// ui/dashboards/overview.html is a plain browser-global fragment script (no build step, no module system), so
// renderCalendar() is reached through the fragment sandbox, which runs the real file next to the real ui/money.js.
// Covers issue #174's calendar-day fix: income/expense/transfer must resolve their OWN primary currency
// independently, so a same-day mix of currencies never silently hides a real flow.
const loadOverviewSandbox = () => {
  const { sandbox, scope, document } = loadFragment('overview');
  // formatCurrencyNoSymbol (the calendar cell's own formatter) reads currency metadata directly off
  // window.__appCurrencies — BTC's real 8 decimals here is what lets the tests below tell "this flow correctly
  // resolved to BTC" apart from "it fell back to some other currency's 2-decimal formatting".
  sandbox.__appCurrencies = { BTC: { code: 'BTC', symbol: '₿', name: 'Bitcoin', decimals: 8 } };
  return { sandbox, scope, documentStub: document };
};

type Tx = { date: string; type: 'income' | 'expense' | 'transfer'; amount: number; currency?: string };
const tx = (overrides: Partial<Tx>): Tx => ({ date: '2026-09-05', type: 'expense', amount: 0, ...overrides });

// renderCalendar builds one <div> per day of the month and appends each to the 'calendar-days'
// container in order, day 1 first — so the Nth real (non-empty-placeholder) child is day N.
const findDayCellHtml = (documentStub: ReturnType<typeof loadOverviewSandbox>['documentStub'], day: number): string => {
  const container = documentStub.getElementById('calendar-days');
  const cell = container.children.find((c) => c.innerHTML.includes(`>${day}<`));
  if (!cell) throw new Error(`day ${day} cell not found among ${container.children.length} children`);
  return cell.innerHTML;
};

describe('renderCalendar (ui/dashboards/overview.html)', () => {
  it('shows income, expense, and transfer independently even when each is a different currency', () => {
    // Regression test: the calendar day cell used to pick ONE shared currency for the whole day
    // (income+expense+transfer combined) — since BRL always wins that pick when present, the USD
    // income here would have been read back as valueIn(dayIncomeByCurrency, 'BRL') = 0 and hidden,
    // and the BTC transfer's `if (dayTransfer > 0)` check would have failed the same way, dropping
    // the transfer indicator entirely. formatCurrencyNoSymbol never prints a currency code, so the
    // discriminator is presence/value, not text: the transfer must show BTC's own 8 decimals
    // (0.00100000), which only happens if it actually resolved to BTC rather than falling back to
    // whichever currency a shared pick would have chosen.
    const { scope, documentStub } = loadOverviewSandbox();
    scope.selectedMonth = 9;
    scope.selectedYear = 2026;
    scope.allTransactions = [
      tx({ type: 'income', amount: 50, currency: 'USD' }),
      tx({ type: 'expense', amount: 1000, currency: 'BRL' }),
      tx({ type: 'transfer', amount: 0.001, currency: 'BTC' }),
    ];

    scope.renderCalendar();

    const cellHtml = findDayCellHtml(documentStub, 5);
    expect(cellHtml).toContain('+50.00'); // income (USD) — not zeroed out by a BRL-shared pick
    expect(cellHtml).toContain('-1,000.00'); // expense (BRL)
    expect(cellHtml).toContain('⇄ 0.00100000'); // transfer (BTC), 8 decimals — proves it is BTC
    // None of the three flows should have fallen back to the hidden-placeholder slot.
    expect(cellHtml).not.toContain('visibility: hidden');
  });

  it('still hides a flow type with no activity at all that day (not every flow forced visible)', () => {
    const { scope, documentStub } = loadOverviewSandbox();
    scope.selectedMonth = 9;
    scope.selectedYear = 2026;
    scope.allTransactions = [tx({ type: 'income', amount: 100, currency: 'BRL' })];

    scope.renderCalendar();

    const cellHtml = findDayCellHtml(documentStub, 5);
    expect(cellHtml).toContain('+100.00');
    expect(cellHtml).toContain('visibility: hidden'); // the expense slot, with no activity that day
  });

  it('renders a day with no activity at all with no flow markup', () => {
    const { scope, documentStub } = loadOverviewSandbox();
    scope.selectedMonth = 9;
    scope.selectedYear = 2026;
    scope.allTransactions = [];

    scope.renderCalendar();

    const cellHtml = findDayCellHtml(documentStub, 5);
    // '"day-flow ' (with the trailing space) matches an actual flow item's class
    // (day-flow inflow/outflow/transflow) without also matching the day-flows CONTAINER div,
    // which is always present regardless of whether it holds any flow items.
    expect(cellHtml).not.toContain('"day-flow ');
  });
});
