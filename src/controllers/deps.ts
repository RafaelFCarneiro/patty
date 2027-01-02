import type { Result, ResultAsync } from 'neverthrow';
import type { AppError } from '../common/errors.js';
import type { FlowOutcome } from '@rfc0/effect-runner';
import type { UserEntity } from '../models/auth/owner.js';
import type { Principal } from '../models/auth/principal.js';
import type { SetupOpenOutcome } from '../models/auth/setup-launch.js';
import type { Presentation, SignInConfig, SignInObservation, SignInState } from '../models/auth/sign-in-flow.js';
import type {
  ClientConfigFailure,
  ConfigRoute,
  LeftoverFinding,
  PluginInstall,
  RemovalResult,
} from '../models/client-config.js';
import type { KeychainFailure } from '../models/auth/sign-in.js';
import type { ConfirmationClaims, OpenedConfirmation } from '../models/deletion.js';
import type { Locale } from '../models/locale.js';
import type {
  ServiceManifest,
  ServiceObservation,
  ServicePlatform,
  ServiceRuntimeState,
  ServiceUpdateCheck,
  ManifestRead,
  ServiceUnitFile,
  UnitPlaces,
} from '../models/service.js';
import type { WebPageCause } from '../models/web-page.js';
import type { AccountsRepo } from '../diplomat/db/repos/accounts.js';
import type { AssetPricesRepo } from '../diplomat/db/repos/asset-prices.js';
import type { AssetsRepo } from '../diplomat/db/repos/assets.js';
import type { BillsRepo } from '../diplomat/db/repos/bills.js';
import type { BudgetsRepo } from '../diplomat/db/repos/budgets.js';
import type { CategoriesRepo } from '../diplomat/db/repos/categories.js';
import type { SubCategoriesRepo } from '../diplomat/db/repos/sub-categories.js';
import type { CorrelationsRepo } from '../diplomat/db/repos/correlations.js';
import type { CreditCardsRepo } from '../diplomat/db/repos/credit-cards.js';
import type { CurrenciesRepo } from '../diplomat/db/repos/currencies.js';
import type { CurrencyRatesRepo } from '../diplomat/db/repos/currency-rates.js';
import type { DashboardsRepo } from '../diplomat/db/repos/dashboards.js';
import type { HealthRepo } from '../diplomat/db/repos/health.js';
import type { HistoryRepo } from '../diplomat/db/repos/history.js';
import type { InstanceKind } from '../models/instance.js';
import type { InstanceRepo } from '../diplomat/db/repos/instance.js';
import type { InvestmentsRepo } from '../diplomat/db/repos/investments.js';
import type { MerchantsRepo } from '../diplomat/db/repos/merchants.js';
import type { RecurringRepo } from '../diplomat/db/repos/recurring.js';
import type { SettingsRepo } from '../diplomat/db/repos/settings.js';
import type { TagsRepo } from '../diplomat/db/repos/tags.js';
import type { AccessTokensRepo } from '../diplomat/db/repos/access-tokens.js';
import type { ClientGrantsRepo } from '../diplomat/db/repos/client-grants.js';
import type { InstanceSettingsRepo } from '../diplomat/db/repos/instance-settings.js';
import type { InvitesRepo } from '../diplomat/db/repos/invites.js';
import type { SessionsRepo } from '../diplomat/db/repos/sessions.js';
import type { SetupCodesRepo } from '../diplomat/db/repos/setup-codes.js';
import type { TransactionsRepo } from '../diplomat/db/repos/transactions.js';
import type { UsersRepo } from '../diplomat/db/repos/users.js';
import type { PriceStalenessThresholds } from '../models/investment/asset.js';
import type { StalenessThresholds } from '../models/currency-rate.js';

/** Signs and reads delete confirmations for the caller these deps serve, with the instance's key, which never leaves
 *  the shell: a value signed for one caller opens as not signed for another. */
export type DeleteConfirmations = {
  seal: (claims: ConfirmationClaims) => Promise<string>;
  open: (value: string) => Promise<OpenedConfirmation>;
};

