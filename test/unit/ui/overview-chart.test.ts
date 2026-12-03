import { describe, expect, it } from 'vitest';
import { loadFragment } from './fragment-sandbox.js';

// ui/dashboards/overview.html is a plain browser-global fragment script (no build step, no module system), so
// renderCategoryChart() is reached through the fragment sandbox, which captures every `new Chart(ctx, config)` call.
// Covers issue #174's chart representative-currency selection: Chart.js can only render one numeric series, so the
// chart picks ONE real currency (never a blended/converted total) and must exclude every other currency's
// categories from that series while still labeling values with the chosen currency in tooltips.
type ChartConfig = {
  data: { labels: string[]; datasets: Array<{ data: number[] }> };
  options: { plugins: { tooltip: { callbacks: { label: (ctx: unknown) => string } } } };
};

const loadOverviewSandbox = () => {
  const { sandbox, scope, charts } = loadFragment('overview');
  sandbox.formatMoney = (value: number, currency: string) => `${currency} ${value}`;
  return { scope, firstChart: () => charts[0] as unknown as ChartConfig };
};

type Tx = { type: 'income' | 'expense' | 'transfer'; amount: number; currency?: string; categoryName?: string };
const tx = (overrides: Partial<Tx>): Tx => ({ type: 'expense', amount: 0, ...overrides });

describe('renderCategoryChart (ui/dashboards/overview.html)', () => {
  it("renders only the representative currency's categories, excluding every other currency", () => {
    const { scope, firstChart } = loadOverviewSandbox();
    scope.allTransactions = [
      tx({ amount: 1000, currency: 'BRL', categoryName: 'Mercado' }),
      tx({ amount: 500, currency: 'BRL', categoryName: 'Transporte' }),
      tx({ amount: 200, currency: 'USD', categoryName: 'Viagem' }),
    ];

    scope.renderCategoryChart();

    const chart = firstChart();
    expect(chart.data.labels).toEqual(['Mercado', 'Transporte']);
    expect(chart.data.labels).not.toContain('Viagem');
    expect(chart.data.datasets[0]!.data).toEqual([1000, 500]);
  });

  it('labels tooltip values with the selected currency, not a bare number', () => {
    const { scope, firstChart } = loadOverviewSandbox();
    scope.allTransactions = [tx({ amount: 200, currency: 'USD', categoryName: 'Viagem' })];

    scope.renderCategoryChart();

    const chart = firstChart();
    const label = chart.options.plugins.tooltip.callbacks.label({ label: 'Viagem', raw: 200 });
    expect(label).toBe('Viagem: USD 200');
  });

  it('excludes transfers from the category chart entirely', () => {
    const { scope, firstChart } = loadOverviewSandbox();
    scope.allTransactions = [
      tx({ amount: 1000, currency: 'BRL', categoryName: 'Mercado' }),
      tx({ type: 'transfer', amount: 999999, currency: 'BRL', categoryName: 'Mercado' }),
    ];

    scope.renderCategoryChart();

    const chart = firstChart();
    expect(chart.data.datasets[0]!.data).toEqual([1000]);
  });
});
