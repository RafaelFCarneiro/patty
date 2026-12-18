import { describe, expect, it, vi } from 'vitest';
import {
  deleteDashboard,
  getDashboard,
  getFrame,
  listDashboards,
  renameDashboard,
  saveDashboard,
} from '../../../src/controllers/dashboards.js';
import type { Deps } from '../../../src/controllers/deps.js';
import { getPreferences } from '../../../src/controllers/settings.js';
import { localeToBaseCurrency } from '../../../src/logic/locale.js';
import {
  DASHBOARD_ENTITY_TAG,
  DashboardSource,
  type Dashboard,
  type DashboardEntity,
  type DashboardListItem,
} from '../../../src/models/dashboard.js';
import { SHARED_DEFAULT_READ_ONLY_MESSAGE } from '../../../src/models/tenancy.js';
import { PersistOp } from '@rfc0/effect-runner';
import { confirmedDelete, testConfirmations } from '../fixtures/confirmations.js';

const FIXED_CLOCK = new Date('2026-07-02T12:00:00.000Z');

const makeDeps = (overrides?: Partial<Deps['dashboards']>): Deps => ({
  confirmations: testConfirmations(),
  dashboards: {
    findRefByName: vi.fn(async () => null),
    findByName: vi.fn(async () => null),
    isDefault: vi.fn(async () => false),
    get: vi.fn(async () => null),
    list: vi.fn(async (): Promise<DashboardListItem[]> => []),
    ...overrides,
  },
  accounts: {} as Deps['accounts'],
  bills: {} as Deps['bills'],
  budgets: {} as Deps['budgets'],
  categories: {} as Deps['categories'],
  subCategories: {} as Deps['subCategories'],
  correlations: {} as Deps['correlations'],
  creditCards: {} as Deps['creditCards'],
  currencies: {} as Deps['currencies'],
  currencyRates: {} as Deps['currencyRates'],
  health: {} as Deps['health'],
  instance: {} as Deps['instance'],
  merchants: {} as Deps['merchants'],
  recurring: {} as Deps['recurring'],
  settings: {} as Deps['settings'],
  tags: {} as Deps['tags'],
  transactions: {} as Deps['transactions'],
  assets: {} as Deps['assets'],
  assetPrices: {} as Deps['assetPrices'],
  investments: {} as Deps['investments'],
  clock: () => FIXED_CLOCK,
  newId: () => 'test-id',
  locale: async () => 'en',
  rateStaleness: { fiatHours: 24, cryptoHours: 1 },
  priceStaleness: { marketHours: 72, manualDays: 31 },
});

