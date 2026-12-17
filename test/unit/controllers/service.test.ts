import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { err, errAsync, ok, okAsync, ResultAsync } from 'neverthrow';
import { sleep } from '../../../src/common/time.js';
import { afterEach, describe, expect, it } from 'vitest';
import * as serviceControllers from '../../../src/controllers/service.js';
import { withExclusiveLock } from '../../../src/diplomat/db/file-lock.js';
import type { ServiceDeps } from '../../../src/controllers/deps.js';
import { FollowOutcome, ServiceErrorCode, ServiceState, UpdateStep } from '../../../src/models/service.js';
import { fakeHost, fakeStore, manifestAt, PINNED_ROOT, serviceDepsWith } from '../fixtures/service.js';

const REQUEST = { publicUrl: 'https://patty.tailnet.ts.net', proxyPort: 51738, linger: false };

describe('install', () => {
  it('pins this version, writes the unit, records the manifest and starts the service', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore();
    const manifest = (await serviceControllers.install(serviceDepsWith({ host, store }), REQUEST))._unsafeUnwrap();
    expect(manifest).toMatchObject({ version: '2.0.0', nodePath: '/usr/local/bin/node', port: 3000, proxyPort: 51738 });
    expect(manifest.keyFile).toBeUndefined();
    expect(files.manifest).toEqual(manifest);
    expect(calls).toEqual(['install', 'start']);
  });

  it('runs under the service lock: a second install that waited finds the first and refuses', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'patty-service-lock-'));
    try {
      const { host } = fakeHost();
      const { store, files } = fakeStore();
      const lock = <T>(work: () => Promise<T>) =>
        withExclusiveLock(join(dir, 'service.lock'), { waitMs: 5000, retryMs: 10, timeoutMessage: 'timed out' }, work);
      const deps = serviceDepsWith({ host, store, withLock: lock });
      const outcomes = await Promise.all([
        serviceControllers.install(deps, REQUEST),
        serviceControllers.install(deps, REQUEST),
      ]);
      expect(outcomes.filter((outcome) => outcome.isOk())).toHaveLength(1);
      expect(outcomes.flatMap((outcome) => (outcome.isErr() ? [outcome.error.code] : []))).toEqual([
        ServiceErrorCode.enum.already_installed,
      ]);
      expect(files.pins).toEqual(['2.0.0']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([0, -1, 65536, 1.5])('refuses a main port no service can own (%s), touching nothing', async (port) => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore();
    const refused = await serviceControllers.install(serviceDepsWith({ host, store, port }), REQUEST);
    expect(refused._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.main_port_invalid, port });
    expect(calls).toEqual([]);
    expect(files.pins).toEqual([]);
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
    expect(installed._unsafeUnwrap().keyFile).toBe('/home/me/key');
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
      store: fakeStore(manifestAt('1.0.0')).store,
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

describe('update', () => {
  it('restarts a service already on the latest version, pinning nothing and keeping its folder', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('3.0.0'), { latest: '3.0.0' });
    files.copies.add(`${PINNED_ROOT}/2.0.0`);
    const updated = (await serviceControllers.update(serviceDepsWith({ host, store })))._unsafeUnwrap();
    expect(updated).toMatchObject({ from: '3.0.0', step: UpdateStep.enum.restart, to: manifestAt('3.0.0') });
    expect(calls).toEqual(['stop', 'start']);
    expect(files.pins).toEqual([]);
    expect([...files.copies].sort()).toEqual([`${PINNED_ROOT}/2.0.0`, `${PINNED_ROOT}/3.0.0`]);
    expect(files.manifest).toEqual(manifestAt('3.0.0'));
  });

  it('restarts a stopped service even when the platform refuses to stop what is not running', async () => {
    const { host, calls, state } = fakeHost(['stop']);
    const { store } = fakeStore(manifestAt('3.0.0'), { latest: '3.0.0' });
    expect((await serviceControllers.update(serviceDepsWith({ host, store }))).isOk()).toBe(true);
    expect(calls).toEqual(['stop', 'start']);
    expect(state.running).toBe(true);
  });

  it('reports a restart whose start fails, keeping the manifest', async () => {
    const { host } = fakeHost(['start']);
    const { store, files } = fakeStore(manifestAt('3.0.0'), { latest: '3.0.0' });
    const refused = await serviceControllers.update(serviceDepsWith({ host, store }));
    expect(refused._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.service_failed, reason: 'start failed' });
    expect(files.manifest).toEqual(manifestAt('3.0.0'));
  });

  it('refuses when npm’s latest is older than the installed version, naming both and touching nothing', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('3.0.0'), { latest: '2.5.0' });
    const refused = await serviceControllers.update(serviceDepsWith({ host, store }));
    expect(refused._unsafeUnwrapErr()).toEqual({
      code: ServiceErrorCode.enum.latest_is_older,
      installed: '3.0.0',
      latest: '2.5.0',
    });
    expect(calls).toEqual([]);
    expect(files.pins).toEqual([]);
  });

  it('pins a newer version beside the running copy, stops, moves onto it and keeps the previous copy', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'), { latest: '3.0.0' });
    const steps: string[] = [];
    const deps = serviceDepsWith({
      host,
      store: {
        ...store,
        pinVersion: (version) => (steps.push(`pin after [${calls.join(',')}]`), store.pinVersion(version)),
      },
    });
    const updated = (await serviceControllers.update(deps))._unsafeUnwrap();
    expect(updated.from).toBe('1.0.0');
    expect(updated.step).toBe(UpdateStep.enum.upgrade);
    expect(updated.to).toMatchObject({ version: '3.0.0', packageDir: `${PINNED_ROOT}/3.0.0` });
    expect(steps).toEqual(['pin after []']);
    expect(files.pins).toEqual(['3.0.0']);
    expect(calls).toEqual(['stop', 'install', 'start']);
    expect([...files.copies].sort()).toEqual([`${PINNED_ROOT}/1.0.0`, `${PINNED_ROOT}/3.0.0`]);
  });

  it('keeps the older copy when the new one is not running', async () => {
    const { host } = fakeHost(['start']);
    const { store, files } = fakeStore(manifestAt('1.0.0'), { latest: '3.0.0' });
    expect((await serviceControllers.update(serviceDepsWith({ host, store }))).isErr()).toBe(true);
    expect(files.copies).toContain(`${PINNED_ROOT}/1.0.0`);
  });

  it('says nothing is installed', async () => {
    const { host } = fakeHost();
    const refused = await serviceControllers.update(serviceDepsWith({ host, store: fakeStore().store }));
    expect(refused._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.not_installed);
  });

  it('refuses an unreadable manifest without stopping the service', async () => {
    const { host, calls } = fakeHost();
    const { store } = fakeStore(null, { unreadable: 'not JSON' });
    const refused = await serviceControllers.update(serviceDepsWith({ host, store }));
    expect(refused._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.manifest_unreadable, reason: 'not JSON' });
    expect(calls).toEqual([]);
  });
});

