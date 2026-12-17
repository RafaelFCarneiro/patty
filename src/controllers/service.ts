import { err, ok, okAsync, ResultAsync, safeTry, type Result } from 'neverthrow';
import { installRefusal, ownerRefusal, standingOf } from '../logic/service/state.js';
import { fileFor, pathOf, specOf } from '../logic/service/units.js';
import {
  ManifestReadKind,
  SERVICE_UNIT_NAME,
  serviceErrors,
  type ServiceError,
  type ServiceInstallRequest,
  type ServiceManifest,
  type ServiceObservation,
  type ServiceRunner,
  type ServiceStatus,
} from '../models/service.js';
import type { ServiceDeps, ServiceHost, ServiceStore } from './deps.js';

const failed = <T>(step: Promise<Result<T, string>>): ResultAsync<T, ServiceError> =>
  new ResultAsync(step).mapErr(serviceErrors.failed);

const manifestOf = (deps: ServiceDeps, request: ServiceInstallRequest): ServiceManifest => ({
  port: deps.port,
  proxyPort: request.proxyPort,
  publicUrl: request.publicUrl,
  platform: deps.host.platform,
  unitName: SERVICE_UNIT_NAME[deps.host.platform],
  dbPath: deps.dbPath,
  ...(request.keyFile === undefined ? {} : { keyFile: request.keyFile }),
});

/** Writes the unit for `manifest`, records it, and starts the service. */
const register = (
  { host, store }: Pick<ServiceDeps, 'host' | 'store'>,
  manifest: ServiceManifest,
  runner: ServiceRunner,
) =>
  failed(host.install(fileFor(manifest.platform, specOf(manifest, runner, store.places, store.logFile), store.places)))
    .andThen(() => ResultAsync.fromSafePromise(store.writeManifest(manifest)))
    .andThen(() => failed(host.start()));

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

const runnerOf = ({ nodePath, npxCli, updateCheck }: ServiceDeps): Result<ServiceRunner, ServiceError> =>
  npxCli === null ? err(serviceErrors.npxNotFound(nodePath)) : ok({ nodePath, npxCli, updateCheck });

/** Records the manifest, registers the unit and starts it, once every choice was made. The unit runs npm's latest
 *  version through npx, so nothing is copied and no version is recorded. */
export const install = (
  deps: ServiceDeps,
  request: ServiceInstallRequest,
): ResultAsync<ServiceManifest, ServiceError> =>
  safeTry(async function* () {
    const refusal = await checkInstall(deps, request);
    if (refusal !== null) return err(refusal);
    const runner = yield* runnerOf(deps);
    yield* acceptKeyFile(deps, request.keyFile);
    const ownerMissing = ownerRefusal(await deps.ownerClaimed(request.keyFile));
    if (ownerMissing !== null) return err(ownerMissing);
    if (request.linger === true) yield* failed(deps.host.enableLinger());
    const manifest = manifestOf(deps, request);
    yield* register(deps, manifest, runner);
    return ok(manifest);
  });

/** A stop the platform refuses is fine when the service is not running anyway. */
const stopUnlessStopped = (host: ServiceHost): ResultAsync<void, ServiceError> =>
  failed(host.stop()).orElse((error) =>
    ResultAsync.fromSafePromise(host.status()).andThen(({ running }) => (running ? err(error) : ok(undefined))),
  );

/** Stops and unregisters the service and deletes its manifest, readable or not; the database and its key stay. */
export const remove = (deps: Pick<ServiceDeps, 'host' | 'store'>): ResultAsync<void, ServiceError> =>
  safeTry(async function* () {
    const read = await deps.store.readManifest();
    if (read.kind === ManifestReadKind.enum.absent) return err(serviceErrors.notInstalled());
    yield* stopUnlessStopped(deps.host);
    yield* failed(deps.host.remove(pathOf(deps.host.platform, deps.store.places)));
    await deps.store.removeManifest();
    return ok(undefined);
  });

/** The service as the OS describes it, and the version it reports about itself when it runs. */
export const observe = async ({
  host,
  store,
  runningVersion,
}: {
  host: Pick<ServiceHost, 'status'>;
  store: Pick<ServiceStore, 'readManifest'>;
  runningVersion: ServiceDeps['runningVersion'];
}): Promise<ServiceObservation> => {
  const read = await store.readManifest();
  if (read.kind === ManifestReadKind.enum.absent) return { installed: false };
  const manifest = read.kind === ManifestReadKind.enum.found ? read.manifest : null;
  const { running } = await host.status();
  const version = running && manifest !== null ? await runningVersion(manifest) : undefined;
  return { installed: true, manifest, running, version };
};

export const status = async (deps: ServiceDeps): Promise<ServiceStatus> => {
  const observation = await observe(deps);
  return { observation, state: standingOf(observation), ownVersion: deps.version };
};
