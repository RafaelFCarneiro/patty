import { err, ok } from 'neverthrow';
import { describe, expect, it } from 'vitest';
import * as serviceControllers from '../../../src/controllers/service.js';
import { PACKAGE_SPEC } from '../../../src/models/package.js';
import { ServiceErrorCode, ServicePlatform, ServiceState, ServiceUpdateCheck } from '../../../src/models/service.js';
import {
  fakeHost,
  fakeStore,
  manifestWith,
  NODE_PATH,
  NPX_CLI,
  RUNNING_VERSION,
  serviceDepsWith,
} from '../fixtures/service.js';

const REQUEST = { publicUrl: 'https://patty.tailnet.ts.net', proxyPort: 51738, linger: false };

describe('install', () => {
  it('writes a unit that runs npx on npm’s latest, records the manifest and starts the service', async () => {
    const { host, calls, units } = fakeHost();
    const { store, files } = fakeStore();
    const installed = (await serviceControllers.install(serviceDepsWith({ host, store }), REQUEST))._unsafeUnwrap();
    expect(installed).toEqual({ manifest: manifestWith(), updateCheck: ServiceUpdateCheck.enum.on });
    const { manifest } = installed;
    expect(files.manifest).toEqual(manifest);
    expect(calls).toEqual(['install', 'start']);
    expect(units[0]).toContain(`ExecStart="${NODE_PATH}" "${NPX_CLI}" "-y" "${PACKAGE_SPEC}"`);
  });

  it.each([
    [ServicePlatform.enum.systemd, undefined, ServiceUpdateCheck.enum.on],
    [ServicePlatform.enum.launchd, undefined, ServiceUpdateCheck.enum.on],
    [ServicePlatform.enum.task, undefined, ServiceUpdateCheck.enum.off],
    [ServicePlatform.enum.task, ServiceUpdateCheck.enum.on, ServiceUpdateCheck.enum.on],
    [ServicePlatform.enum.systemd, ServiceUpdateCheck.enum.off, ServiceUpdateCheck.enum.off],
  ] as const)('on %s with the switch %s, checks npm: %s', async (platform, chosen, expected) => {
    const { host } = fakeHost();
    const { store } = fakeStore();
    const deps = serviceDepsWith({ host: { ...host, platform }, store, updateCheck: chosen });
    const installed = await serviceControllers.install(deps, { ...REQUEST, linger: false });
    expect(installed._unsafeUnwrap().updateCheck).toBe(expected);
  });

  it('carries the npm check switch of the shell that installs into the unit', async () => {
    const { host, units } = fakeHost();
    const deps = serviceDepsWith({ host, store: fakeStore().store, updateCheck: ServiceUpdateCheck.enum.off });
    await serviceControllers.install(deps, REQUEST);
    expect(units[0]).toContain('PATTY_SERVICE_UPDATE_CHECK=off');
  });

  it('refuses when no npx sits beside this Node, touching nothing', async () => {
    const { host, calls } = fakeHost();
    const refused = await serviceControllers.install(
      serviceDepsWith({ host, store: fakeStore().store, npxCli: null }),
      REQUEST,
    );
    expect(refused._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.npx_not_found, nodePath: NODE_PATH });
    expect(calls).toEqual([]);
  });

  it.each([0, -1, 65536, 1.5])('refuses a main port no service can own (%s), touching nothing', async (port) => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore();
    const refused = await serviceControllers.install(serviceDepsWith({ host, store, port }), REQUEST);
    expect(refused._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.main_port_invalid, port });
    expect(calls).toEqual([]);
    expect(files.manifest).toBeNull();
  });

  it('proves the key file before anything reads the database with it', async () => {
    const reads: string[] = [];
    const deps = serviceDepsWith({
      host: fakeHost().host,
      store: fakeStore().store,
      ownerClaimed: async () => (reads.push('owner'), true),
      proveKeyFile: async () => err('readable by other users'),
    });
    const refused = await serviceControllers.install(deps, { ...REQUEST, keyFile: '/home/me/patty.key' });
    expect(refused._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.key_file_refused);
    expect(reads).toEqual([]);
  });

  it('checks the owner with the key file the install names', async () => {
    const keyFiles: (string | undefined)[] = [];
    const ownerClaimed = async (keyFile: string | undefined) => (keyFiles.push(keyFile), true);
    const deps = serviceDepsWith({ host: fakeHost().host, store: fakeStore().store, ownerClaimed });
    await serviceControllers.install(deps, { ...REQUEST, keyFile: '/home/me/patty.key' });
    expect(keyFiles).toEqual(['/home/me/patty.key']);
  });

  it('enables lingering and records the key file only after both were agreed to', async () => {
    const { host, calls } = fakeHost();
    const { store } = fakeStore();
    const deps = serviceDepsWith({ host, store, keychainHoldsKey: async () => false });
    const installed = await serviceControllers.install(deps, { ...REQUEST, linger: true, keyFile: '/home/me/key' });
    expect(installed._unsafeUnwrap().manifest.keyFile).toBe('/home/me/key');
    expect(calls).toEqual(['enableLinger', 'install', 'start']);
  });

  it.each([
    ['no owner login exists', { ownerClaimed: async () => false }, ServiceErrorCode.enum.owner_missing],
    [
      'no keychain answers and no key file was given',
      { keychainHoldsKey: async () => false },
      ServiceErrorCode.enum.key_choice_needed,
    ],
  ] as const)('touches nothing when %s', async (_name, overrides, code) => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore();
    const refused = await serviceControllers.install(serviceDepsWith({ host, store, ...overrides }), REQUEST);
    expect(refused._unsafeUnwrapErr().code).toBe(code);
    expect(calls).toEqual([]);
    expect(files.manifest).toBeNull();
  });

  it('refuses a key file that does not open the database, before touching anything', async () => {
    const { host, calls } = fakeHost();
    const { store } = fakeStore();
    const deps = serviceDepsWith({ host, store, proveKeyFile: async () => err('wrong key') });
    const refused = await serviceControllers.install(deps, { ...REQUEST, keyFile: '/k' });
    expect(refused._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.key_file_refused, reason: 'wrong key' });
    expect(calls).toEqual([]);
  });

  it('refuses when a service is already installed, before proving any key file', async () => {
    const proofs: string[] = [];
    const deps = serviceDepsWith({
      host: fakeHost().host,
      store: fakeStore(manifestWith()).store,
      proveKeyFile: async (keyFile) => (proofs.push(keyFile), ok(undefined)),
    });
    const refused = await serviceControllers.install(deps, { ...REQUEST, keyFile: '/home/me/patty.key' });
    expect(refused._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.already_installed);
    expect(proofs).toEqual([]);
  });

  it('asks for the key choice before reading the owner, which needs a key the service can use', async () => {
    const reads: string[] = [];
    const deps = serviceDepsWith({
      host: fakeHost().host,
      store: fakeStore().store,
      keychainHoldsKey: async () => false,
      ownerClaimed: async () => (reads.push('owner'), false),
    });
    const refused = await serviceControllers.install(deps, REQUEST);
    expect(refused._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.key_choice_needed);
    expect(reads).toEqual([]);
  });

  it('reports a step the OS refused, keeping no manifest for a unit it never registered', async () => {
    const { host } = fakeHost(['install']);
    const { store, files } = fakeStore();
    const failed = await serviceControllers.install(serviceDepsWith({ host, store }), REQUEST);
    expect(failed._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.service_failed, reason: 'install failed' });
    expect(files.manifest).toBeNull();
  });
});

