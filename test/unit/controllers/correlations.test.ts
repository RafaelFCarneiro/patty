import { describe, expect, it } from 'vitest';
import { findCorrelations } from '../../../src/controllers/correlations.js';
import type { Deps } from '../../../src/controllers/deps.js';
import { CategoryKind, type Category } from '../../../src/models/category.js';
import { BudgetKind, BudgetPeriod } from '../../../src/models/budget.js';
import type { CurrencyRate } from '../../../src/models/currency-rate.js';
import { FindCorrelationsAnalysis, type ResolvedFindCorrelations } from '../../../src/models/correlations.js';
import { Locale } from '../../../src/models/locale.js';
import { CurrencyCode } from '../../../src/models/money.js';
import type { CategorySpend, CategoryWindowedSpend } from '../../../src/models/transaction.js';
import type { BudgetViewRow } from '../../../src/wire/db/budgets.js';
import type {
  MerchantSpendDbRow,
  RecurringCandidateDbRow,
  SpendingShiftDbRow,
} from '../../../src/wire/db/correlations.js';
import { SEEDED_CURRENCIES } from '../fixtures/currencies.js';
import { testConfirmations } from '../fixtures/confirmations.js';

const foodCategory: Category = { id: 'cat-food', name: 'Food', kind: CategoryKind.enum.expense, names: null };

const makeDeps = (overrides: Partial<Deps> = {}): Deps => ({
  confirmations: testConfirmations(),
  accounts: {} as Deps['accounts'],
  bills: {} as Deps['bills'],
  assets: {} as Deps['assets'],
  assetPrices: {} as Deps['assetPrices'],
  investments: {} as Deps['investments'],
  budgets: { list: async () => [] } as unknown as Deps['budgets'],
  categories: { list: async () => [foodCategory] } as unknown as Deps['categories'],
  subCategories: {} as Deps['subCategories'],
  correlations: {
    spendingShifts: async () => [],
    merchantConcentration: async () => [],
    recurringCandidates: async () => [],
  } as unknown as Deps['correlations'],
  creditCards: {} as Deps['creditCards'],
  currencies: { list: async () => SEEDED_CURRENCIES } as unknown as Deps['currencies'],
  currencyRates: {} as Deps['currencyRates'],
  dashboards: {} as Deps['dashboards'],
  health: {} as Deps['health'],
  history: {} as Deps['history'],
  instance: {} as Deps['instance'],
  merchants: {} as Deps['merchants'],
  recurring: {} as Deps['recurring'],
  settings: {} as Deps['settings'],
  tags: {} as Deps['tags'],
  transactions: { spendByCategoryWindowed: async () => [] } as unknown as Deps['transactions'],
  // Noon UTC, not midnight — a bare date-only string parses as UTC midnight, which `toIsoDate`'s
  // local-time getters can roll back a day in a negative-offset timezone (mirrors dashboards.test.ts's
  // FIXED_CLOCK).
  clock: () => new Date('2026-07-15T12:00:00.000Z'),
  newId: () => 'id-1',
  locale: async () => Locale.enum.en,
  rateStaleness: { fiatHours: 24, cryptoHours: 1 },
  priceStaleness: { marketHours: 72, manualDays: 31 },
  ...overrides,
});

const input = (overrides: Partial<ResolvedFindCorrelations> = {}): ResolvedFindCorrelations => ({
  analysis: FindCorrelationsAnalysis.enum.spending_shifts,
  month: 7,
  year: 2026,
  baselineMonths: 3,
  minDeltaPct: 20,
  slackPct: 20,
  overPct: 20,
  topN: 5,
  lookbackMonths: 6,
  minOccurrences: 3,
  ...overrides,
});

// Matches makeDeps' fixed clock (2026-07-15T12:00:00.000Z) — used by the displayCurrency tests below.
const usdBrlRate = (overrides: Partial<CurrencyRate> = {}): CurrencyRate => ({
  id: 'rate-1',
  fromCode: CurrencyCode.enum.BRL,
  toCode: CurrencyCode.enum.USD,
  rate: 0.2,
  asOf: '2026-07-15T12:00:00.000Z',
  source: null,
  ...overrides,
});