describe('prune across updates', () => {
  it('keeps the current and the previous pinned copy, and drops anything older', async () => {
    const { host } = fakeHost();
    const first = fakeStore(manifestAt('1.0.0'), { latest: '2.0.0' });
    await serviceControllers.update(serviceDepsWith({ host, store: first.store }));
    const second = fakeStore(first.files.manifest, { latest: '3.0.0' });
    second.files.copies = new Set(first.files.copies);
    await serviceControllers.update(serviceDepsWith({ host, store: second.store }));
    expect([...second.files.copies].sort()).toEqual([`${PINNED_ROOT}/2.0.0`, `${PINNED_ROOT}/3.0.0`]);
  });
});

describe('stopping', () => {
  const HELD = 'port 51738 still held';
  const held = async () => err<void, string>(HELD);

  it('waits for the proxy port to free after the OS says stopped, before anything else', async () => {
    const { host, calls } = fakeHost();
    const { store } = fakeStore(manifestAt('1.0.0'));
    const waitForPortFree = async (port: number) => {
      calls.push(`port ${port} free`);
      return ok<void, string>(undefined);
    };
    await serviceControllers.follow(serviceDepsWith({ host, store, waitForPortFree }), () => {
      calls.push('migrate');
      return okAsync<void, string>(undefined);
    });
    expect(calls.slice(0, 3)).toEqual(['stop', 'port 51738 free', 'migrate']);
  });

  it('never migrates while the stopped service still holds its port', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    const migrations: string[] = [];
    const outcome = await serviceControllers.follow(serviceDepsWith({ host, store, waitForPortFree: held }), () => {
      migrations.push('migrate');
      return okAsync<void, string>(undefined);
    });
    expect(outcome._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.service_failed, reason: HELD });
    expect(migrations).toEqual([]);
    expect(calls).toEqual(['stop']);
    expect(files.manifest?.version).toBe('1.0.0');
  });

  it('never installs a newer copy while the stopped service still holds its port', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'), { latest: '3.0.0' });
    expect((await serviceControllers.update(serviceDepsWith({ host, store, waitForPortFree: held }))).isErr()).toBe(
      true,
    );
    expect(calls).toEqual(['stop']);
    expect(files.manifest?.version).toBe('1.0.0');
  });

  it('remove waits for the port too, and skips that wait when the manifest that names it is unreadable', async () => {
    const waits: number[] = [];
    const waitForPortFree = async (port: number) => (waits.push(port), ok<void, string>(undefined));
    const found = fakeStore(manifestAt('1.0.0'));
    await serviceControllers.remove(serviceDepsWith({ host: fakeHost().host, store: found.store, waitForPortFree }));
    expect(waits).toEqual([manifestAt('1.0.0').proxyPort]);
    const unreadable = fakeStore(null, { unreadable: 'not JSON' });
    await serviceControllers.remove(
      serviceDepsWith({ host: fakeHost().host, store: unreadable.store, waitForPortFree }),
    );
    expect(waits).toEqual([manifestAt('1.0.0').proxyPort]);
  });

  it('fails a stop whose port stays held, going no further', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('3.0.0'), { latest: '3.0.0' });
    const refused = await serviceControllers.update(serviceDepsWith({ host, store, waitForPortFree: held }));
    expect(refused._unsafeUnwrapErr()).toEqual({
      code: ServiceErrorCode.enum.service_failed,
      reason: HELD,
    });
    expect(calls).toEqual(['stop']);
    expect(files.manifest?.version).toBe('3.0.0');
  });
});

