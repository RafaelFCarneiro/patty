import * as R from 'remeda';
import { err, ok, type Result } from 'neverthrow';
import { isDatabaseAhead } from '../migration.js';
import { ListenPort } from '../../models/proxy-listener.js';
import {
  ServicePlatform,
  ServiceState,
  UpdateStep,
  serviceErrors,
  ManifestReadKind,
  type InstallFacts,
  type ManifestRead,
  type ReadableServiceObservation,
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

export const installedStandingOf = (observation: ReadableServiceObservation): InstalledServiceState => {
  if (isDatabaseAhead(observation.databaseAppliedMigration, observation.pinnedNewestMigration)) {
    return ServiceState.enum.older_than_database;
  }
  return observation.running ? ServiceState.enum.current : ServiceState.enum.not_running;
};

/** The one state `status` and `check_hosting` report for the service. */
export const standingOf = (observation: ServiceObservation): ServiceState => {
  if (!observation.installed) return ServiceState.enum.not_installed;
  return observation.manifest === null ? ServiceState.enum.manifest_unreadable : installedStandingOf(observation);
};

/** Restart the same version, move to a newer one, or refuse an older "latest" (a registry that went back). */
export const updateStepOf = (installed: string, latest: string): Result<UpdateStep, ServiceError> => {
  const order = compareVersions(latest, installed);
  if (order === 0) return ok(UpdateStep.enum.restart);
  return order > 0 ? ok(UpdateStep.enum.upgrade) : err(serviceErrors.latestIsOlder(installed, latest));
};

/** What prune keeps: the copy now in use and the one it replaced, so a step back needs no network. */
export const copiesToKeep = (current: ServiceManifest, previous: ServiceManifest): string[] =>
  R.unique([current.packageDir, previous.packageDir]);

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

/** The manifest a step needs: none installed and one that cannot be read are both refusals. */
export const requiredManifestOf = (read: ManifestRead): Result<ServiceManifest, ServiceError> => {
  if (read.kind === ManifestReadKind.enum.absent) return err(serviceErrors.notInstalled());
  return read.kind === ManifestReadKind.enum.found
    ? ok(read.manifest)
    : err(serviceErrors.manifestUnreadable(read.reason));
};

/** What a stdio start follows: no service is nothing to follow; an unreadable manifest is an error it reports. */
export const followableManifestOf = (read: ManifestRead): Result<ServiceManifest | null, ServiceError> =>
  read.kind === ManifestReadKind.enum.absent ? ok(null) : requiredManifestOf(read);

/** Any manifest on disk, readable or not, means a service is installed: `install` never writes over one. */
const installedRefusal = (read: ManifestRead): ServiceError | null => {
  if (read.kind === ManifestReadKind.enum.absent) return null;
  return read.kind === ManifestReadKind.enum.found
    ? serviceErrors.alreadyInstalled(read.manifest.version)
    : serviceErrors.manifestUnreadable(read.reason);
};

export const installRefusal = (facts: InstallFacts, request: ServiceInstallRequest): ServiceError | null => {
  const installed = installedRefusal(facts.manifest);
  if (installed !== null) return installed;
  if (!ListenPort.safeParse(facts.mainPort).success) return serviceErrors.mainPortInvalid(facts.mainPort);
  if (request.proxyPort === facts.mainPort) return serviceErrors.proxyPortIsMainPort(facts.mainPort);
  if (facts.platform === ServicePlatform.enum.systemd && request.linger === undefined) {
    return serviceErrors.lingerChoiceNeeded();
  }
  return keyChoiceError(facts, request);
};

/** Read only with a key the service can use, so after `installRefusal` and the key file's proof. */
export const ownerRefusal = (ownerClaimed: boolean): ServiceError | null =>
  ownerClaimed ? null : serviceErrors.ownerMissing();