describe('saveDashboard', () => {
  it('emits an insert minting an id and returns the saved dashboard when absent', async () => {
    const deps = makeDeps();
    const result = await saveDashboard(deps, 'overview', '<section></section>');
    const outcome = result._unsafeUnwrap();
    const dashboard: Dashboard = {
      name: 'overview',
      html: '<section></section>',
      updatedAt: FIXED_CLOCK.toISOString(),
      source: DashboardSource.enum.inline,
    };
    expect(outcome.response).toEqual(dashboard);
    expect(outcome.persist).toEqual([
      {
        op: PersistOp.enum.insert,
        entity: DASHBOARD_ENTITY_TAG,
        model: { ...dashboard, id: 'test-id', path: null, shared: false },
      },
    ]);
  });

  it('emits a version-guarded update carrying the existing id and overwrites by name when present', async () => {
    const deps = makeDeps({ findRefByName: vi.fn(async () => ({ id: 'existing-id', version: 4 })) });
    const result = await saveDashboard(deps, 'overview', '<section>new</section>');
    const outcome = result._unsafeUnwrap();
    const dashboard: Dashboard = {
      name: 'overview',
      html: '<section>new</section>',
      updatedAt: FIXED_CLOCK.toISOString(),
      source: DashboardSource.enum.inline,
    };
    expect(outcome.response).toEqual(dashboard);
    expect(outcome.persist).toEqual([
      {
        op: PersistOp.enum.update,
        entity: DASHBOARD_ENTITY_TAG,
        model: { ...dashboard, id: 'existing-id', version: 4, path: null, shared: false },
      },
    ]);
  });

  it('creates the caller’s OWN inline dashboard under a default’s name, leaving the default alone', async () => {
    // findRefByName answers only the caller's own dashboards, so a default of that name is not found: the flow
    // inserts a new inline, path-less row (owned by the caller at apply time), and the default stays as it is.
    const deps = makeDeps({ findRefByName: vi.fn(async () => null), isDefault: vi.fn(async () => true) });
    const result = await saveDashboard(deps, 'overview', '<section>my own overview</section>');
    const outcome = result._unsafeUnwrap();
    expect(outcome.persist).toEqual([
      {
        op: PersistOp.enum.insert,
        entity: DASHBOARD_ENTITY_TAG,
        model: {
          name: 'overview',
          html: '<section>my own overview</section>',
          updatedAt: FIXED_CLOCK.toISOString(),
          source: DashboardSource.enum.inline,
          id: 'test-id',
          path: null,
          shared: false,
        },
      },
    ]);
  });

  it('rejects html carrying a full document root, without reading the repo for a decision', async () => {
    const deps = makeDeps();
    const result = await saveDashboard(deps, 'overview', '<!doctype html><html><body>full page</body></html>');
    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    // The exact wording is covered by findHtmlValidationIssues's own unit tests
    // (test/unit/logic/dashboard.test.ts) — asserting a substring here keeps this test focused on
    // saveDashboard's own behavior (reject + never touch the repo) without duplicating that string.
    expect((error as { issues: string[] }).issues.some((issue) => issue.includes('fragment'))).toBe(true);
    expect(deps.dashboards.findRefByName).not.toHaveBeenCalled();
  });

  it('rejects html with a broken inline <script> without reading the repo for a decision', async () => {
    const deps = makeDeps();
    const html = '<section><script>function( { broken</script></section>';
    const result = await saveDashboard(deps, 'overview', html);
    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    expect((error as { issues: string[] }).issues.some((issue) => issue.includes('syntax error'))).toBe(true);
    expect(deps.dashboards.findRefByName).not.toHaveBeenCalled();
  });
});

describe('deleteDashboard', () => {
  it('returns a version-guarded remove Persistable when the dashboard exists', async () => {
    const deps = makeDeps({ findRefByName: vi.fn(async () => ({ id: 'dash-existing', version: 4 })) });

    const result = await confirmedDelete((input) => deleteDashboard(deps, input), { name: 'overview' });

    expect(result.isOk()).toBe(true);
    const outcome = result._unsafeUnwrap();
    expect(outcome.persist).toEqual([
      { op: PersistOp.enum.check, entity: DASHBOARD_ENTITY_TAG, id: 'dash-existing', version: 4 },
      { op: PersistOp.enum.delete, entity: DASHBOARD_ENTITY_TAG, id: 'dash-existing', version: 4 },
    ]);
    expect(outcome.response).toEqual({ deleted: true });
  });

  it('refuses to delete a shared default, with the one read-only message', async () => {
    const deps = makeDeps({ findRefByName: vi.fn(async () => null), isDefault: vi.fn(async () => true) });

    const result = await deleteDashboard(deps, { name: 'overview' });

    expect(result._unsafeUnwrapErr()).toEqual({ code: 'validation', issues: [SHARED_DEFAULT_READ_ONLY_MESSAGE] });
  });

  it('returns deleted:false with an empty batch when the name does not exist (idempotent)', async () => {
    const deps = makeDeps();

    const result = await deleteDashboard(deps, { name: 'missing' });

    expect(result.isOk()).toBe(true);
    const outcome = result._unsafeUnwrap();
    expect(outcome.persist).toEqual([]);
    expect(outcome.response).toEqual({ deleted: false });
  });
});

