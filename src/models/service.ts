import { z } from 'zod';
import { LOG_PREFIX, NPX_COMMAND, PRODUCT_NAME } from './package.js';
import { isHttpsPublicOrigin, ListenPort } from './proxy-listener.js';

export const PUBLIC_URL_FLAG = 'public-url';
export const SERVICE_COMMAND = `${NPX_COMMAND} service`;
export const SERVICE_INSTALL_COMMAND = `${SERVICE_COMMAND} install --${PUBLIC_URL_FLAG} <https://…>`;
/** The way back for a service that is installed but not running, or whose manifest cannot be read. */
export const SERVICE_REINSTALL_STEP = `run \`${SERVICE_COMMAND} remove\`, then \`${SERVICE_INSTALL_COMMAND}\` again`;

/** The OS facility that runs the background service: a launchd LaunchAgent, a systemd user unit, a logon task. */
export const ServicePlatform = z.enum(['launchd', 'systemd', 'task']);
export type ServicePlatform = z.infer<typeof ServicePlatform>;

/** Set in the service's own environment, naming its platform: the process knows it runs as the service. */
export const SERVICE_ENV_VAR = 'PATTY_SERVICE';

/** The proxy listener's port when `service install` is given none: beside the main port (51737) and the demo's
 *  (51738), so a demo can run while the service does. */
export const DEFAULT_SERVICE_PROXY_PORT = 51739;

/** How long the service waits before trying the main port again while a stdio sidecar holds it. */
export const SERVICE_MAIN_PORT_RETRY_MS = 5000;
const MS_PER_SECOND = 1000;

/** How long a stop waits for the process to exit, since launchd and the Task report a stop before it is. */
export const SERVICE_STOP_WAIT_MS = 30_000;
export const SERVICE_STOP_POLL_MS = 250;

/** The name each platform registers the service under. */
export const SERVICE_UNIT_NAME = {
  [ServicePlatform.enum.launchd]: 'dev.rfc0.patty',
  [ServicePlatform.enum.systemd]: 'patty.service',
  [ServicePlatform.enum.task]: 'PATTY',
} as const satisfies Record<ServicePlatform, string>;

/** The status a service exits with when a newer version should take over: a failure, so every unit restarts it,
 *  and npx then brings npm's latest. EX_TEMPFAIL: nothing is wrong, try again. */
export const SERVICE_RESTART_EXIT_CODE = 75;

/** What a write gets while the service hands over to a newer version: an answer that names no command, so any
 *  client can retry it. */
export const SERVICE_RESTARTING_STATUS = 503;

/** Why a service that started older than its database does not serve, and that it needs nothing from anyone. */
export const SERVICE_WAITING_SENTENCE =
  'Its listeners stay closed until npm publishes a newer version, which it then moves to by itself; nothing to do.';

export const SERVICE_RESTARTING_CODE = 'restarting';
export const SERVICE_RESTARTING_MESSAGE = 'The server is restarting on a newer version; try again in a moment.';

/** How often the running service looks at its database's migrations: a local query, so often. */
export const SERVICE_DATABASE_CHECK_INTERVAL_MS = 60_000;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
/** How often it asks npm for the latest version, the first time a while after it starts (a boot or a restart never
 *  hits the registry at once), each time up to the jitter later (installs never all ask in the same minute). */
export const SERVICE_LATEST_CHECK_INTERVAL_MS = 6 * MS_PER_HOUR;
export const SERVICE_LATEST_FIRST_CHECK_MS = 10 * MS_PER_MINUTE;
export const SERVICE_LATEST_CHECK_JITTER_MS = 5 * MS_PER_MINUTE;
/** How often a service that started older than its database asks npm for a newer version, its listeners closed. */
export const SERVICE_WAITING_CHECK_INTERVAL_MS = 10 * MS_PER_MINUTE;
/** npm answers within this, or the check counts as failed. */
export const SERVICE_LATEST_CHECK_TIMEOUT_MS = 30_000;

/** `off` in the shell that runs `service install` turns the service's npm check off: it then moves to a newer
 *  version only when it restarts. The database check stays on, since it protects the data. Unset, it is on, except
 *  for the Windows task, which does not restart after a restart exit. */
