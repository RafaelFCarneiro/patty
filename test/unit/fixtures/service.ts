import { err, ok, type Result } from 'neverthrow';
import type { PinnedCopy, ServiceDeps, ServiceHost, ServiceStore } from '../../../src/controllers/deps.js';
import type { CliIo } from '../../../src/diplomat/cli/io.js';
import {
  ServicePlatform,
  SERVICE_UNIT_NAME,
  serviceErrors,
  type ServiceManifest,
  type ServiceObservation,
} from '../../../src/models/service.js';

export const NO_SERVICE: ServiceObservation = { installed: false };
export const noService = async (): Promise<ServiceObservation> => NO_SERVICE;

/** A command line whose service commands must not run. */
export const unusedService: CliIo['service'] = () => err(serviceErrors.platformUnsupported('unused'));

export const PINNED_ROOT = '/data/service/versions';
export const entryOf = (version: string): string => `${PINNED_ROOT}/${version}/dist/main.js`;

export const manifestAt = (version: string, overrides: Partial<ServiceManifest> = {}): ServiceManifest => ({
  version,
  nodePath: '/usr/local/bin/node',
  packageDir: `${PINNED_ROOT}/${version}`,
  entry: entryOf(version),
  port: 3000,
  proxyPort: 51738,
  publicUrl: 'https://patty.tailnet.ts.net',
  platform: ServicePlatform.enum.systemd,
  unitName: SERVICE_UNIT_NAME[ServicePlatform.enum.systemd],
  dbPath: '/data/patty.db',
  ...overrides,
});

const done = async (): Promise<Result<void, string>> => ok(undefined);

/** Records every OS step it is asked for, in order; `failing` names the steps that answer with an error. */
export const fakeHost = (failing: readonly string[] = []) => {
  const calls: string[] = [];
  const state = { registered: false, running: false };
  const step =
    (name: string, effect: () => void = () => undefined) =>
    async (): Promise<Result<void, string>> => {
      calls.push(name);
      if (failing.includes(name)) return err(`${name} failed`);
      effect();
      return done();
    };
  const host: ServiceHost = {
    platform: ServicePlatform.enum.systemd,
    install: step('install', () => (state.registered = true)),
    start: step('start', () => (state.running = true)),
    stop: step('stop', () => (state.running = false)),
    remove: step('remove', () => (state.registered = false)),
    status: async () => ({ ...state }),
    enableLinger: step('enableLinger'),
  };
  return { host, calls, state };
};

/** Pinned copies and the manifest in memory. `latest` is what the network would give. */
export const fakeStore = (
  initial: ServiceManifest | null = null,
  options: { latest?: string; failPin?: boolean } = {},
) => {
  const files = { manifest: initial, copies: new Set(initial === null ? [] : [initial.packageDir]) };
  const copyOf = (version: string): PinnedCopy => {
    files.copies.add(`${PINNED_ROOT}/${version}`);
    return { version, packageDir: `${PINNED_ROOT}/${version}`, entry: entryOf(version) };
  };
  const pinned = async (version: string): Promise<Result<PinnedCopy, string>> =>
    options.failPin === true ? err('copy failed') : ok(copyOf(version));
  const store: ServiceStore = {
    readManifest: async () => files.manifest,
    writeManifest: async (manifest) => {
      files.manifest = manifest;
    },
    removeManifest: async () => {
      files.manifest = null;
    },
    pinOwnCopy: pinned,
    pinLatest: () => pinned(options.latest ?? '9.9.9'),
    prune: async (keep) => {
      files.copies = new Set([...files.copies].filter((dir) => dir === keep));
    },
    removeCopies: async () => {
      files.copies.clear();
    },
    newestMigrationOf: () => 100,
    places: { home: '/home/me', serviceDirectory: '/data/service', user: 'me' },
    logFile: '/data/service/service.log',
  };
  return { store, files };
};

export const serviceDepsWith = (
  overrides: Partial<ServiceDeps> & Pick<ServiceDeps, 'host' | 'store'>,
): ServiceDeps => ({
  version: '2.0.0',
  nodePath: '/usr/local/bin/node',
  port: 3000,
  dbPath: '/data/patty.db',
  ownerClaimed: async () => true,
  keychainAvailable: async () => true,
  proveKeyFile: done,
  databaseAppliedMigration: async () => 100,
  withLock: (work) => work(),
  ...overrides,
});