export type Deps = {
  accounts: AccountsRepo;
  assetPrices: AssetPricesRepo;
  assets: AssetsRepo;
  bills: BillsRepo;
  budgets: BudgetsRepo;
  categories: CategoriesRepo;
  subCategories: SubCategoriesRepo;
  correlations: CorrelationsRepo;
  creditCards: CreditCardsRepo;
  currencies: CurrenciesRepo;
  currencyRates: CurrencyRatesRepo;
  dashboards: DashboardsRepo;
  health: HealthRepo;
  history: HistoryRepo;
  instance: InstanceRepo;
  investments: InvestmentsRepo;
  merchants: MerchantsRepo;
  recurring: RecurringRepo;
  settings: SettingsRepo;
  tags: TagsRepo;
  transactions: TransactionsRepo;
  clock: () => Date;
  newId: () => string;
  locale: () => Promise<Locale>;
  confirmations: DeleteConfirmations;
  rateStaleness: StalenessThresholds;
  priceStaleness: PriceStalenessThresholds;
};

export type AuthSecrets = {
  hashPassword: (password: string) => Promise<string>;
  verifyPassword: (hash: string, password: string) => Promise<boolean>;
  randomToken: () => string;
  randomAccessToken: () => string;
  randomSetupCode: () => string;
  randomUserCode: () => string;
  randomInviteCode: () => string;
  randomDeviceCode: () => string;
  hashSecret: (secret: string) => string;
  dummyPasswordHash: string;
};

/** What re-asking a password needs of the secrets: the check, and the dummy hash that makes an absent user cost
 *  the same as a wrong password. */
export type StepUpSecrets = Pick<AuthSecrets, 'verifyPassword' | 'dummyPasswordHash'>;

export type StepUpDeps = { secrets: StepUpSecrets };

export type HistoryClearingDeps = Pick<AuthDeps, 'users' | 'sessions' | 'secrets' | 'clock'>;

export type EmailPageDeps = Pick<AuthDeps, 'users'> & Pick<Deps, 'locale'>;

/** What authorizing a key export needs: the users of a database as it is (unmigrated) and the password check. */
export type KeyExportDeps = StepUpDeps & {
  users: () => Promise<Result<UserEntity[], string>>;
};

export type SignInStore = {
  load: () => ResultAsync<string | null, KeychainFailure>;
  save: (token: string) => Promise<boolean>;
  clear: () => Promise<void>;
};

export type SignInServer = { origin: string; close: () => Promise<void> };

/** The OS side of opening the owner-setup page: a private launcher file holding the page's address, opened
 *  with the OS opener given only the file's path. `open` answers whether the opener started. */
export type BrowserLauncher = {
  canOpen: boolean;
  open: (pageUrl: string) => Promise<boolean>;
  discard: () => Promise<void>;
  removeStale: (now: Date) => Promise<void>;
};

/** What the sign-in protocol asks of the setup page: open it for a pending request, or let it go. */
export type SetupPage = {
  open: (origin: string, userCode: string) => Promise<SetupOpenOutcome>;
  discard: () => Promise<void>;
};

export type ProcessSetupPage = SetupPage & {
  /** Whether a page this process opened still holds a code that works: issuing another would kill it. */
  hasLiveCode: () => Promise<boolean>;
};

export type ClientSetupReport = {
  warnings: readonly string[];
  lines: readonly string[];
};

export type ClientSetupResult = Result<ClientSetupReport, ClientConfigFailure>;

export type ClientConfig = {
  /** The client's argument to `setup`, as the commands it prints spell it. */
  name: string;
  label: string;
  run: (profile: string) => ClientSetupResult;
  addDemo: (databasePath: string) => ClientSetupResult;
  removeDemo: () => ClientSetupResult;
  skills?: {
    install: () => ClientSetupResult;
    remove: () => RemovalResult;
  };
  /** Present for a client that installs PATTY as a plugin: `run` is then only the `--config` path. */
  plugin?: ClientPlugin;
};

/** A look never fails: what cannot be read is not reported. A removal fails as the config write does. */
export type ClientPlugin = {
  install: PluginInstall;
  configRoute: ConfigRoute;
  findLeftovers: () => readonly LeftoverFinding[];
  removeLeftovers: () => RemovalResult;
};

export type ClientConfigs = {
  find: (tool: string) => ClientConfig | undefined;
};

export type SignInHooks = {
  present: (presentation: Presentation) => void;
  wait: (ms: number) => Promise<void>;
  progress: (state: SignInState) => void;
};

export type SignInInterpreter = {
  drive: (
    state: SignInState,
    observation: SignInObservation,
    config: SignInConfig,
    hooks: SignInHooks,
  ) => Promise<SignInState>;
  release: () => Promise<void>;
};

