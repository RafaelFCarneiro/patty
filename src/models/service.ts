import { z } from 'zod';
import { LOG_PREFIX, PRODUCT_NAME } from './package.js';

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

/** What `service install` records, beside the pinned copies, so every later command and the service agree. */
export const ServiceManifestSchema = z.object({
  version: z.string().min(1),
  /** The absolute Node the service runs with: the one that ran `install`, never a `PATH` lookup. */
  nodePath: z.string().min(1),
  /** The pinned copy's folder, and the entry point inside it. */
  packageDir: z.string().min(1),
  entry: z.string().min(1),
  port: z.number().int().positive(),
  proxyPort: z.number().int().positive(),
  publicUrl: z.string().min(1),
  platform: ServicePlatform,
  unitName: z.string().min(1),
  dbPath: z.string().min(1),
  /** Present only after the person agreed to it: the service then reads the key from this file. */
  keyFile: z.string().min(1).optional(),
});
export type ServiceManifest = z.infer<typeof ServiceManifestSchema>;

/** What `install` is asked for: the address the proxy publishes, its port, and the person's explicit choices. */
export type ServiceInstallRequest = {
  publicUrl: string;
  proxyPort: number;
  /** A key file written by `key export`, agreed to with the flag that names it. */
  keyFile?: string;
  /** systemd only: keep the service running while the person is logged out. Undefined until they choose. */
  linger?: boolean;
};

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

/** What the OS says about the registered service. */
export type ServiceRuntimeState = { registered: boolean; running: boolean };

/** Everything `status` and `check_hosting` decide from. */
export type ServiceObservation =
  | { installed: false }
  | {
      installed: true;
      manifest: ServiceManifest;
      running: boolean;
      /** The newest migration the pinned copy ships, and the newest the database has applied. */
      pinnedNewestMigration: number;
      databaseAppliedMigration: number | undefined;
    };

export const ServiceState = z.enum(['not_installed', 'current', 'older_than_database', 'not_running']);
export type ServiceState = z.infer<typeof ServiceState>;

/** What `service status` answers: what was observed, the one state decided from it, and this build's version. */
export type ServiceStatus = { observation: ServiceObservation; state: ServiceState; ownVersion: string };

export type ServiceUpdate = { from: string; to: ServiceManifest };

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
  'platform_unsupported',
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
  | { code: typeof ServiceErrorCode.enum.platform_unsupported; platform: string }
  | { code: typeof ServiceErrorCode.enum.service_failed; reason: string };

export const serviceErrors = {
  ownerMissing: (): ServiceError => ({ code: ServiceErrorCode.enum.owner_missing }),
  notInstalled: (): ServiceError => ({ code: ServiceErrorCode.enum.not_installed }),
  alreadyInstalled: (version: string): ServiceError => ({ code: ServiceErrorCode.enum.already_installed, version }),
  keyChoiceNeeded: (): ServiceError => ({ code: ServiceErrorCode.enum.key_choice_needed }),
  lingerChoiceNeeded: (): ServiceError => ({ code: ServiceErrorCode.enum.linger_choice_needed }),
  keyFileRefused: (reason: string): ServiceError => ({ code: ServiceErrorCode.enum.key_file_refused, reason }),
  platformUnsupported: (platform: string): ServiceError => ({
    code: ServiceErrorCode.enum.platform_unsupported,
    platform,
  }),
  failed: (reason: string): ServiceError => ({ code: ServiceErrorCode.enum.service_failed, reason }),
};

export const serviceMainPortWaitingMessage = (port: number): string =>
  `${LOG_PREFIX} port ${port} is held by another ${PRODUCT_NAME} process; the proxy listener is up, and the main ` +
  `port is tried again every ${SERVICE_MAIN_PORT_RETRY_MS / 1000}s.`;
