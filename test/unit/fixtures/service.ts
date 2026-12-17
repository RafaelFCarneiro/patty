import { err, ok, type Result } from 'neverthrow';
import type { ServiceDeps, ServiceHost, ServiceStore } from '../../../src/controllers/deps.js';
import type { CliIo } from '../../../src/diplomat/cli/io.js';
import {
  ServicePlatform,
  ServiceUpdateCheck,
  SERVICE_UNIT_NAME,
  serviceErrors,
  type ManifestRead,
  type ServiceManifest,
  type ServiceObservation,
} from '../../../src/models/service.js';

export const NO_SERVICE: ServiceObservation = { installed: false };
export const noService = async (): Promise<ServiceObservation> => NO_SERVICE;

/** A command line whose service commands must not run. */
export const unusedService: CliIo['service'] = () => err(serviceErrors.platformUnsupported('unused'));

/** The version the running service reports unless a test says otherwise. */
export const RUNNING_VERSION = '2.1.0';
export const NODE_PATH = '/usr/local/bin/node';
export const NPX_CLI = '/usr/local/lib/node_modules/npm/bin/npx-cli.js';

export const manifestWith = (overrides: Partial<ServiceManifest> = {}): ServiceManifest => ({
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
  const state = { running: false };
  const units: string[] = [];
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
    install: async (unit) => (units.push(unit.contents), step('install')()),
    start: step('start', () => (state.running = true)),
    stop: step('stop', () => (state.running = false)),
    remove: step('remove'),
    status: async () => ({ ...state }),
    enableLinger: step('enableLinger'),
  };
  return { host, calls, state, units };
};

/** The manifest in memory, or one that cannot be read. */
export const fakeStore = (
  initial: ServiceManifest | null = null,
  options: { unreadable?: string; waiting?: string } = {},
) => {
  const files = { manifest: initial, unreadable: options.unreadable ?? null, waiting: options.waiting };
  const readManifest = async (): Promise<ManifestRead> => {
    if (files.unreadable !== null) return { kind: 'unreadable', reason: files.unreadable };
    return files.manifest === null ? { kind: 'absent' } : { kind: 'found', manifest: files.manifest };
  };
  const store: ServiceStore = {
    readManifest,
    writeManifest: async (manifest) => {
      files.manifest = manifest;
    },
    removeManifest: async () => {
      files.manifest = null;
      files.unreadable = null;
    },
    readWaiting: async () => files.waiting,
    writeWaiting: async (version) => {
      files.waiting = version;
    },
    removeWaiting: async () => {
      files.waiting = undefined;
    },
    places: { home: '/home/me', serviceDirectory: '/data/service', user: 'me' },
    logFile: '/data/service/service.log',
  };
  return { store, files };
};

export const serviceDepsWith = (
  overrides: Partial<ServiceDeps> & Pick<ServiceDeps, 'host' | 'store'>,
): ServiceDeps => ({
  version: '2.0.0',
  nodePath: NODE_PATH,
  npxCli: NPX_CLI,
  updateCheck: ServiceUpdateCheck.enum.on,
  port: 3000,
  dbPath: '/data/patty.db',
  ownerClaimed: async () => true,
  keychainHoldsKey: async () => true,
  proveKeyFile: done,
  runningVersion: async () => RUNNING_VERSION,
  ...overrides,
});
