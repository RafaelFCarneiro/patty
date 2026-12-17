import { z } from 'zod';
import { LOG_PREFIX, NPX_COMMAND, PRODUCT_NAME } from './package.js';
import { isHttpsPublicOrigin, ListenPort } from './proxy-listener.js';

export const PUBLIC_URL_FLAG = 'public-url';
export const SERVICE_COMMAND = `${NPX_COMMAND} service`;
export const SERVICE_INSTALL_COMMAND = `${SERVICE_COMMAND} install --${PUBLIC_URL_FLAG} <https://…>`;
/** The one way back from a manifest that cannot be read: nothing can rebuild the unit without it. */
export const SERVICE_REINSTALL_STEP = `run \`${SERVICE_COMMAND} remove\`, then \`${SERVICE_INSTALL_COMMAND}\` again`;

/** The OS facility that runs the background service: a launchd LaunchAgent, a systemd user unit, a logon task. */
export const ServicePlatform = z.enum(['launchd', 'systemd', 'task']);
export type ServicePlatform = z.infer<typeof ServicePlatform>;

/** Set in the service's own environment, naming its platform: the process knows it runs as the service. */
export const SERVICE_ENV_VAR = 'PATTY_SERVICE';

/** The proxy listener's port when `service install` is given none: beside the main port (51737) and the demo's
 *  (51738), so a demo can run while the service does. */
export const DEFAULT_SERVICE_PROXY_PORT = 51739;

/** How long a stdio start waits for another one that is bringing the service up to date (it migrates meanwhile). */
export const SERVICE_LOCK_WAIT_MS = 120_000;
export const SERVICE_LOCK_RETRY_MS = 250;

/** How long the service waits before trying the main port again while a stdio sidecar holds it. */
export const SERVICE_MAIN_PORT_RETRY_MS = 5000;
const MS_PER_SECOND = 1000;

/** How long `stop` waits for the old process to exit before the database is migrated under it. */
export const SERVICE_STOP_WAIT_MS = 30_000;
export const SERVICE_STOP_POLL_MS = 250;

/** The name each platform registers the service under. */
export const SERVICE_UNIT_NAME = {
  [ServicePlatform.enum.launchd]: 'dev.rfc0.patty',
  [ServicePlatform.enum.systemd]: 'patty.service',
  [ServicePlatform.enum.task]: 'PATTY',
} as const satisfies Record<ServicePlatform, string>;

/**
 * The status a service older than its database exits with, chosen per platform so its unit never restarts it:
 * launchd and the Scheduled Task restart only after a failed exit, so a clean one stops them; systemd's
 * `RestartPreventExitStatus` names this code (EX_CONFIG).
 */
export const SERVICE_OUTDATED_EXIT_CODE = {
  [ServicePlatform.enum.launchd]: 0,
  [ServicePlatform.enum.systemd]: 78,
  [ServicePlatform.enum.task]: 0,
} as const satisfies Record<ServicePlatform, number>;

/** A released version, or a checkout's: also a pinned copy's folder name, so never a path. */
export const ServiceVersion = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

