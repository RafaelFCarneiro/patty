import * as R from 'remeda';
import { isDatabaseAhead } from '../migration.js';
import {
  ServicePlatform,
  ServiceState,
  serviceErrors,
  type ServiceError,
  type ServiceInstallRequest,
  type ServiceManifest,
  type ServiceObservation,
} from '../../models/service.js';

const PRERELEASE_SEPARATOR = '-';

const numericParts = (version: string): number[] =>
  (version.split(PRERELEASE_SEPARATOR)[0] ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0);

/** Semver order, enough for released versions: numbers first, then a prerelease before its release. */
export const compareVersions = (left: string, right: string): number => {
  const [a, b] = [numericParts(left), numericParts(right)];
  const length = Math.max(a.length, b.length);
  const difference = R.range(0, length).find((index) => (a[index] ?? 0) !== (b[index] ?? 0));
  if (difference !== undefined) return Math.sign((a[difference] ?? 0) - (b[difference] ?? 0));
  const [leftPre, rightPre] = [left.includes(PRERELEASE_SEPARATOR), right.includes(PRERELEASE_SEPARATOR)];
  if (leftPre === rightPre) return 0;
  return leftPre ? -1 : 1;
};

/** Whether a stdio start must bring the installed service up to its own version first: only a start on the service's
 *  own database (a demo or another `DB_PATH` leaves it alone). */
export const needsFollow = (
  manifest: ServiceManifest | null,
  own: { version: string; dbPath: string },
): manifest is ServiceManifest =>
  manifest !== null && manifest.dbPath === own.dbPath && compareVersions(manifest.version, own.version) < 0;

/** The one state `status` and `check_hosting` report for the service. */
export const standingOf = (observation: ServiceObservation): ServiceState => {
  if (!observation.installed) return ServiceState.enum.not_installed;
  if (isDatabaseAhead(observation.databaseAppliedMigration, observation.pinnedNewestMigration)) {
    return ServiceState.enum.older_than_database;
  }
  return observation.running ? ServiceState.enum.current : ServiceState.enum.not_running;
};

/** What `install` decides before touching anything: the owner exists, and every choice the platform asks for was
 *  made. */
export type InstallFacts = {
  platform: ServicePlatform;
  ownerClaimed: boolean;
  installedVersion: string | null;
  /** Whether a keychain answered on this computer just now. */
  keychainAvailable: boolean;
};

/**
 * A systemd user unit runs at boot only with lingering on, and no keychain is unlocked then; with lingering off it
 * runs while the person is logged in, where the keychain usually is. Either way the person chooses; nothing is chosen
 * for them.
 */
const keyChoiceError = (facts: InstallFacts, request: ServiceInstallRequest): ServiceError | null => {
  if (request.keyFile !== undefined) return null;
  const needsFile = !facts.keychainAvailable || (facts.platform === ServicePlatform.enum.systemd && request.linger);
  return needsFile ? serviceErrors.keyChoiceNeeded() : null;
};

export const installRefusal = (facts: InstallFacts, request: ServiceInstallRequest): ServiceError | null => {
  if (facts.installedVersion !== null) return serviceErrors.alreadyInstalled(facts.installedVersion);
  if (!facts.ownerClaimed) return serviceErrors.ownerMissing();
  if (facts.platform === ServicePlatform.enum.systemd && request.linger === undefined) {
    return serviceErrors.lingerChoiceNeeded();
  }
  return keyChoiceError(facts, request);
};

/** Permission bits for group and others: a key file must carry none of them. */
const GROUP_AND_OTHER_BITS = 0o077;

export const isOwnerOnlyMode = (mode: number): boolean => (mode & GROUP_AND_OTHER_BITS) === 0;
