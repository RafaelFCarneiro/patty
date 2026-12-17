import { err, ok, okAsync, ResultAsync, safeTry, type Result } from 'neverthrow';
import {
  copiesToKeep,
  followableManifestOf,
  installRefusal,
  ownerRefusal,
  needsFollow,
  requiredManifestOf,
  standingOf,
  updateStepOf,
} from '../logic/service/state.js';
import { fileFor, pathOf, specOf } from '../logic/service/units.js';
import {
  ManifestReadKind,
  SERVICE_UNIT_NAME,
  serviceErrors,
  type ServiceError,
  type ServiceInstallRequest,
  type ServiceManifest,
  type ServiceObservation,
  type ServiceStatus,
  type ServiceUpdate,
  FollowOutcome,
  UpdateStep,
} from '../models/service.js';
import type { PinnedCopy, ServiceDeps, ServiceHost, ServiceStore } from './deps.js';

const failed = <T>(step: Promise<Result<T, string>>): ResultAsync<T, ServiceError> =>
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
      manifest: await deps.store.readManifest(),
      mainPort: deps.port,
      keychainHoldsKey: await deps.keychainHoldsKey(),
    },
    request,
  );

const acceptKeyFile = (deps: ServiceDeps, keyFile: string | undefined): ResultAsync<void, ServiceError> =>
  keyFile === undefined
    ? okAsync(undefined)
    : new ResultAsync(deps.proveKeyFile(keyFile)).mapErr(serviceErrors.keyFileRefused);

const installLocked = (deps: ServiceDeps, request: ServiceInstallRequest): ResultAsync<ServiceManifest, ServiceError> =>
  safeTry(async function* () {
    const refusal = await checkInstall(deps, request);
    if (refusal !== null) return err(refusal);
    yield* acceptKeyFile(deps, request.keyFile);
    const ownerMissing = ownerRefusal(await deps.ownerClaimed(request.keyFile));
    if (ownerMissing !== null) return err(ownerMissing);
    if (request.linger === true) yield* failed(deps.host.enableLinger());
    const copy = yield* failed(deps.store.pinOwnCopy(deps.version));
    const manifest = manifestOf(deps, copy, request);
    yield* register(deps, manifest);
    return ok(manifest);
  });

/** Pins this version, records the manifest, registers the unit and starts it — once every choice was made. */
export const install = (
  deps: ServiceDeps,
  request: ServiceInstallRequest,
): ResultAsync<ServiceManifest, ServiceError> =>
  new ResultAsync(deps.withLock(async () => installLocked(deps, request)));

const requireManifest = (store: ServiceStore): ResultAsync<ServiceManifest, ServiceError> =>
  ResultAsync.fromSafePromise(store.readManifest()).andThen(requiredManifestOf);

const followableManifest = (store: ServiceStore): ResultAsync<ServiceManifest | null, ServiceError> =>
  ResultAsync.fromSafePromise(store.readManifest()).andThen(followableManifestOf);

/** A stop the platform refuses is fine when the service is not running anyway. */
const stopUnlessStopped = (host: ServiceHost): ResultAsync<void, ServiceError> =>
  failed(host.stop()).orElse((error) =>
    ResultAsync.fromSafePromise(host.status()).andThen(({ running }) => (running ? err(error) : ok(undefined))),
  );

/** Stopped means the process is gone and its proxy port free, so nothing migrates or binds under it. */
const stopService = (deps: Pick<ServiceDeps, 'host' | 'waitForPortFree'>, proxyPort: number) =>
  stopUnlessStopped(deps.host).andThen(() => failed(deps.waitForPortFree(proxyPort)));

/** Moves the service onto `copy`: stop, rewrite the unit and the manifest, start, and prune once it runs. */
const moveTo = (
  deps: Pick<ServiceDeps, 'host' | 'store' | 'nodePath'>,
  manifest: ServiceManifest,
  copy: PinnedCopy,
): ResultAsync<ServiceManifest, ServiceError> =>
  safeTry(async function* () {
    const next = { ...manifest, ...copy, nodePath: deps.nodePath };
    yield* register(deps, next);
    if ((await deps.host.status()).running) await deps.store.prune(copiesToKeep(next, manifest));
    return ok(next);
  });