describe('the service lock', () => {
  it.each([
    ['update', (deps: ServiceDeps) => serviceControllers.update(deps)],
    ['remove', (deps: ServiceDeps) => serviceControllers.remove(deps)],
  ] as const)('%s reads and touches nothing until it holds it', async (_name, run) => {
    const { host, calls } = fakeHost();
    const { store } = fakeStore(manifestAt('1.0.0'), { latest: '3.0.0' });
    const reads: string[] = [];
    const release = { open: () => undefined as void };
    const gate = new Promise<void>((resolve) => (release.open = resolve));
    const withLock: ServiceDeps['withLock'] = (work) => gate.then(work);
    const reading = { ...store, readManifest: () => (reads.push('read'), store.readManifest()) };
    const running = run(serviceDepsWith({ host, store: reading, withLock }));
    await sleep(10);
    expect(reads).toEqual([]);
    expect(calls).toEqual([]);
    release.open();
    expect((await running).isOk()).toBe(true);
    expect(reads).toEqual(['read']);
  });

  it('an update waiting for a stdio start’s follow reads the manifest that follow wrote', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'patty-service-lock-'));
    try {
      const { host, calls } = fakeHost();
      const { store, files } = fakeStore(manifestAt('1.0.0'), { latest: '2.0.0' });
      const lock = <T>(work: () => Promise<T>) =>
        withExclusiveLock(join(dir, 'service.lock'), { waitMs: 5000, retryMs: 10, timeoutMessage: 'timed out' }, work);
      const deps = serviceDepsWith({ host, store, withLock: lock });
      const following = serviceControllers.follow(deps, () => ResultAsync.fromSafePromise<void, string>(sleep(50)));
      await sleep(10);
      const updating = serviceControllers.update(deps);
      expect((await following)._unsafeUnwrap()).toBe(FollowOutcome.enum.followed);
      expect((await updating)._unsafeUnwrap().step).toBe(UpdateStep.enum.restart);
      expect(calls).toEqual(['stop', 'install', 'start', 'stop', 'start']);
      expect(files.manifest?.version).toBe('2.0.0');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('remove', () => {
  it('stops and unregisters the service and deletes its copies and manifest', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    expect((await serviceControllers.remove(serviceDepsWith({ host, store }))).isOk()).toBe(true);
    expect(calls).toEqual(['stop', 'remove']);
    expect(files.manifest).toBeNull();
    expect(files.copies.size).toBe(0);
  });

  it('removes a service that was already stopped', async () => {
    const { host } = fakeHost(['stop']);
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    expect((await serviceControllers.remove(serviceDepsWith({ host, store }))).isOk()).toBe(true);
    expect(files.manifest).toBeNull();
  });

  it('removes a service whose manifest is unreadable, from the unit path its platform gives', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(null, { unreadable: 'not JSON' });
    files.copies.add(`${PINNED_ROOT}/1.0.0`);
    expect((await serviceControllers.remove(serviceDepsWith({ host, store })))._unsafeUnwrap()).toBeNull();
    expect(calls).toEqual(['stop', 'remove']);
    expect(files.unreadable).toBeNull();
    expect(files.copies.size).toBe(0);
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

  it('reports an unreadable manifest as a state, with its reason', async () => {
    const deps = serviceDepsWith({ host: fakeHost().host, store: fakeStore(null, { unreadable: 'not JSON' }).store });
    expect(await serviceControllers.status(deps)).toMatchObject({
      state: ServiceState.enum.manifest_unreadable,
      observation: { installed: true, manifest: null, reason: 'not JSON' },
    });
  });

  it('reads the applied migration from the database the manifest records', async () => {
    const asked: string[] = [];
    const deps = serviceDepsWith({
      host: fakeHost().host,
      store: fakeStore(manifestAt('1.0.0', { dbPath: '/other/patty.db' })).store,
      databaseAppliedMigration: async (manifest) => (asked.push(manifest.dbPath), 100),
    });
    await serviceControllers.status(deps);
    expect(asked).toEqual(['/other/patty.db']);
  });

  it('compares the pinned copy with the database', async () => {
    const { host, state } = fakeHost();
    state.running = true;
    const deps = serviceDepsWith({ host, store: fakeStore(manifestAt('1.0.0')).store });
    expect((await serviceControllers.status(deps)).state).toBe(ServiceState.enum.current);
    const ahead = { ...deps, databaseAppliedMigration: async () => 200 };
    expect((await serviceControllers.status(ahead)).state).toBe(ServiceState.enum.older_than_database);
  });
});

describe('follow', () => {
  const migrated = () => okAsync<void, string>(undefined);

  it('stops an older service, migrates, pins this version and starts it again', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    const steps: string[] = [];
    const outcome = await serviceControllers.follow(serviceDepsWith({ host, store }), () => {
      steps.push(`migrate after ${calls.join(',')}`);
      return migrated();
    });
    expect(outcome._unsafeUnwrap()).toBe(FollowOutcome.enum.followed);
    expect(steps).toEqual(['migrate after stop']);
    expect(calls).toEqual(['stop', 'install', 'start']);
    expect(files.manifest?.version).toBe('2.0.0');
  });

  it('reports an unreadable manifest without touching the service or migrating', async () => {
    const { host, calls } = fakeHost();
    const { store } = fakeStore(null, { unreadable: 'not JSON' });
    const migrations: string[] = [];
    const outcome = await serviceControllers.follow(serviceDepsWith({ host, store }), () => {
      migrations.push('migrate');
      return migrated();
    });
    expect(outcome._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.manifest_unreadable);
    expect(calls).toEqual([]);
    expect(migrations).toEqual([]);
  });

  it('leaves a current service untouched, without taking the lock', async () => {
    const { host, calls } = fakeHost();
    const locked: string[] = [];
    const deps = serviceDepsWith({
      host,
      store: fakeStore(manifestAt('2.0.0')).store,
      withLock: (work) => {
        locked.push('lock');
        return work();
      },
    });
    expect((await serviceControllers.follow(deps, migrated))._unsafeUnwrap()).toBe(FollowOutcome.enum.current);
    expect(calls).toEqual([]);
    expect(locked).toEqual([]);
  });

  it('reports a failed step, leaving the service on its own manifest for status to call older', async () => {
    const { host } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'), { failPin: true });
    const failed = await serviceControllers.follow(serviceDepsWith({ host, store }), migrated);
    expect(failed._unsafeUnwrapErr()).toEqual({ code: ServiceErrorCode.enum.service_failed, reason: 'copy failed' });
    expect(files.manifest?.version).toBe('1.0.0');
  });

  describe('with two starts at once', () => {
    const dirs: string[] = [];
    afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

    it('upgrades once: the start that waited for the lock finds the service current', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'patty-service-lock-'));
      dirs.push(dir);
      const { host, calls } = fakeHost();
      const { store } = fakeStore(manifestAt('1.0.0'));
      const lock = <T>(work: () => Promise<T>) =>
        withExclusiveLock(join(dir, 'service.lock'), { waitMs: 5000, retryMs: 10, timeoutMessage: 'timed out' }, work);
      const migrations: string[] = [];
      const slowMigrate = () => {
        migrations.push('migrate');
        return ResultAsync.fromSafePromise<void, string>(sleep(50));
      };
      const deps = serviceDepsWith({ host, store, withLock: lock });
      const outcomes = await Promise.all([
        serviceControllers.follow(deps, slowMigrate),
        serviceControllers.follow(deps, slowMigrate),
      ]);
      expect(outcomes.map((outcome) => outcome._unsafeUnwrap()).sort()).toEqual([
        FollowOutcome.enum.current,
        FollowOutcome.enum.followed,
      ]);
      expect(migrations).toEqual(['migrate']);
      expect(calls).toEqual(['stop', 'install', 'start']);
    });
  });
});