/** What `service install` records, beside the pinned copies, so every later command and the service agree. */
export const ServiceManifestSchema = z
  .object({
    version: ServiceVersion,
    /** The absolute Node the service runs with: the one that ran `install`, never a `PATH` lookup. */
    nodePath: z.string().min(1),
    /** The pinned copy's folder, and the entry point inside it. */
    packageDir: z.string().min(1),
    entry: z.string().min(1),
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

/** What to copy into a pinned folder and where the entry point lands there. */
export type PinLayout =
  /** The package carries its own dependencies (a global install, a checkout): copy it whole. */
  | { kind: 'self_contained'; packageRoot: string; entry: string }
  /** Its dependencies sit beside it in a shared `node_modules` (npx's cache): copy that folder. */
  | { kind: 'hoisted'; nodeModules: string; entry: string };

/** What the background service needs from one start of its unit file. */
export type ServiceUnitSpec = {
  unitName: string;
  nodePath: string;
  entry: string;
  workingDirectory: string;
  logFile: string;
  environment: Readonly<Record<string, string>>;
  outdatedExitCode: number;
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
 *  cannot be read. */
export type ServiceObservation =
  | { installed: false }
  | { installed: true; manifest: null; reason: string }
  | {
      installed: true;
      manifest: ServiceManifest;
      running: boolean;
      /** The newest migration the pinned copy ships, and the newest the database has applied. */
      pinnedNewestMigration: number;
      databaseAppliedMigration: number | undefined;
    };

export type ReadableServiceObservation = Extract<ServiceObservation, { manifest: ServiceManifest }>;

export const ServiceState = z.enum([
  'not_installed',
  'manifest_unreadable',
  'current',
  'older_than_database',
  'not_running',
]);
export type ServiceState = z.infer<typeof ServiceState>;
export type InstalledServiceState = Exclude<
  ServiceState,
  typeof ServiceState.enum.not_installed | typeof ServiceState.enum.manifest_unreadable
>;

/** What `service status` answers: what was observed, the one state decided from it, and this build's version. */
export type ServiceStatus = { observation: ServiceObservation; state: ServiceState; ownVersion: string };

export const UpdateStep = z.enum(['restart', 'upgrade']);
export type UpdateStep = z.infer<typeof UpdateStep>;

export type ServiceUpdate = { from: string; to: ServiceManifest; step: UpdateStep };

/** What a stdio start did about the service: nothing (it was current or absent), or brought it up to this version. */
export const FollowOutcome = z.enum(['current', 'followed']);
export type FollowOutcome = z.infer<typeof FollowOutcome>;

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
  'latest_is_older',
  'platform_unsupported',
  'database_in_service_folder',
  'service_failed',
]);
export type ServiceErrorCode = z.infer<typeof ServiceErrorCode>;

export type ServiceError =
  | { code: typeof ServiceErrorCode.enum.owner_missing }
  | { code: typeof ServiceErrorCode.enum.not_installed }
  | { code: typeof ServiceErrorCode.enum.already_installed; version: string }
  | { code: typeof ServiceErrorCode.enum.key_choice_needed }
  | { code: typeof ServiceErrorCode.enum.linger_choice_needed }
  | { code: typeof ServiceErrorCode.enum.key_file_refused; reason: string }
  | { code: typeof ServiceErrorCode.enum.proxy_port_is_main_port; port: number }
  | { code: typeof ServiceErrorCode.enum.main_port_invalid; port: number }
  | { code: typeof ServiceErrorCode.enum.manifest_unreadable; reason: string }
  | { code: typeof ServiceErrorCode.enum.latest_is_older; installed: string; latest: string }
  | { code: typeof ServiceErrorCode.enum.platform_unsupported; platform: string }
  | { code: typeof ServiceErrorCode.enum.database_in_service_folder; dbPath: string }
  | { code: typeof ServiceErrorCode.enum.service_failed; reason: string };

export const serviceErrors = {
  ownerMissing: (): ServiceError => ({ code: ServiceErrorCode.enum.owner_missing }),
  notInstalled: (): ServiceError => ({ code: ServiceErrorCode.enum.not_installed }),
  alreadyInstalled: (version: string): ServiceError => ({ code: ServiceErrorCode.enum.already_installed, version }),
  keyChoiceNeeded: (): ServiceError => ({ code: ServiceErrorCode.enum.key_choice_needed }),
  lingerChoiceNeeded: (): ServiceError => ({ code: ServiceErrorCode.enum.linger_choice_needed }),
  keyFileRefused: (reason: string): ServiceError => ({ code: ServiceErrorCode.enum.key_file_refused, reason }),
  proxyPortIsMainPort: (port: number): ServiceError => ({ code: ServiceErrorCode.enum.proxy_port_is_main_port, port }),
  mainPortInvalid: (port: number): ServiceError => ({ code: ServiceErrorCode.enum.main_port_invalid, port }),
  manifestUnreadable: (reason: string): ServiceError => ({ code: ServiceErrorCode.enum.manifest_unreadable, reason }),
  latestIsOlder: (installed: string, latest: string): ServiceError => ({
    code: ServiceErrorCode.enum.latest_is_older,
    installed,
    latest,
  }),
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

export const npmInstalledOtherReason = (wanted: string, installed: string): string =>
  `npm installed ${installed} when ${wanted} was asked for; nothing was changed`;

export const portStillHeldReason = (port: number, waitMs: number): string =>
  `port ${port} was still in use ${secondsOf(waitMs)}s after the service stopped`;

export const serviceMainPortWaitingMessage = (port: number): string =>
  `${LOG_PREFIX} port ${port} is held by another ${PRODUCT_NAME} process; the proxy listener is up, and the main ` +
  `port is tried again every ${secondsOf(SERVICE_MAIN_PORT_RETRY_MS)}s.`;