const updateLocked = (deps: ServiceDeps): ResultAsync<ServiceUpdate, ServiceError> =>
  safeTry(async function* () {
    const manifest = yield* requireManifest(deps.store);
    const latest = yield* failed(deps.store.latestVersion());
    const step = yield* updateStepOf(manifest.version, latest);
    if (step === UpdateStep.enum.restart) {
      yield* stopService(deps, manifest.proxyPort);
      yield* failed(deps.host.start());
      return ok({ from: manifest.version, to: manifest, step });
    }
    const copy = yield* failed(deps.store.pinVersion(latest));
    yield* stopService(deps, manifest.proxyPort);
    const to = yield* moveTo(deps, manifest, copy);
    return ok({ from: manifest.version, to, step });
  });

/** Restarts a service already on npm's latest, moves it to a newer one, and refuses an older one. */
export const update = (deps: ServiceDeps): ResultAsync<ServiceUpdate, ServiceError> =>
  new ResultAsync(deps.withLock(async () => updateLocked(deps)));

const removeLocked = (deps: ServiceDeps): ResultAsync<string | null, ServiceError> =>
  safeTry(async function* () {
    const read = await deps.store.readManifest();
    if (read.kind === ManifestReadKind.enum.absent) return err(serviceErrors.notInstalled());
    const manifest = read.kind === ManifestReadKind.enum.found ? read.manifest : null;
    yield* manifest === null ? stopUnlessStopped(deps.host) : stopService(deps, manifest.proxyPort);
    yield* failed(deps.host.remove(pathOf(deps.host.platform, deps.store.places)));
    await deps.store.removeCopies();
    await deps.store.removeManifest();
    return ok(manifest?.version ?? null);
  });

/** Stops and unregisters the service and deletes its copies and manifest, readable or not; the database and its
 *  key stay. Answers the removed version, when the manifest still said it. */
export const remove = (deps: ServiceDeps): ResultAsync<string | null, ServiceError> =>
  new ResultAsync(deps.withLock(async () => removeLocked(deps)));

/** The service as the OS and its files describe it, beside the database. */
export const observe = async ({
  host,
  store,
  databaseAppliedMigration,
}: {
  host: Pick<ServiceHost, 'status'>;
  store: Pick<ServiceStore, 'readManifest' | 'newestMigrationOf'>;
  databaseAppliedMigration: ServiceDeps['databaseAppliedMigration'];
}): Promise<ServiceObservation> => {
  const read = await store.readManifest();
  if (read.kind === ManifestReadKind.enum.absent) return { installed: false };
  if (read.kind === ManifestReadKind.enum.unreadable) return { installed: true, manifest: null, reason: read.reason };
  const { manifest } = read;
  return {
    installed: true,
    manifest,
    running: (await host.status()).running,
    pinnedNewestMigration: store.newestMigrationOf(manifest.entry),
    databaseAppliedMigration: await databaseAppliedMigration(manifest),
  };
};

export const status = async (deps: ServiceDeps): Promise<ServiceStatus> => {
  const observation = await observe(deps);
  return { observation, state: standingOf(observation), ownVersion: deps.version };
};

/** Under the lock: look again (another stdio start may have just done it), then stop → migrate → pin → start. */
const followLocked = (deps: ServiceDeps, migrate: () => ResultAsync<void, string>) =>
  safeTry(async function* () {
    const manifest = yield* followableManifest(deps.store);
    if (manifest === null || !needsFollow(manifest, deps))
      return ok<FollowOutcome, ServiceError>(FollowOutcome.enum.current);
    yield* stopService(deps, manifest.proxyPort);
    yield* migrate().mapErr(serviceErrors.failed);
    const copy = yield* failed(deps.store.pinOwnCopy(deps.version));
    yield* moveTo(deps, manifest, copy);
    return ok<FollowOutcome, ServiceError>(FollowOutcome.enum.followed);
  });

/**
 * What a stdio start does before migrating: an installed service older than this version is stopped,
 * the database migrated, this version's own files pinned for it, and the service started again. Only the holder of
 * the service lock does it; a start that waited finds the service current and does nothing.
 */
export const follow = (
  deps: ServiceDeps,
  migrate: () => ResultAsync<void, string>,
): ResultAsync<FollowOutcome, ServiceError> =>
  followableManifest(deps.store).andThen((manifest) =>
    needsFollow(manifest, deps)
      ? new ResultAsync(deps.withLock(async () => followLocked(deps, migrate)))
      : okAsync<FollowOutcome, ServiceError>(FollowOutcome.enum.current),
  );