describe('follow — a step that fails', () => {
  it.each([
    ['stop', ['stop'], []],
    ['start', ['stop', 'install', 'start'], ['migrate']],
  ] as const)('when %s fails, it reports it and goes no further', async (step, calls, migrations) => {
    const host = fakeHost([step]);
    host.state.running = true;
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    const migrated: string[] = [];
    const outcome = await serviceControllers.follow(serviceDepsWith({ host: host.host, store }), () => {
      migrated.push('migrate');
      return okAsync<void, string>(undefined);
    });
    expect(outcome._unsafeUnwrapErr()).toEqual({
      code: ServiceErrorCode.enum.service_failed,
      reason: `${step} failed`,
    });
    expect(host.calls).toEqual(calls);
    expect(migrated).toEqual(migrations);
    expect(files.manifest?.version).toBe(step === 'start' ? '2.0.0' : '1.0.0');
  });

  it('when the migration fails, pins nothing and leaves the service stopped', async () => {
    const host = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    const outcome = await serviceControllers.follow(serviceDepsWith({ host: host.host, store }), () =>
      errAsync('database is newer'),
    );
    expect(outcome._unsafeUnwrapErr()).toEqual({
      code: ServiceErrorCode.enum.service_failed,
      reason: 'database is newer',
    });
    expect(host.calls).toEqual(['stop']);
    expect(host.state.running).toBe(false);
    expect(files.copies.size).toBe(1);
  });

  it('when the copy fails, leaves the service stopped on its old manifest', async () => {
    const host = fakeHost();
    const { store } = fakeStore(manifestAt('1.0.0'), { failPin: true });
    await serviceControllers.follow(serviceDepsWith({ host: host.host, store }), () => okAsync(undefined));
    expect(host.calls).toEqual(['stop']);
  });
});

describe('update and remove — a step that fails', () => {
  it.each([
    ['its version cannot be asked', { failLatest: true }],
    ['it cannot be pinned', { failPin: true, latest: '3.0.0' }],
  ] as const)('keeps the service running when the latest version is out of reach: %s', async (_case, options) => {
    const host = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'), options);
    expect((await serviceControllers.update(serviceDepsWith({ host: host.host, store }))).isErr()).toBe(true);
    expect(host.calls).toEqual([]);
    expect(files.manifest?.version).toBe('1.0.0');
  });

  it('records the new manifest even when its start fails, so status reports it not running', async () => {
    const { store, files } = fakeStore(manifestAt('1.0.0'), { latest: '3.0.0' });
    await serviceControllers.update(serviceDepsWith({ host: fakeHost(['start']).host, store }));
    expect(files.manifest?.version).toBe('3.0.0');
  });

  it('keeps the manifest and copies when the OS refuses to unregister', async () => {
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    const removed = await serviceControllers.remove(serviceDepsWith({ host: fakeHost(['remove']).host, store }));
    expect(removed._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.service_failed);
    expect(files.manifest?.version).toBe('1.0.0');
    expect(files.copies.size).toBe(1);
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