describe('findCorrelations — spending_shifts', () => {
  it('derives the current/baseline windows from month+year+baselineMonths and shapes the repo rows', async () => {
    let calledWith: [string, string, string] | undefined;
    const row: SpendingShiftDbRow = {
      category: 'Food',
      categoryNames: null,
      currency: CurrencyCode.enum.BRL,
      current: 1200,
      baselineTotal: 900,
    };
    const deps = makeDeps({
      correlations: {
        spendingShifts: async (baselineFrom: string, currentFrom: string, currentTo: string) => {
          calledWith = [baselineFrom, currentFrom, currentTo];
          return [row];
        },
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, input());

    expect(calledWith).toEqual(['2026-04-01', '2026-07-01', '2026-08-01']);
    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap()).toEqual({
      analysis: 'spending_shifts',
      month: 7,
      year: 2026,
      shifts: [{ category: 'Food', currency: 'BRL', current: 1200, baseline: 300, deltaPct: 300, direction: 'up' }],
    });
  });

  it('returns an empty shifts array for an empty reference month', async () => {
    const deps = makeDeps();
    const result = await findCorrelations(deps, input());
    expect(result._unsafeUnwrap()).toEqual({ analysis: 'spending_shifts', month: 7, year: 2026, shifts: [] });
  });

  it('resolves locale once and localizes category names through it', async () => {
    const deps = makeDeps({
      locale: async () => Locale.enum.pt,
      correlations: {
        spendingShifts: async () => [
          {
            category: 'Food',
            categoryNames: { pt: 'Alimentação' },
            currency: CurrencyCode.enum.BRL,
            current: 500,
            baselineTotal: 0,
          } satisfies SpendingShiftDbRow,
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, input());
    expect(result._unsafeUnwrap()).toMatchObject({
      analysis: 'spending_shifts',
      shifts: [{ category: 'Alimentação', deltaPct: null, direction: 'up' }],
    });
  });

  it('reports a validation error instead of throwing for an analysis with no registered handler', async () => {
    // Can't happen through the MCP boundary (zod restricts `analysis`) — exercises the ANALYSIS_HANDLERS fallback.
    const deps = makeDeps();
    const bogusInput = { ...input(), analysis: 'not_a_real_analysis' } as unknown as ResolvedFindCorrelations;
    const result = await findCorrelations(deps, bogusInput);
    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'validation' });
  });

  it('reports missingPeriod when month/year are omitted', async () => {
    const deps = makeDeps();
    const result = await findCorrelations(deps, input({ month: undefined, year: undefined }));
    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'validation' });
  });

  it('rounds a BTC row to 8 decimals instead of flattening to fiat-shaped 2', async () => {
    const deps = makeDeps({
      correlations: {
        spendingShifts: async () => [
          {
            category: 'Crypto Buys',
            categoryNames: null,
            currency: CurrencyCode.enum.BTC,
            current: 0.123456789,
            baselineTotal: 0.246913578,
          } satisfies SpendingShiftDbRow,
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, input({ baselineMonths: 1 }));
    expect(result._unsafeUnwrap()).toMatchObject({
      shifts: [{ currency: 'BTC', current: 0.12345679, baseline: 0.24691358 }],
    });
  });

  it('omitted displayCurrency: no converted block, and currency_rates is never fetched', async () => {
    let ratesFetched = false;
    const deps = makeDeps({
      correlations: {
        spendingShifts: async () => [
          { category: 'Food', categoryNames: null, currency: CurrencyCode.enum.BRL, current: 100, baselineTotal: 0 },
        ],
      } as unknown as Deps['correlations'],
      currencyRates: { list: async () => ((ratesFetched = true), []) } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, input({ minDeltaPct: 0 }));
    expect(result._unsafeUnwrap()).not.toHaveProperty('converted');
    expect(ratesFetched).toBe(false);
  });

  it("provided displayCurrency: converts the sum of every row's current, unfiltered by minDeltaPct", async () => {
    const deps = makeDeps({
      correlations: {
        spendingShifts: async () => [
          { category: 'Food', categoryNames: null, currency: CurrencyCode.enum.BRL, current: 300, baselineTotal: 0 },
          // baseline = 147/3 = 49; deltaPct ~2% — below the 20% minDeltaPct threshold, dropped from
          // `shifts`, but must still count toward the converted total.
          {
            category: 'Transport',
            categoryNames: null,
            currency: CurrencyCode.enum.BRL,
            current: 50,
            baselineTotal: 147,
          },
        ],
      } as unknown as Deps['correlations'],
      currencyRates: { list: async () => [usdBrlRate()] } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, input({ displayCurrency: CurrencyCode.enum.USD }));
    expect(result._unsafeUnwrap()).toMatchObject({
      shifts: [{ category: 'Food' }], // Transport filtered out of shifts (below minDeltaPct)
      // (300 + 50) * 0.2 = 70 — Transport still counts toward the converted total
      converted: { displayCurrency: 'USD', total: 70, stale: false, excluded: [] },
    });
  });

  it('provided displayCurrency: a currency with no rate is excluded from the total and listed', async () => {
    const deps = makeDeps({
      correlations: {
        spendingShifts: async () => [
          { category: 'Food', categoryNames: null, currency: CurrencyCode.enum.BTC, current: 1, baselineTotal: 0 },
        ],
      } as unknown as Deps['correlations'],
      currencyRates: { list: async () => [] } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, input({ displayCurrency: CurrencyCode.enum.USD, minDeltaPct: 0 }));
    expect(result._unsafeUnwrap()).toMatchObject({
      converted: { total: 0, excluded: [{ currency: 'BTC', reason: 'no_rate' }] },
    });
  });
});

const budgetFitInput = (overrides: Partial<ResolvedFindCorrelations> = {}): ResolvedFindCorrelations =>
  input({ analysis: FindCorrelationsAnalysis.enum.budget_fit, ...overrides });

const budgetViewRow = (overrides: Partial<BudgetViewRow> = {}): BudgetViewRow => ({
  id: 'budget-1',
  version: 1,
  currency: CurrencyCode.enum.BRL,
  limit: 300,
  period: BudgetPeriod.enum.monthly,
  kind: BudgetKind.enum.ongoing,
  targetId: 'cat-food',
  nodeName: 'Food',
  nodeParentId: null,
  parentName: null,
  nodeNames: null,
  parentNames: null,
  ...overrides,
});

const windowedSpendRow = (overrides: Partial<CategoryWindowedSpend> = {}): CategoryWindowedSpend => ({
  currency: CurrencyCode.enum.BRL,
  categoryId: 'cat-food',
  subCategoryId: null,
  current: 0,
  baselineTotal: 900,
  ...overrides,
});

describe('findCorrelations — budget_fit', () => {
  it('derives the current/baseline windows and calls spendByCategoryWindowed + spendingShifts with them', async () => {
    let windowedCalledWith: [string, string, string] | undefined;
    let shiftsCalledWith: [string, string, string] | undefined;
    const deps = makeDeps({
      budgets: { list: async () => [] } as unknown as Deps['budgets'],
      transactions: {
        spendByCategoryWindowed: async (baselineFrom: string, currentFrom: string, currentTo: string) => {
          windowedCalledWith = [baselineFrom, currentFrom, currentTo];
          return [];
        },
      } as unknown as Deps['transactions'],
      correlations: {
        spendingShifts: async (baselineFrom: string, currentFrom: string, currentTo: string) => {
          shiftsCalledWith = [baselineFrom, currentFrom, currentTo];
          return [];
        },
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());

    expect(windowedCalledWith).toEqual(['2026-04-01', '2026-07-01', '2026-08-01']);
    expect(shiftsCalledWith).toEqual(['2026-04-01', '2026-07-01', '2026-08-01']);
    expect(result._unsafeUnwrap()).toEqual({
      analysis: 'budget_fit',
      month: 7,
      year: 2026,
      budgeted: [],
      unbudgeted: [],
    });
  });

  it('reports unrealistic + a suggestedLimit near baseline for a materially over-budget category', async () => {
    // baseline 300, ratio 1.5
    const deps = makeDeps({
      budgets: { list: async () => [budgetViewRow({ limit: 200 })] } as unknown as Deps['budgets'],
      transactions: {
        spendByCategoryWindowed: async () => [windowedSpendRow({ baselineTotal: 900 })],
      } as unknown as Deps['transactions'],
      correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({
      budgeted: [{ category: 'Food', limit: 200, baseline: 300, verdict: 'unrealistic', suggestedLimit: 330 }],
    });
  });

  it('reports generous for a category well under its limit', async () => {
    // baseline 300, ratio 0.3
    const deps = makeDeps({
      budgets: { list: async () => [budgetViewRow({ limit: 1000 })] } as unknown as Deps['budgets'],
      transactions: {
        spendByCategoryWindowed: async () => [windowedSpendRow({ baselineTotal: 900 })],
      } as unknown as Deps['transactions'],
      correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({ budgeted: [{ verdict: 'generous' }] });
  });

  it('reports realistic when baseline is within tolerance of the limit', async () => {
    // baseline 300, ratio 1.0
    const deps = makeDeps({
      budgets: { list: async () => [budgetViewRow({ limit: 300 })] } as unknown as Deps['budgets'],
      transactions: {
        spendByCategoryWindowed: async () => [windowedSpendRow({ baselineTotal: 900 })],
      } as unknown as Deps['transactions'],
      correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({ budgeted: [{ verdict: 'realistic' }] });
  });

  it('handles a budget with no spend at all (current: 0, baseline: 0) without error', async () => {
    const deps = makeDeps({
      budgets: { list: async () => [budgetViewRow({ limit: 300 })] } as unknown as Deps['budgets'],
      transactions: { spendByCategoryWindowed: async () => [] } as unknown as Deps['transactions'],
      correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({ budgeted: [{ current: 0, baseline: 0, verdict: 'generous' }] });
  });

  it('reports a sub-category budget under its parent category name', async () => {
    const deps = makeDeps({
      budgets: {
        list: async () => [
          budgetViewRow({
            targetId: 'sub-restaurants',
            nodeName: 'Restaurants',
            nodeParentId: 'cat-food',
            parentName: 'Food',
            limit: 300,
          }),
        ],
      } as unknown as Deps['budgets'],
      transactions: {
        spendByCategoryWindowed: async () => [
          windowedSpendRow({ categoryId: 'cat-food', subCategoryId: 'sub-restaurants', baselineTotal: 900 }),
        ],
      } as unknown as Deps['transactions'],
      correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({ budgeted: [{ category: 'Food', subCategory: 'Restaurants' }] });
  });

  it('surfaces a category with an established baseline and no budget as unbudgeted', async () => {
    const deps = makeDeps({
      budgets: { list: async () => [] } as unknown as Deps['budgets'],
      transactions: { spendByCategoryWindowed: async () => [] } as unknown as Deps['transactions'],
      correlations: {
        spendingShifts: async () => [
          {
            category: 'Transport',
            categoryNames: null,
            currency: CurrencyCode.enum.BRL,
            current: 100,
            baselineTotal: 900,
          } satisfies SpendingShiftDbRow,
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({
      unbudgeted: [{ category: 'Transport', currency: 'BRL', baseline: 300, suggestedLimit: 330 }],
    });
  });

  it('excludes a category already covered by a budget from unbudgeted', async () => {
    const deps = makeDeps({
      budgets: { list: async () => [budgetViewRow({ limit: 300 })] } as unknown as Deps['budgets'], // category "Food"
      transactions: {
        spendByCategoryWindowed: async () => [windowedSpendRow({ baselineTotal: 900 })],
      } as unknown as Deps['transactions'],
      correlations: {
        spendingShifts: async () => [
          {
            category: 'Food',
            categoryNames: null,
            currency: CurrencyCode.enum.BRL,
            current: 300,
            baselineTotal: 900,
          } satisfies SpendingShiftDbRow,
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({ analysis: 'budget_fit', unbudgeted: [] });
  });

  it('excludes a brand-new (zero-baseline) category from unbudgeted — no established pattern yet', async () => {
    const deps = makeDeps({
      budgets: { list: async () => [] } as unknown as Deps['budgets'],
      transactions: { spendByCategoryWindowed: async () => [] } as unknown as Deps['transactions'],
      correlations: {
        spendingShifts: async () => [
          {
            category: 'Brand New',
            categoryNames: null,
            currency: CurrencyCode.enum.BRL,
            current: 500,
            baselineTotal: 0,
          } satisfies SpendingShiftDbRow,
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).toMatchObject({ analysis: 'budget_fit', unbudgeted: [] });
  });

  it('omitted displayCurrency: no converted block, and spendByCategory/currency_rates are never fetched', async () => {
    let committedFetched = false;
    let ratesFetched = false;
    const deps = makeDeps({
      budgets: { list: async () => [budgetViewRow({ limit: 200 })] } as unknown as Deps['budgets'],
      transactions: {
        spendByCategoryWindowed: async () => [windowedSpendRow({ baselineTotal: 300 })],
        spendByCategory: async () => ((committedFetched = true), []),
      } as unknown as Deps['transactions'],
      correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
      currencyRates: { list: async () => ((ratesFetched = true), []) } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, budgetFitInput());
    expect(result._unsafeUnwrap()).not.toHaveProperty('converted');
    expect(committedFetched).toBe(false);
    expect(ratesFetched).toBe(false);
  });

  it(
    'provided displayCurrency: converts committed (effective + pending) spend matched to budgets, ' +
      'the same measure get_budget_status uses — not windowedSpend',
    async () => {
      const committedSpendRow: CategorySpend = {
        currency: CurrencyCode.enum.BRL,
        categoryId: 'cat-food',
        subCategoryId: null,
        effective: 150,
        pending: 50,
      };
      const deps = makeDeps({
        budgets: { list: async () => [budgetViewRow({ limit: 500 })] } as unknown as Deps['budgets'],
        transactions: {
          // windowedSpend intentionally differs from committedSpend — the converted total must come
          // from the latter (spendByCategory), not be re-derived from the former.
          spendByCategoryWindowed: async () => [windowedSpendRow({ baselineTotal: 900 })],
          spendByCategory: async () => [committedSpendRow],
        } as unknown as Deps['transactions'],
        correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
        currencyRates: { list: async () => [usdBrlRate()] } as unknown as Deps['currencyRates'],
      });

      const result = await findCorrelations(deps, budgetFitInput({ displayCurrency: CurrencyCode.enum.USD }));
      // (150 + 50) * 0.2 = 40
      expect(result._unsafeUnwrap()).toMatchObject({
        converted: { displayCurrency: 'USD', total: 40, stale: false, excluded: [] },
      });
    },
  );

  it('provided displayCurrency: a currency with no rate is excluded from the total and listed', async () => {
    const deps = makeDeps({
      budgets: {
        list: async () => [budgetViewRow({ currency: CurrencyCode.enum.BTC, limit: 1 })],
      } as unknown as Deps['budgets'],
      transactions: {
        spendByCategoryWindowed: async () => [],
        spendByCategory: async () => [
          {
            currency: CurrencyCode.enum.BTC,
            categoryId: 'cat-food',
            subCategoryId: null,
            effective: 0.1,
            pending: 0,
          } satisfies CategorySpend,
        ],
      } as unknown as Deps['transactions'],
      correlations: { spendingShifts: async () => [] } as unknown as Deps['correlations'],
      currencyRates: { list: async () => [] } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, budgetFitInput({ displayCurrency: CurrencyCode.enum.USD }));
    expect(result._unsafeUnwrap()).toMatchObject({
      converted: { total: 0, excluded: [{ currency: 'BTC', reason: 'no_rate' }] },
    });
  });
});

const merchantConcentrationInput = (overrides: Partial<ResolvedFindCorrelations> = {}): ResolvedFindCorrelations =>
  input({ analysis: FindCorrelationsAnalysis.enum.merchant_concentration, ...overrides });

const merchantRow = (overrides: Partial<MerchantSpendDbRow> = {}): MerchantSpendDbRow => ({
  category: 'Food',
  categoryNames: null,
  currency: CurrencyCode.enum.BRL,
  merchantKey: 'ifood',
  spent: 100,
  ...overrides,
});

describe('findCorrelations — merchant_concentration', () => {
  it('derives the period window from month+year and shapes the repo rows', async () => {
    let calledWith: [string, string, string | null] | undefined;
    const deps = makeDeps({
      correlations: {
        merchantConcentration: async (from: string, to: string, categoryId: string | null) => {
          calledWith = [from, to, categoryId];
          return [merchantRow()];
        },
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, merchantConcentrationInput());

    expect(calledWith).toEqual(['2026-07-01', '2026-08-01', null]);
    expect(result._unsafeUnwrap()).toEqual({
      analysis: 'merchant_concentration',
      month: 7,
      year: 2026,
      categories: [
        {
          category: 'Food',
          currency: 'BRL',
          categoryTotal: 100,
          merchants: [{ merchant: 'ifood', spent: 100, share: 1, cumulativeShare: 1 }],
          othersSpent: 0,
        },
      ],
    });
  });

  it('resolves an optional category filter by name and passes its id to the repo', async () => {
    let calledCategoryId: string | null | undefined;
    const deps = makeDeps({
      correlations: {
        merchantConcentration: async (_from: string, _to: string, categoryId: string | null) => {
          calledCategoryId = categoryId;
          return [];
        },
      } as unknown as Deps['correlations'],
    });

    await findCorrelations(deps, merchantConcentrationInput({ category: 'Food' }));
    expect(calledCategoryId).toBe('cat-food');
  });

  it('reports unknown_category for a filter name that resolves to nothing', async () => {
    const deps = makeDeps();
    const result = await findCorrelations(deps, merchantConcentrationInput({ category: 'Nope' }));
    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'unknown_category', query: 'Nope' });
  });

  it('passes topN through to the shaping logic', async () => {
    const deps = makeDeps({
      correlations: {
        merchantConcentration: async () => [
          merchantRow({ merchantKey: 'a', spent: 300 }),
          merchantRow({ merchantKey: 'b', spent: 200 }),
          merchantRow({ merchantKey: 'c', spent: 100 }),
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, merchantConcentrationInput({ topN: 2 }));
    expect(result._unsafeUnwrap()).toMatchObject({
      categories: [{ merchants: [{ merchant: 'a' }, { merchant: 'b' }], othersSpent: 100 }],
    });
  });

  it('returns an empty categories array for a period with no matching transactions', async () => {
    const deps = makeDeps();
    const result = await findCorrelations(deps, merchantConcentrationInput());
    expect(result._unsafeUnwrap()).toEqual({
      analysis: 'merchant_concentration',
      month: 7,
      year: 2026,
      categories: [],
    });
  });

  it('omitted displayCurrency: no converted block, and currency_rates is never fetched', async () => {
    let ratesFetched = false;
    const deps = makeDeps({
      correlations: { merchantConcentration: async () => [merchantRow()] } as unknown as Deps['correlations'],
      currencyRates: { list: async () => ((ratesFetched = true), []) } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, merchantConcentrationInput());
    expect(result._unsafeUnwrap()).not.toHaveProperty('converted');
    expect(ratesFetched).toBe(false);
  });

  it(
    'provided displayCurrency: converts the per-currency total the concentration is computed over ' +
      "(each currency's categoryTotal summed once, not each merchant line)",
    async () => {
      const deps = makeDeps({
        correlations: {
          merchantConcentration: async () => [
            merchantRow({ category: 'Food', merchantKey: 'a', spent: 60 }),
            merchantRow({ category: 'Food', merchantKey: 'b', spent: 40 }),
            merchantRow({ category: 'Transport', merchantKey: 'c', spent: 25 }),
          ],
        } as unknown as Deps['correlations'],
        currencyRates: { list: async () => [usdBrlRate()] } as unknown as Deps['currencyRates'],
      });

      const result = await findCorrelations(
        deps,
        merchantConcentrationInput({ displayCurrency: CurrencyCode.enum.USD }),
      );
      // (60 + 40 + 25) * 0.2 = 25
      expect(result._unsafeUnwrap()).toMatchObject({
        converted: { displayCurrency: 'USD', total: 25, stale: false, excluded: [] },
      });
    },
  );

  it('provided displayCurrency: a currency with no rate is excluded from the total and listed', async () => {
    const deps = makeDeps({
      correlations: {
        merchantConcentration: async () => [merchantRow({ currency: CurrencyCode.enum.BTC, spent: 0.1 })],
      } as unknown as Deps['correlations'],
      currencyRates: { list: async () => [] } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, merchantConcentrationInput({ displayCurrency: CurrencyCode.enum.USD }));
    expect(result._unsafeUnwrap()).toMatchObject({
      converted: { total: 0, excluded: [{ currency: 'BTC', reason: 'no_rate' }] },
    });
  });
});

const recurringCandidatesInput = (overrides: Partial<ResolvedFindCorrelations> = {}): ResolvedFindCorrelations =>
  input({ analysis: FindCorrelationsAnalysis.enum.recurring_candidates, ...overrides });

const recurringRow = (overrides: Partial<RecurringCandidateDbRow> = {}): RecurringCandidateDbRow => ({
  merchantKey: 'netflix',
  currency: CurrencyCode.enum.BRL,
  category: 'Subscriptions',
  categoryNames: null,
  date: '2026-01-05',
  amount: 39.9,
  onCard: false,
  ...overrides,
});

describe('findCorrelations — recurring_candidates', () => {
  it('derives the lookback window from lookbackMonths ending today, ignoring month/year', async () => {
    let calledWith: [string, string] | undefined;
    const deps = makeDeps({
      correlations: {
        recurringCandidates: async (from: string, today: string) => {
          calledWith = [from, today];
          return [];
        },
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, recurringCandidatesInput({ month: undefined, year: undefined }));

    expect(calledWith).toEqual(['2026-01-01', '2026-07-15']);
    expect(result._unsafeUnwrap()).toEqual({ analysis: 'recurring_candidates', candidates: [] });
  });

  it('does not require month/year at all, unlike the other three analyses', async () => {
    const deps = makeDeps();
    const result = await findCorrelations(deps, recurringCandidatesInput({ month: undefined, year: undefined }));
    expect(result.isOk()).toBe(true);
  });

  it('shapes a qualifying merchant series into a ready-to-confirm candidate', async () => {
    const deps = makeDeps({
      correlations: {
        recurringCandidates: async () => [
          recurringRow({ date: '2026-01-05' }),
          recurringRow({ date: '2026-02-04' }),
          recurringRow({ date: '2026-03-06' }),
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, recurringCandidatesInput());
    expect(result._unsafeUnwrap()).toEqual({
      analysis: 'recurring_candidates',
      candidates: [
        {
          merchant: 'netflix',
          currency: 'BRL',
          category: 'Subscriptions',
          typicalAmount: 39.9,
          occurrences: 3,
          lastDate: '2026-03-06',
          suggestedNextDue: '2026-04-06',
          chargedToCard: false,
        },
      ],
    });
  });

  it('passes minOccurrences through to the shaping logic', async () => {
    const deps = makeDeps({
      correlations: {
        recurringCandidates: async () => [
          recurringRow({ merchantKey: 'gym', date: '2026-01-05', amount: 100 }),
          recurringRow({ merchantKey: 'gym', date: '2026-02-04', amount: 100 }),
        ],
      } as unknown as Deps['correlations'],
    });

    const belowThreshold = await findCorrelations(deps, recurringCandidatesInput({ minOccurrences: 3 }));
    expect(belowThreshold._unsafeUnwrap()).toMatchObject({ candidates: [] });

    const atThreshold = await findCorrelations(deps, recurringCandidatesInput({ minOccurrences: 2 }));
    expect(atThreshold._unsafeUnwrap()).toMatchObject({ candidates: [{ merchant: 'gym' }] });
  });

  it('resolves locale once and localizes category names through it', async () => {
    const deps = makeDeps({
      locale: async () => Locale.enum.pt,
      correlations: {
        recurringCandidates: async () => [
          recurringRow({ category: 'Food', categoryNames: { pt: 'Alimentação' }, date: '2026-01-05' }),
          recurringRow({ category: 'Food', categoryNames: { pt: 'Alimentação' }, date: '2026-02-04' }),
          recurringRow({ category: 'Food', categoryNames: { pt: 'Alimentação' }, date: '2026-03-06' }),
        ],
      } as unknown as Deps['correlations'],
    });

    const result = await findCorrelations(deps, recurringCandidatesInput());
    expect(result._unsafeUnwrap()).toMatchObject({ candidates: [{ category: 'Alimentação' }] });
  });

  it('returns an empty candidates array when nothing qualifies', async () => {
    const deps = makeDeps();
    const result = await findCorrelations(deps, recurringCandidatesInput());
    expect(result._unsafeUnwrap()).toEqual({ analysis: 'recurring_candidates', candidates: [] });
  });

  it('displayCurrency is a no-op: no converted block, and currency_rates is never fetched', async () => {
    let ratesFetched = false;
    const deps = makeDeps({
      correlations: {
        recurringCandidates: async () => [
          recurringRow({ date: '2026-01-05' }),
          recurringRow({ date: '2026-02-04' }),
          recurringRow({ date: '2026-03-06' }),
        ],
      } as unknown as Deps['correlations'],
      currencyRates: { list: async () => ((ratesFetched = true), []) } as unknown as Deps['currencyRates'],
    });

    const result = await findCorrelations(deps, recurringCandidatesInput({ displayCurrency: CurrencyCode.enum.USD }));
    expect(result._unsafeUnwrap()).not.toHaveProperty('converted');
    expect(ratesFetched).toBe(false);
  });
});