describe('remove', () => {
  it('stops and unregisters the service and deletes its manifest', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestWith());
    expect((await serviceControllers.remove(serviceDepsWith({ host, store }))).isOk()).toBe(true);
    expect(calls).toEqual(['stop', 'remove']);
    expect(files.manifest).toBeNull();
  });

  it('forgets a version a waiting service left behind', async () => {
    const { store, files } = fakeStore(manifestWith(), { waiting: '2.0.0' });
    await serviceControllers.remove(serviceDepsWith({ host: fakeHost().host, store }));
    expect(files.waiting).toBeUndefined();
  });

  it('removes a service that was already stopped', async () => {
    const { host } = fakeHost(['stop']);
    const { store, files } = fakeStore(manifestWith());
    expect((await serviceControllers.remove(serviceDepsWith({ host, store }))).isOk()).toBe(true);
    expect(files.manifest).toBeNull();
  });

  it('removes a service whose manifest is unreadable, from the unit path its platform gives', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(null, { unreadable: 'not JSON' });
    expect((await serviceControllers.remove(serviceDepsWith({ host, store }))).isOk()).toBe(true);
    expect(calls).toEqual(['stop', 'remove']);
    expect(files.unreadable).toBeNull();
  });

  it('keeps the manifest when the OS refuses to unregister', async () => {
    const { store, files } = fakeStore(manifestWith());
    const removed = await serviceControllers.remove(serviceDepsWith({ host: fakeHost(['remove']).host, store }));
    expect(removed._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.service_failed);
    expect(files.manifest).toEqual(manifestWith());
  });

  it('says nothing is installed', async () => {
    const refused = await serviceControllers.remove(
      serviceDepsWith({ host: fakeHost().host, store: fakeStore().store }),
    );
    expect(refused._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.not_installed);
  });
});

