import { randomUUID } from 'node:crypto';
import { runEffects, runEffectsSequence, type ChangeBus, type EngineContext } from '@rfc0/effect-runner';
import { AUTH_APPLIERS } from './auth.js';
import { createChangeLog, reportChangeError, type ChangeLog } from './change-log.js';
import type { Config } from '../config.js';
import type { Deps, RunEffects, Tenancy } from '../controllers/deps.js';
import type { Db, Tx } from '../diplomat/db/driver.js';
import { createEngineContext } from '../diplomat/db/engine.js';
import type { EntityApplier } from '../diplomat/db/effects.js';
import { recordingFor } from '../diplomat/db/history/recorder.js';
import { createLocaleResolver } from '../diplomat/db/locale-cache.js';
import { accountApplier, accountsRepo } from '../diplomat/db/repos/accounts.js';
import { assetPriceApplier, assetPricesRepo } from '../diplomat/db/repos/asset-prices.js';
import { assetApplier, assetsRepo } from '../diplomat/db/repos/assets.js';
import { billApplier, billsRepo } from '../diplomat/db/repos/bills.js';
import { budgetApplier, budgetsRepo } from '../diplomat/db/repos/budgets.js';
import { categoriesRepo, categoryApplier } from '../diplomat/db/repos/categories.js';
import { correlationsRepo } from '../diplomat/db/repos/correlations.js';
import { creditCardApplier, creditCardsRepo } from '../diplomat/db/repos/credit-cards.js';
import { currenciesRepo } from '../diplomat/db/repos/currencies.js';
import { currencyRateApplier, currencyRatesRepo } from '../diplomat/db/repos/currency-rates.js';
import { dashboardApplier, dashboardsRepo } from '../diplomat/db/repos/dashboards.js';
import { healthRepo } from '../diplomat/db/repos/health.js';
import { historyClearingApplier, historyRepo } from '../diplomat/db/repos/history.js';
import { instanceRepo } from '../diplomat/db/repos/instance.js';
import { confirmationKeyOn } from '../diplomat/db/repos/instance-settings.js';
import * as confirmations from '../diplomat/auth/confirmations.js';
import { investmentEventApplier, investmentsRepo } from '../diplomat/db/repos/investments.js';
import { merchantApplier, merchantCategoryApplier, merchantsRepo } from '../diplomat/db/repos/merchants.js';
import { recurringRepo, recurringRuleApplier } from '../diplomat/db/repos/recurring.js';
import { settingsRepo, userSettingsApplier } from '../diplomat/db/repos/settings.js';
import { sessionApplier } from '../diplomat/db/repos/sessions.js';
import { userApplier, usersRepo } from '../diplomat/db/repos/users.js';
import { isClaimed } from '../logic/auth/owner.js';
import * as historyLogic from '../logic/history.js';
import type { AppError } from '../common/errors.js';
import type { Principal } from '../models/auth/principal.js';
import { HISTORY_CLEARING_ENTITY_TAG, type DomainEntityTag } from '../models/history.js';
import { SESSION_ENTITY_TAG, USER_ENTITY_TAG } from '../models/auth/entity.js';
import { OWNER_USER_ID } from '../models/auth/owner.js';
import { subCategoriesRepo } from '../diplomat/db/repos/sub-categories.js';
import { tagApplier, tagsRepo } from '../diplomat/db/repos/tags.js';
import { transactionApplier, transactionsRepo } from '../diplomat/db/repos/transactions.js';
import { transactionTagApplier } from '../diplomat/db/repos/transaction-tags.js';
import { ACCOUNT_ENTITY_TAG } from '../models/account.js';
import { ASSET_ENTITY_TAG, ASSET_PRICE_ENTITY_TAG } from '../models/investment/asset.js';
import { BILL_ENTITY_TAG } from '../models/bill.js';
import { BUDGET_ENTITY_TAG } from '../models/budget.js';
import { CATEGORY_ENTITY_TAG } from '../models/category.js';
import { CREDIT_CARD_ENTITY_TAG } from '../models/credit-card.js';
import { CURRENCY_RATE_ENTITY_TAG } from '../models/currency-rate.js';
import { DASHBOARD_ENTITY_TAG } from '../models/dashboard.js';
import { INVESTMENT_EVENT_ENTITY_TAG } from '../models/investment/core.js';
import { USER_SETTINGS_ENTITY_TAG } from '../models/locale.js';
import { MERCHANT_CATEGORY_ENTITY_TAG, MERCHANT_ENTITY_TAG } from '../models/merchant.js';
import { RECURRING_ENTITY_TAG } from '../models/recurring.js';
import { TAG_ENTITY_TAG } from '../models/tag.js';
import { TRANSACTION_ENTITY_TAG } from '../models/transaction.js';
import { TRANSACTION_TAG_ENTITY_TAG } from '../models/transaction-tag.js';
import type { ChangeEvent } from '../models/tenancy.js';
import type { ServiceObservation } from '../models/service.js';
import { WebPageCause } from '../models/web-page.js';

