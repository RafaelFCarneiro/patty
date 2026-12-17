import * as R from 'remeda';
import { ListenPort } from '../../models/proxy-listener.js';
import {
  ServicePlatform,
  ServiceRestartReason,
  ServiceState,
  serviceErrors,
  ManifestReadKind,
  type InstallFacts,
  type ManifestRead,
  type ServiceError,
  type ServiceInstallRequest,
  type ServiceObservation,
  type ServiceRestartFacts,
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

/** The one state `status` and `check_hosting` report for the service. */
export const standingOf = (observation: ServiceObservation): ServiceState => {
  if (!observation.installed) return ServiceState.enum.not_installed;
  return observation.running ? ServiceState.enum.running : ServiceState.enum.not_running;
};

/** Why the running service should hand over to a newer version, if it should: a newer one migrated its database,
 *  or npm publishes a newer one. */
export const restartReasonOf = (facts: ServiceRestartFacts): ServiceRestartReason | null => {
  if (facts.databaseAhead) return ServiceRestartReason.enum.database_ahead;
  return facts.latest !== undefined && compareVersions(facts.latest, facts.own) > 0
    ? ServiceRestartReason.enum.newer_published
    : null;
};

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

/** Any manifest on disk, readable or not, means a service is installed: `install` never writes over one. */
const installedRefusal = (read: ManifestRead): ServiceError | null => {
  if (read.kind === ManifestReadKind.enum.absent) return null;
  return read.kind === ManifestReadKind.enum.found
    ? serviceErrors.alreadyInstalled()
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
