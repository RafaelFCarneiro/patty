import { err, errAsync, ok, okAsync, ResultAsync, safeTry, type Result } from 'neverthrow';
import { installRefusal, needsFollow, standingOf } from '../logic/service/state.js';
import { specOf, fileFor } from '../logic/service/units.js';
import {
  SERVICE_UNIT_NAME,
  serviceErrors,
  type ServiceError,
  type ServiceInstallRequest,
  type ServiceManifest,
  type ServiceObservation,
  type ServiceStatus,
  type ServiceUpdate,
  FollowOutcome,
} from '../models/service.js';
import type { PinnedCopy, ServiceDeps, ServiceHost, ServiceStore } from './deps.js';

const failed = (step: Promise<Result<void, string>>): ResultAsync<void, ServiceError> =>
  new ResultAsync(step).mapErr(serviceErrors.failed);

const unitOf = (store: ServiceStore, manifest: ServiceManifest) =>
  fileFor(manifest.platform, specOf(manifest, store.logFile), store.places);

/** Writes the unit for `manifest`, records it, and starts the service. */
const register = ({ host, store }: Pick<ServiceDeps, 'host' | 'store'>, manifest: ServiceManifest) =>
  failed(host.install(unitOf(store, manifest)))
    .andThen(() => ResultAsync.fromSafePromise(store.writeManifest(manifest)))
    .andThen(() => failed(host.start()));

const manifestOf = (deps: ServiceDeps, copy: PinnedCopy, request: ServiceInstallRequest): ServiceManifest => ({
  version: copy.version,
  nodePath: deps.nodePath,
  packageDir: copy.packageDir,
  entry: copy.entry,
  port: deps.port,
  proxyPort: request.proxyPort,
  publicUrl: request.publicUrl,
  platform: deps.host.platform,
  unitName: SERVICE_UNIT_NAME[deps.host.platform],
  dbPath: deps.dbPath,
  ...(request.keyFile === undefined ? {} : { keyFile: request.keyFile }),
});

const checkInstall = async (deps: ServiceDeps, request: ServiceInstallRequest): Promise<ServiceError | null> =>
  installRefusal(
    {
      platform: deps.host.platform,
      ownerClaimed: await deps.ownerClaimed(),
      installedVersion: (await deps.store.readManifest())?.version ?? null,
      keychainAvailable: request.keyFile !== undefined || (await deps.keychainAvailable()),
    },
    request,
  );

const acceptKeyFile = (deps: ServiceDeps, keyFile: string | undefined): ResultAsync<void, ServiceError> =>
  keyFile === undefined
    ? okAsync(undefined)
    : new ResultAsync(deps.proveKeyFile(keyFile)).mapErr(serviceErrors.keyFileRefused);

/** Pins this version, records the manifest, registers the unit and starts it — once every choice was made. */
export const install = (
  deps: ServiceDeps,
  request: ServiceInstallRequest,
): ResultAsync<ServiceManifest, ServiceError> =>
  safeTry(async function* () {
    const refusal = await checkInstall(deps, request);
    if (refusal !== null) return err(refusal);
    yield* acceptKeyFile(deps, request.keyFile);
    if (request.linger === true) yield* failed(deps.host.enableLinger());
    const copy = yield* new ResultAsync(deps.store.pinOwnCopy(deps.version)).mapErr(serviceErrors.failed);
    const manifest = manifestOf(deps, copy, request);
    yield* register(deps, manifest);
    return ok(manifest);
  });

const installed = (store: ServiceStore): ResultAsync<ServiceManifest, ServiceError> =>
  ResultAsync.fromSafePromise(store.readManifest()).andThen((manifest) =>
    manifest === null ? errAsync(serviceErrors.notInstalled()) : okAsync(manifest),
  );