describe('renameDashboard', () => {
  const existingEntity = (overrides: Partial<DashboardEntity> = {}): DashboardEntity => ({
    id: 'dash-existing',
    name: 'overview',
    html: '<html>mine</html>',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 3,
    source: DashboardSource.enum.inline,
    path: null,
    shared: false,
    ...overrides,
  });

  it('emits a version-guarded update preserving id/html and returns the renamed dashboard', async () => {
    const deps = makeDeps({ findByName: vi.fn(async () => existingEntity()) });

    const result = await renameDashboard(deps, 'overview', 'renamed');

    expect(result.isOk()).toBe(true);
    const outcome = result._unsafeUnwrap();
    const dashboard: Dashboard = {
      name: 'renamed',
      html: '<html>mine</html>',
      updatedAt: FIXED_CLOCK.toISOString(),
      source: DashboardSource.enum.inline,
    };
    expect(outcome.response).toEqual(dashboard);
    expect(outcome.persist).toEqual([
      {
        op: PersistOp.enum.update,
        entity: DASHBOARD_ENTITY_TAG,
        model: { ...dashboard, id: 'dash-existing', version: 3, path: null, shared: false },
      },
    ]);
  });

  it('refuses to rename a shared default, with the one read-only message', async () => {
    const fileEntity = existingEntity({ source: DashboardSource.enum.file, path: 'overview.html', shared: true });
    const deps = makeDeps({ findByName: vi.fn(async () => fileEntity) });

    const result = await renameDashboard(deps, 'overview', 'overview2');

    expect(result._unsafeUnwrapErr()).toEqual({ code: 'validation', issues: [SHARED_DEFAULT_READ_ONLY_MESSAGE] });
  });

  it('returns unknown_dashboard when the current name does not exist', async () => {
    const deps = makeDeps({ findByName: vi.fn(async () => null) });

    const result = await renameDashboard(deps, 'missing', 'renamed');

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toEqual({ code: 'unknown_dashboard', query: 'missing', candidates: [] });
    expect(deps.dashboards.findRefByName).not.toHaveBeenCalled();
  });

  it('returns duplicate_name when newName is already taken, without touching the repo for a write', async () => {
    const deps = makeDeps({
      findByName: vi.fn(async () => existingEntity()),
      findRefByName: vi.fn(async () => ({ id: 'other-dash', version: 0 })),
    });

    const result = await renameDashboard(deps, 'overview', 'taken');

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toEqual({ code: 'duplicate_name', entity: 'dashboard', name: 'taken' });
  });

  it('is a no-op when newName is the current name, skipping the duplicate-name check entirely', async () => {
    const deps = makeDeps({ findByName: vi.fn(async () => existingEntity()) });

    const result = await renameDashboard(deps, 'overview', 'overview');

    expect(result.isOk()).toBe(true);
    const outcome = result._unsafeUnwrap();
    expect(outcome.persist).toEqual([]);
    expect(outcome.response).toEqual({
      name: 'overview',
      html: '<html>mine</html>',
      updatedAt: '2026-01-01T00:00:00.000Z',
      source: DashboardSource.enum.inline,
    });
    expect(deps.dashboards.findRefByName).not.toHaveBeenCalled();
  });
});

describe('listDashboards', () => {
  it('delegates to the repo', async () => {
    const items: DashboardListItem[] = [
      { name: 'overview', updatedAt: FIXED_CLOCK.toISOString(), source: DashboardSource.enum.file },
    ];
    const deps = makeDeps({ list: vi.fn(async () => items) });
    expect(await listDashboards(deps)).toEqual(items);
  });
});

describe('getDashboard', () => {
  it('returns the dashboard when found', async () => {
    const dashboard: Dashboard = {
      name: 'overview',
      html: '<html></html>',
      updatedAt: FIXED_CLOCK.toISOString(),
      source: DashboardSource.enum.inline,
    };
    const deps = makeDeps({ get: vi.fn(async () => dashboard) });
    const result = await getDashboard(deps, 'overview');
    expect(result._unsafeUnwrap()).toEqual(dashboard);
  });

  it('returns unknown_dashboard when absent', async () => {
    const deps = makeDeps({ get: vi.fn(async () => null) });
    const result = await getDashboard(deps, 'missing');
    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toEqual({ code: 'unknown_dashboard', query: 'missing', candidates: [] });
  });
});