export type AuthDeps = {
  users: UsersRepo;
  sessions: SessionsRepo;
  accessTokens: AccessTokensRepo;
  clientGrants: ClientGrantsRepo;
  invites: InvitesRepo;
  instanceSettings: InstanceSettingsRepo;
  setupCodes: SetupCodesRepo;
  clock: () => Date;
  newId: () => string;
  secrets: AuthSecrets;
};

export type RunEffects = <T>(flow: () => ResultAsync<FlowOutcome<T>, AppError>) => ResultAsync<T, AppError>;

export type RunEffectsSequence = <I, T>(
  items: readonly I[],
  flowFor: (item: I) => () => ResultAsync<FlowOutcome<T>, AppError>,
) => Promise<Result<T, AppError>[]>;

export type Scoped = {
  deps: Deps;
  runEffects: RunEffects;
  runEffectsSequence: RunEffectsSequence;
  resetLocale: () => void;
};

export type Tenancy = {
  /** What the database says it is — instance-wide, so no principal is needed to ask. */
  instanceKind: () => Promise<InstanceKind>;
  /** The language a demo database speaks (its owner's locale) — read only when the database is a demo. */
  instanceLocale: () => Promise<Locale>;
  /** Whether the owner login exists — instance-wide, like the kind, so no principal is needed to ask. */
  ownerClaimed: () => Promise<boolean>;
  /** What this computer's background service looks like, beside the database it serves. */
  service: () => Promise<ServiceObservation>;
  webPage: () => WebPageCause;
  depsFor: (principal: Principal) => Deps;
  runEffectsFor: (principal: Principal) => RunEffects;
  runEffectsSequenceFor: (principal: Principal) => RunEffectsSequence;
  resetLocaleFor: (principal: Principal) => void;
};

export const scopedFor = (tenancy: Tenancy, principal: Principal): Scoped => ({
  deps: tenancy.depsFor(principal),
  runEffects: tenancy.runEffectsFor(principal),
  runEffectsSequence: tenancy.runEffectsSequenceFor(principal),
  resetLocale: () => tenancy.resetLocaleFor(principal),
});

/** The OS side of the background service: one adapter per platform, so no flow names a tool like
 *  launchctl, systemctl or schtasks. `install` writes and registers the unit without starting it. */
export type ServiceHost = {
  platform: ServicePlatform;
  install: (unit: ServiceUnitFile) => Promise<Result<void, string>>;
  start: () => Promise<Result<void, string>>;
  stop: () => Promise<Result<void, string>>;
  /** Unregisters the unit and deletes its file, found by its path alone (a manifest may be unreadable). */
  remove: (unitPath: string) => Promise<Result<void, string>>;
  status: () => Promise<ServiceRuntimeState>;
  /** systemd only: keep the person's units running while they are logged out. */
  enableLinger: () => Promise<Result<void, string>>;
};

/** The service's files under PATTY's data folder: its manifest, its log and the places its unit belongs. */
export type ServiceStore = {
  /** Never throws: a manifest that cannot be read or decoded is `unreadable`. */
  readManifest: () => Promise<ManifestRead>;
  writeManifest: (manifest: ServiceManifest) => Promise<void>;
  removeManifest: () => Promise<void>;
  /** The version a service that started older than its database left while it waits; undefined when none waits. */
  readWaiting: () => Promise<string | undefined>;
  writeWaiting: (version: string) => Promise<void>;
  removeWaiting: () => Promise<void>;
  places: UnitPlaces;
  logFile: string;
};

/** What the service flows read from this install, beside the two ports. */
export type ServiceDeps = {
  host: ServiceHost;
  store: ServiceStore;
  version: string;
  /** This Node, which the unit runs, and the npx that came with it: null when none sits beside it. */
  nodePath: string;
  npxCli: string | null;
  /** The person's choice from the environment; unset, the platform decides. */
  updateCheck: ServiceUpdateCheck | undefined;
  port: number;
  dbPath: string;
  /** Read with the key file the install names, when it names one: the service will open the database with it. */
  ownerClaimed: (keyFile: string | undefined) => Promise<boolean>;
  /** Whether the service, which starts without this process's environment, would find the key in the keychain. */
  keychainHoldsKey: () => Promise<boolean>;
  /** Opens the database with the key in this file; the error says why it did not, never carries the key. */
  proveKeyFile: (path: string) => Promise<Result<void, string>>;
  /** The version the running service reports on its own loopback port; undefined when it does not answer. */
  runningVersion: (manifest: ServiceManifest) => Promise<string | undefined>;
};