/** Moves the service onto `copy`: stop, rewrite the unit and the manifest, start, and prune once it runs. */
const moveTo = (
  deps: Pick<ServiceDeps, 'host' | 'store' | 'nodePath'>,
  manifest: ServiceManifest,
  copy: PinnedCopy,
): ResultAsync<ServiceManifest, ServiceError> =>
  safeTry(async function* () {
    const next = { ...manifest, ...copy, nodePath: deps.nodePath };
    yield* register(deps, next);
    if ((await deps.host.status()).running) await deps.store.prune(next.packageDir);
    return ok(next);
  });

/** Installs the latest version as the pinned copy and restarts the service onto it. */
export const update = (deps: ServiceDeps): ResultAsync<ServiceUpdate, ServiceError> =>
  safeTry(async function* () {
    const manifest = yield* installed(deps.store);
    const copy = yield* new ResultAsync(deps.store.pinLatest()).mapErr(serviceErrors.failed);
    yield* failed(deps.host.stop());
    const to = yield* moveTo(deps, manifest, copy);
    return ok({ from: manifest.version, to });
  });

/** Stops and unregisters the service and deletes its copies and manifest; the database and its key stay. */
export const remove = (deps: Pick<ServiceDeps, 'host' | 'store'>): ResultAsync<ServiceManifest, ServiceError> =>
  safeTry(async function* () {
    const manifest = yield* installed(deps.store);
    // A service that is already stopped is fine to remove.
    await deps.host.stop();
    yield* failed(deps.host.remove(unitOf(deps.store, manifest)));
    await deps.store.removeCopies();
    await deps.store.removeManifest();
    return ok(manifest);
  });

/** The service as the OS and its files describe it, beside the database. */
export const observe = async (
  host: Pick<ServiceHost, 'status'>,
  store: Pick<ServiceStore, 'readManifest' | 'newestMigrationOf'>,
  databaseAppliedMigration: () => Promise<number | undefined>,
): Promise<ServiceObservation> => {
  const manifest = await store.readManifest();
  if (manifest === null) return { installed: false };
  return {
    installed: true,
    manifest,
    running: (await host.status()).running,
    pinnedNewestMigration: store.newestMigrationOf(manifest.entry),
    databaseAppliedMigration: await databaseAppliedMigration(),
  };
};

export const status = async (deps: ServiceDeps): Promise<ServiceStatus> => {
  const observation = await observe(deps.host, deps.store, deps.databaseAppliedMigration);
  return { observation, state: standingOf(observation), ownVersion: deps.version };
};

/** Under the lock: look again (another stdio start may have just done it), then stop → migrate → pin → start. */
const followLocked = (deps: ServiceDeps, migrate: () => ResultAsync<void, string>) =>
  safeTry(async function* () {
    const manifest = await deps.store.readManifest();
    if (!needsFollow(manifest, deps)) return ok<FollowOutcome, ServiceError>(FollowOutcome.enum.current);
    yield* failed(deps.host.stop());
    yield* migrate().mapErr(serviceErrors.failed);
    const copy = yield* new ResultAsync(deps.store.pinOwnCopy(deps.version)).mapErr(serviceErrors.failed);
    yield* moveTo(deps, manifest, copy);
    return ok<FollowOutcome, ServiceError>(FollowOutcome.enum.followed);
  });

/**
 * What a stdio start does before migrating (ADR-040 §4): an installed service older than this version is stopped,
 * the database migrated, this version's own files pinned for it, and the service started again. Only the holder of
 * the service lock does it; a start that waited finds the service current and does nothing.
 */
export const follow = (
  deps: ServiceDeps,
  migrate: () => ResultAsync<void, string>,
): ResultAsync<FollowOutcome, ServiceError> =>
  ResultAsync.fromSafePromise(deps.store.readManifest()).andThen((manifest) =>
    needsFollow(manifest, deps)
      ? new ResultAsync(deps.withLock(async () => followLocked(deps, migrate)))
      : okAsync<FollowOutcome, ServiceError>(FollowOutcome.enum.current),
  );