describe('getFrame', () => {
  const inline: DashboardEntity = {
    id: 'd1',
    name: 'overview',
    html: '<section>mine</section>',
    updatedAt: FIXED_CLOCK.toISOString(),
    source: DashboardSource.enum.inline,
    path: null,
    shared: false,
    version: 1,
  } as DashboardEntity;
  const withFrameDeps = (get: Deps['dashboards']['get']) => {
    const deps = makeDeps({ get });
    deps.currencies = {
      list: async () => [{ code: 'BRL', symbol: 'R$', name: 'Real', decimals: 2 }],
    } as unknown as Deps['currencies'];
    deps.settings = { getLocale: async () => null } as unknown as Deps['settings'];
    return deps;
  };

  it('returns the html and settings only, never records, for an inline dashboard', async () => {
    const deps = withFrameDeps(vi.fn(async () => inline));
    const frame = (await getFrame(deps, 'overview'))._unsafeUnwrap();
    expect(frame.html).toBe(inline.html);
    expect(frame.init).toMatchObject({
      dashboard: 'overview',
      locale: 'en',
      currencies: [{ code: 'BRL', symbol: 'R$', decimals: 2 }],
    });
    expect(Object.keys(frame.init).sort()).toEqual(
      ['baseCurrency', 'currencies', 'dashboard', 'locale', 'protocol', 'theme'].sort(),
    );
  });

  it('carries the locale the shell speaks (deps.locale), not the stored one, and the base currency', async () => {
    const deps = withFrameDeps(vi.fn(async () => inline));
    deps.locale = async () => 'es';
    deps.settings = {
      getLocale: async () => ({ locale: 'pt', localeSource: 'user', baseCurrency: 'EUR' }),
    } as unknown as Deps['settings'];
    const { init } = (await getFrame(deps, 'overview'))._unsafeUnwrap();
    expect(init).toMatchObject({ locale: 'es', baseCurrency: 'EUR' });
  });

  it('takes the locale from the resolver, the base currency from the stored preferences', async () => {
    const deps = withFrameDeps(vi.fn(async () => inline));
    deps.locale = async () => 'es';
    deps.settings = {
      getLocale: async () => ({ locale: 'pt', localeSource: 'explicit', baseCurrency: null }),
    } as unknown as Deps['settings'];
    const { init } = (await getFrame(deps, 'overview'))._unsafeUnwrap();
    expect(init.locale).toBe('es');
    expect(init.baseCurrency).toBe((await getPreferences(deps)).baseCurrency);
    expect(init.baseCurrency).toBe(localeToBaseCurrency('pt'));
    expect(init.baseCurrency).not.toBe(localeToBaseCurrency('es'));
  });

  it('carries a stored pt/EUR preference when the shell speaks the same', async () => {
    const deps = withFrameDeps(vi.fn(async () => inline));
    deps.locale = async () => 'pt';
    deps.settings = {
      getLocale: async () => ({ locale: 'pt', localeSource: 'user', baseCurrency: 'EUR' }),
    } as unknown as Deps['settings'];
    const { init } = (await getFrame(deps, 'overview'))._unsafeUnwrap();
    expect(init).toMatchObject({ locale: 'pt', baseCurrency: 'EUR' });
  });

  it('is not found for a bundled (file) dashboard', async () => {
    const file = { ...inline, source: DashboardSource.enum.file } as DashboardEntity;
    const result = await getFrame(withFrameDeps(vi.fn(async () => file)), 'overview');
    expect(result._unsafeUnwrapErr()).toEqual({ code: 'unknown_dashboard', query: 'overview', candidates: [] });
  });

  it('is not found for an unknown name', async () => {
    const result = await getFrame(withFrameDeps(vi.fn(async () => null)), 'nope');
    expect(result._unsafeUnwrapErr()).toEqual({ code: 'unknown_dashboard', query: 'nope', candidates: [] });
  });
});