export const SERVICE_UPDATE_CHECK_ENV_VAR = 'PATTY_SERVICE_UPDATE_CHECK';
export const ServiceUpdateCheck = z.enum(['on', 'off']);
export type ServiceUpdateCheck = z.infer<typeof ServiceUpdateCheck>;

/** A released version, or a checkout's, as the running service and npm report it. */
export const ServiceVersion = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

/** What `service install` records for `status` and `remove`: the unit itself names npx, never a version. */
export const ServiceManifestSchema = z
  .object({
    port: ListenPort,
    proxyPort: ListenPort,
    publicUrl: z.string().refine(isHttpsPublicOrigin),
    platform: ServicePlatform,
    unitName: z.string().min(1),
    dbPath: z.string().min(1),
    /** Present only after the person agreed to it: the service then reads the key from this file. */
    keyFile: z.string().min(1).optional(),
  })
  .refine((manifest) => manifest.port !== manifest.proxyPort, { error: 'the proxy port is the main port' });
export type ServiceManifest = z.infer<typeof ServiceManifestSchema>;

/** What `install` is asked for: the address the proxy publishes, its port, and the person's explicit choices. */
export const ServiceInstallRequestSchema = z.object({
  publicUrl: z.string(),
  proxyPort: z.number().int(),
  /** A key file written by `key export`, agreed to with the flag that names it. */
  keyFile: z.string().optional(),
  /** systemd only: keep the service running while the person is logged out. Undefined until they choose. */
  linger: z.boolean().optional(),
});
export type ServiceInstallRequest = z.infer<typeof ServiceInstallRequestSchema>;

/** What `install` decides from before touching anything. */
export type InstallFacts = {
  platform: ServicePlatform;
  manifest: ManifestRead;
  /** The main port the service will own: the proxy listener needs another. */
  mainPort: number;
  /** Whether the service, started without this process's environment, would find the key in the keychain. */
  keychainHoldsKey: boolean;
};

/** How the unit runs the service: this Node running the npx that came with it, both absolute, and whether the
 *  service asks npm for newer versions. */
export type ServiceRunner = { nodePath: string; npxCli: string; updateCheck: ServiceUpdateCheck };

/** What the background service needs from one start of its unit file. */
export type ServiceUnitSpec = Omit<ServiceRunner, 'updateCheck'> & {
  unitName: string;
  workingDirectory: string;
  logFile: string;
  environment: Readonly<Record<string, string>>;
};

/** Where each platform keeps its unit file: the person's own LaunchAgents and systemd user folders; the task's XML,
 *  which the Scheduled Task registration reads once, beside the manifest. */
export type UnitPlaces = { home: string; serviceDirectory: string; user: string };

/** A unit file's contents and where it belongs. */
export type ServiceUnitFile = { path: string; contents: string };

export type ServiceRuntimeState = { running: boolean };

export const ManifestReadKind = z.enum(['absent', 'unreadable', 'found']);
export type ManifestReadKind = z.infer<typeof ManifestReadKind>;

export type ManifestRead =
  | { kind: typeof ManifestReadKind.enum.absent }
  | { kind: typeof ManifestReadKind.enum.unreadable; reason: string }
  | { kind: typeof ManifestReadKind.enum.found; manifest: ServiceManifest };

/** Everything `status` and `check_hosting` decide from. `manifest: null` is an installed service whose manifest
 *  cannot be read; `version` is what the running service reports about itself; `waiting` is a running service that
 *  started older than its database and waits, its listeners closed, for npm to publish a newer version. */
export type ServiceObservation =
  | { installed: false }
  | {
      installed: true;
      manifest: ServiceManifest | null;
      running: boolean;
      version: string | undefined;
      waiting: boolean;
    };

export const ServiceState = z.enum(['not_installed', 'running', 'waiting_for_newer', 'not_running']);
export type ServiceState = z.infer<typeof ServiceState>;