export type Runtime = Tenancy & {
  publicDeps: Pick<Deps, 'health'>;
  authRunEffects: RunEffects;
  changeBus: ChangeBus<ChangeEvent>;
  changeLog: ChangeLog;
  /** Drops every cached language: for a relay that starts late, after other processes may have changed one. */
  resetLocales: () => void;
};

export type RuntimeConfig = Pick<
  Config,
  'PATTY_LOCALE' | 'FIAT_RATE_STALE_HOURS' | 'CRYPTO_RATE_STALE_HOURS' | 'PRICE_STALE_HOURS' | 'MANUAL_PRICE_STALE_DAYS'
>;

const applierRegistryFor = (userId: string): Record<DomainEntityTag, EntityApplier> => ({
  [ACCOUNT_ENTITY_TAG]: accountApplier(userId),
  [TRANSACTION_ENTITY_TAG]: transactionApplier(userId),
  [TRANSACTION_TAG_ENTITY_TAG]: transactionTagApplier(userId),
  [MERCHANT_ENTITY_TAG]: merchantApplier,
  [MERCHANT_CATEGORY_ENTITY_TAG]: merchantCategoryApplier(userId),
  [BILL_ENTITY_TAG]: billApplier(userId),
  [BUDGET_ENTITY_TAG]: budgetApplier(userId),
  [TAG_ENTITY_TAG]: tagApplier(userId),
  [CATEGORY_ENTITY_TAG]: categoryApplier(userId),
  [CREDIT_CARD_ENTITY_TAG]: creditCardApplier(userId),
  [CURRENCY_RATE_ENTITY_TAG]: currencyRateApplier,
  [ASSET_ENTITY_TAG]: assetApplier,
  [ASSET_PRICE_ENTITY_TAG]: assetPriceApplier,
  [INVESTMENT_EVENT_ENTITY_TAG]: investmentEventApplier(userId),
  [RECURRING_ENTITY_TAG]: recurringRuleApplier(userId),
  [DASHBOARD_ENTITY_TAG]: dashboardApplier(userId),
  [USER_SETTINGS_ENTITY_TAG]: userSettingsApplier(userId),
});

export type RuntimeOptions = {
  onChangeError?: (cause: unknown) => void;
  clock?: () => Date;
  /** This computer's background service; a runtime built without one reports none installed. */
  service?: () => Promise<ServiceObservation>;
  /** `false` leaves no change history: sample data is not something a person did. */
  recordHistory?: boolean;
  webPage?: () => WebPageCause;
};

const NO_SERVICE = (): Promise<ServiceObservation> => Promise.resolve({ installed: false });

const NO_WEB_PAGE = (): WebPageCause => WebPageCause.enum.turned_off;

const reportedBy = ({ service = NO_SERVICE, webPage = NO_WEB_PAGE }: RuntimeOptions) => ({ service, webPage });

const reposFor = (db: Db, userId: string) => ({
  accounts: accountsRepo(db, userId),
  bills: billsRepo(db, userId),
  budgets: budgetsRepo(db, userId),
  categories: categoriesRepo(db, userId),
  subCategories: subCategoriesRepo(db, userId),
  correlations: correlationsRepo(db, userId),
  creditCards: creditCardsRepo(db, userId),
  dashboards: dashboardsRepo(db, userId),
  history: historyRepo(db, userId),
  investments: investmentsRepo(db, userId),
  merchants: merchantsRepo(db, userId),
  recurring: recurringRepo(db, userId),
  tags: tagsRepo(db, userId),
  transactions: transactionsRepo(db, userId),
});

const publishOn =
  (changeBus: ChangeBus<ChangeEvent>) =>
  (userId: string | null) =>
  (entities: readonly string[]): void =>
    changeBus.publish({ userId, entities });

type Engine = EngineContext<Tx, AppError>;

const refuseWrite = (): never => {
  throw new Error('this registry only checks the version of identity rows: it never writes them');
};

const checkOnly = (applier: EntityApplier): EntityApplier => ({
  ...applier,
  insert: refuseWrite,
  update: refuseWrite,
  delete: refuseWrite,
});

