import * as R from 'remeda';
import { isDatabaseAhead } from '../migration.js';
import {
  ServicePlatform,
  ServiceState,
  serviceErrors,
  type InstallFacts,
  type InstalledServiceState,
  type ServiceError,
  type ServiceInstallRequest,
  type ServiceManifest,
  type ServiceObservation,
} from '../../models/service.js';

const PRERELEASE_SEPARATOR = '-';
const IDENTIFIER_SEPARATOR = '.';
const NUMERIC = /^\d+$/;

const splitVersion = (version: string): { release: number[]; prerelease: string[] } => {
  const [release = '', ...rest] = version.split(PRERELEASE_SEPARATOR);
  const prerelease = rest.join(PRERELEASE_SEPARATOR);
  return {
    release: release.split(IDENTIFIER_SEPARATOR).map(Number),
    prerelease: prerelease === '' ? [] : prerelease.split(IDENTIFIER_SEPARATOR),
  };
};

/** Semver's order for one prerelease identifier: numbers numerically and before words, words in ASCII order. */
const compareIdentifiers = (left: string, right: string): number => {
  const [leftNumeric, rightNumeric] = [NUMERIC.test(left), NUMERIC.test(right)];
  if (leftNumeric && rightNumeric) return Math.sign(Number(left) - Number(right));
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  if (left === right) return 0;
  return left < right ? -1 : 1;
};

const firstDifference = <T>(left: readonly T[], right: readonly T[], compare: (a: T, b: T) => number): number =>
  R.pipe(
    R.range(0, Math.min(left.length, right.length)),
    R.map((index) => compare(left[index] as T, right[index] as T)),
    R.find((order) => order !== 0),
  ) ?? Math.sign(left.length - right.length);

const comparePrereleases = (left: readonly string[], right: readonly string[]): number => {
  // A release is newer than any of its prereleases.
  if (left.length === 0 || right.length === 0) return Math.sign(right.length - left.length);
  return firstDifference(left, right, compareIdentifiers);
};

/** Semver precedence, for the versions `ServiceVersion` accepts. */
export const compareVersions = (left: string, right: string): number => {
  const [a, b] = [splitVersion(left), splitVersion(right)];
  const release = firstDifference(a.release, b.release, (x, y) => Math.sign(x - y));
  return release === 0 ? comparePrereleases(a.prerelease, b.prerelease) : release;
};

/** Whether a stdio start must bring the installed service up to its own version first: only a start on the service's
 *  own database (a demo or another `DB_PATH` leaves it alone). */
export const needsFollow = (
  manifest: ServiceManifest | null,
  own: { version: string; dbPath: string },
): manifest is ServiceManifest =>
  manifest !== null && manifest.dbPath === own.dbPath && compareVersions(manifest.version, own.version) < 0;

type InstalledObservation = Extract<ServiceObservation, { installed: true }>;

export const installedStandingOf = (observation: InstalledObservation): InstalledServiceState => {
  if (isDatabaseAhead(observation.databaseAppliedMigration, observation.pinnedNewestMigration)) {
    return ServiceState.enum.older_than_database;
  }
  return observation.running ? ServiceState.enum.current : ServiceState.enum.not_running;
};

/** The one state `status` and `check_hosting` report for the service. */
export const standingOf = (observation: ServiceObservation): ServiceState =>
  observation.installed ? installedStandingOf(observation) : ServiceState.enum.not_installed;

/**
 * A systemd user unit runs at boot only with lingering on, and no keychain is unlocked then; with lingering off it
 * runs while the person is logged in, where the keychain usually is. Either way the person chooses; nothing is chosen
 * for them.
 */
const keyChoiceError = (facts: InstallFacts, request: ServiceInstallRequest): ServiceError | null => {
  if (request.keyFile !== undefined) return null;
  const needsFile = !facts.keychainHoldsKey || (facts.platform === ServicePlatform.enum.systemd && request.linger);
  return needsFile ? serviceErrors.keyChoiceNeeded() : null;
};

export const installRefusal = (facts: InstallFacts, request: ServiceInstallRequest): ServiceError | null => {
  if (facts.installedVersion !== null) return serviceErrors.alreadyInstalled(facts.installedVersion);
  if (!facts.ownerClaimed) return serviceErrors.ownerMissing();
  if (request.proxyPort === facts.mainPort) return serviceErrors.proxyPortIsMainPort(facts.mainPort);
  if (facts.platform === ServicePlatform.enum.systemd && request.linger === undefined) {
    return serviceErrors.lingerChoiceNeeded();
  }
  return keyChoiceError(facts, request);
};