/** What `service install` did: the manifest it recorded and the npm check the unit got. */
export type ServiceInstalled = { manifest: ServiceManifest; updateCheck: ServiceUpdateCheck };

/** What `service status` answers: what was observed, the one state decided from it, and this build's version. */
export type ServiceStatus = { observation: ServiceObservation; state: ServiceState; ownVersion: string };

export const ServiceErrorCode = z.enum([
  'owner_missing',
  'not_installed',
  'already_installed',
  'key_choice_needed',
  'linger_choice_needed',
  'key_file_refused',
  'proxy_port_is_main_port',
  'main_port_invalid',
  'manifest_unreadable',
  'npx_not_found',
  'platform_unsupported',
  'database_in_service_folder',
  'service_failed',
]);
export type ServiceErrorCode = z.infer<typeof ServiceErrorCode>;

export type ServiceError =
  | { code: typeof ServiceErrorCode.enum.owner_missing }
  | { code: typeof ServiceErrorCode.enum.not_installed }
  | { code: typeof ServiceErrorCode.enum.already_installed }
  | { code: typeof ServiceErrorCode.enum.key_choice_needed }
  | { code: typeof ServiceErrorCode.enum.linger_choice_needed }
  | { code: typeof ServiceErrorCode.enum.key_file_refused; reason: string }
  | { code: typeof ServiceErrorCode.enum.proxy_port_is_main_port; port: number }
  | { code: typeof ServiceErrorCode.enum.main_port_invalid; port: number }
  | { code: typeof ServiceErrorCode.enum.manifest_unreadable; reason: string }
  | { code: typeof ServiceErrorCode.enum.npx_not_found; nodePath: string }
  | { code: typeof ServiceErrorCode.enum.platform_unsupported; platform: string }
  | { code: typeof ServiceErrorCode.enum.database_in_service_folder; dbPath: string }
  | { code: typeof ServiceErrorCode.enum.service_failed; reason: string };

export const serviceErrors = {
  ownerMissing: (): ServiceError => ({ code: ServiceErrorCode.enum.owner_missing }),
  notInstalled: (): ServiceError => ({ code: ServiceErrorCode.enum.not_installed }),
  alreadyInstalled: (): ServiceError => ({ code: ServiceErrorCode.enum.already_installed }),
  keyChoiceNeeded: (): ServiceError => ({ code: ServiceErrorCode.enum.key_choice_needed }),
  lingerChoiceNeeded: (): ServiceError => ({ code: ServiceErrorCode.enum.linger_choice_needed }),
  keyFileRefused: (reason: string): ServiceError => ({ code: ServiceErrorCode.enum.key_file_refused, reason }),
  proxyPortIsMainPort: (port: number): ServiceError => ({ code: ServiceErrorCode.enum.proxy_port_is_main_port, port }),
  mainPortInvalid: (port: number): ServiceError => ({ code: ServiceErrorCode.enum.main_port_invalid, port }),
  manifestUnreadable: (reason: string): ServiceError => ({ code: ServiceErrorCode.enum.manifest_unreadable, reason }),
  npxNotFound: (nodePath: string): ServiceError => ({ code: ServiceErrorCode.enum.npx_not_found, nodePath }),
  platformUnsupported: (platform: string): ServiceError => ({
    code: ServiceErrorCode.enum.platform_unsupported,
    platform,
  }),
  databaseInServiceFolder: (dbPath: string): ServiceError => ({
    code: ServiceErrorCode.enum.database_in_service_folder,
    dbPath,
  }),
  failed: (reason: string): ServiceError => ({ code: ServiceErrorCode.enum.service_failed, reason }),
};

const secondsOf = (ms: number): number => ms / MS_PER_SECOND;

export const stillRunningReason = (waitMs: number): string =>
  `the service was still running ${secondsOf(waitMs)}s after it was asked to stop`;

export const serviceMainPortWaitingMessage = (port: number): string =>
  `${LOG_PREFIX} port ${port} is held by another ${PRODUCT_NAME} process; the proxy listener is up, and the main ` +
  `port is tried again every ${secondsOf(SERVICE_MAIN_PORT_RETRY_MS)}s.`;