const engineCallFor = (engineContext: Engine, principal: Principal, clock: (() => Date) | null) => {
  const appliers = applierRegistryFor(principal.userId);
  // Clearing checks the session and the account that asked for it, and leaves no history of its own.
  const clearing = {
    [HISTORY_CLEARING_ENTITY_TAG]: historyClearingApplier(principal.userId),
    [SESSION_ENTITY_TAG]: checkOnly(sessionApplier),
    [USER_ENTITY_TAG]: checkOnly(userApplier),
  };
  if (clock === null) return { context: engineContext, registry: { ...appliers, ...clearing } };
  const recording = recordingFor(historyLogic.actionOf(principal, randomUUID(), clock()), principal.userId);
  return {
    context: { ...engineContext, runner: recording.runner(engineContext.runner) },
    registry: { ...recording.registry(appliers), ...clearing },
  };
};

const runnersOn = (
  engineContext: Engine,
  changeBus: ChangeBus<ChangeEvent>,
  clock: (() => Date) | null,
): Pick<Runtime, 'runEffectsFor' | 'runEffectsSequenceFor' | 'authRunEffects'> => {
  const publishFor = publishOn(changeBus);
  return {
    runEffectsFor: (principal) => (flow) => {
      const { context, registry } = engineCallFor(engineContext, principal, clock);
      return runEffects(context, registry, flow, publishFor(principal.userId));
    },
    runEffectsSequenceFor: (principal) => (items, flowFor) => {
      const { context, registry } = engineCallFor(engineContext, principal, clock);
      return runEffectsSequence(context, registry, items, flowFor, publishFor(principal.userId));
    },
    authRunEffects: (flow) => runEffects(engineContext, AUTH_APPLIERS, flow, publishFor(null)),
  };
};

const dropStaleLocale =
  (localeResolver: ReturnType<typeof createLocaleResolver>) =>
  ({ userId, entities }: ChangeEvent): void => {
    if (userId !== null && entities.includes(USER_SETTINGS_ENTITY_TAG)) localeResolver.resetLocale(userId);
  };

const stalenessOf = (config: RuntimeConfig): Pick<Deps, 'rateStaleness' | 'priceStaleness'> => ({
  rateStaleness: { fiatHours: config.FIAT_RATE_STALE_HOURS, cryptoHours: config.CRYPTO_RATE_STALE_HOURS },
  priceStaleness: { marketHours: config.PRICE_STALE_HOURS, manualDays: config.MANUAL_PRICE_STALE_DAYS },
});

const changeFeedOn = (
  db: Db,
  localeResolver: ReturnType<typeof createLocaleResolver>,
  onChangeError: (cause: unknown) => void,
  clock?: () => Date,
) => {
  const feed = createChangeLog(db, onChangeError, clock);
  // First subscriber, so it runs before any dashboard stream: another process's `set_locale` reaches this one as a
  // relayed event, and the cached language must be gone by the time the refetch it triggers resolves a locale.
  feed.changeBus.subscribe(dropStaleLocale(localeResolver));
  return feed;
};

export const createRuntime = (db: Db, config: RuntimeConfig, options: RuntimeOptions = {}): Runtime => {
  const onChangeError = options.onChangeError ?? reportChangeError;
  const localeResolver = createLocaleResolver(config.PATTY_LOCALE);
  const { changeBus, changeLog } = changeFeedOn(db, localeResolver, onChangeError, options.clock);
  const [health, instance, users] = [healthRepo(db), instanceRepo(db), usersRepo(db)] as const;
  const confirmationKey = confirmationKeyOn(db);
  const clock = options.clock ?? (() => new Date());
  const depsFor: Tenancy['depsFor'] = (principal) => {
    const { userId } = principal;
    const settings = settingsRepo(db, userId);
    return {
      ...reposFor(db, userId),
      currencies: currenciesRepo(db),
      assets: assetsRepo(db),
      assetPrices: assetPricesRepo(db),
      currencyRates: currencyRatesRepo(db),
      health,
      instance,
      settings,
      clock,
      newId: () => randomUUID(),
      locale: () => localeResolver.locale(userId, settings),
      confirmations: confirmations.forCaller(confirmationKey, principal),
      ...stalenessOf(config),
    };
  };

  return {
    publicDeps: { health },
    instanceKind: instance.kind,
    instanceLocale: instance.locale,
    ownerClaimed: async () => isClaimed(await users.findById(OWNER_USER_ID)),
    ...reportedBy(options),
    depsFor,
    ...runnersOn(createEngineContext(db, onChangeError), changeBus, options.recordHistory === false ? null : clock),
    resetLocaleFor: ({ userId }) => localeResolver.resetLocale(userId),
    changeBus,
    changeLog,
    resetLocales: localeResolver.resetAll,
  };
};