describe('status', () => {
  it('says not installed', async () => {
    const status = await serviceControllers.status(
      serviceDepsWith({ host: fakeHost().host, store: fakeStore().store }),
    );
    expect(status).toMatchObject({ state: ServiceState.enum.not_installed, ownVersion: '2.0.0' });
  });

  it('reports a running service with the version it answers on its proxy port', async () => {
    const { host, state } = fakeHost();
    state.running = true;
    const asked: number[] = [];
    const deps = serviceDepsWith({
      host,
      store: fakeStore(manifestWith({ proxyPort: 51739 })).store,
      runningVersion: async (manifest) => (asked.push(manifest.proxyPort), RUNNING_VERSION),
    });
    expect(await serviceControllers.status(deps)).toMatchObject({
      state: ServiceState.enum.running,
      observation: { installed: true, running: true, version: RUNNING_VERSION },
    });
    expect(asked).toEqual([51739]);
  });

  it('asks no version of a service that is not running', async () => {
    const asked: string[] = [];
    const deps = serviceDepsWith({
      host: fakeHost().host,
      store: fakeStore(manifestWith()).store,
      runningVersion: async () => (asked.push('asked'), RUNNING_VERSION),
    });
    expect(await serviceControllers.status(deps)).toMatchObject({
      state: ServiceState.enum.not_running,
      observation: { installed: true, running: false, version: undefined },
    });
    expect(asked).toEqual([]);
  });

  it('reports a running service that does not answer and left its version as waiting for a newer one', async () => {
    const { host, state } = fakeHost();
    state.running = true;
    const deps = serviceDepsWith({
      host,
      store: fakeStore(manifestWith(), { waiting: '2.0.0' }).store,
      runningVersion: async () => undefined,
    });
    expect(await serviceControllers.status(deps)).toMatchObject({
      state: ServiceState.enum.waiting_for_newer,
      observation: { running: true, version: '2.0.0', waiting: true },
    });
  });

  it('trusts a service that answers over a version an earlier wait left behind', async () => {
    const { host, state } = fakeHost();
    state.running = true;
    const deps = serviceDepsWith({ host, store: fakeStore(manifestWith(), { waiting: '2.0.0' }).store });
    expect(await serviceControllers.status(deps)).toMatchObject({
      state: ServiceState.enum.running,
      observation: { version: RUNNING_VERSION, waiting: false },
    });
  });

  it('reports a service whose manifest cannot be read by whether it runs, with no version', async () => {
    const { host, state } = fakeHost();
    state.running = true;
    const deps = serviceDepsWith({ host, store: fakeStore(null, { unreadable: 'not JSON' }).store });
    expect(await serviceControllers.status(deps)).toMatchObject({
      state: ServiceState.enum.running,
      observation: { installed: true, manifest: null, version: undefined, waiting: false },
    });
  });
});

describe('install — the main port and the key', () => {
  it('refuses the main port as the proxy port, touching nothing', async () => {
    const host = fakeHost();
    const refused = await serviceControllers.install(serviceDepsWith({ host: host.host, store: fakeStore().store }), {
      ...REQUEST,
      proxyPort: 3000,
    });
    expect(refused._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.proxy_port_is_main_port, port: 3000 });
    expect(host.calls).toEqual([]);
  });

  it('asks for the key file when the keychain would not give the service the key', async () => {
    const deps = serviceDepsWith({
      host: fakeHost().host,
      store: fakeStore().store,
      keychainHoldsKey: async () => false,
    });
    expect((await serviceControllers.install(deps, REQUEST))._unsafeUnwrapErr().code).toBe(
      ServiceErrorCode.enum.key_choice_needed,
    );
  });
});
