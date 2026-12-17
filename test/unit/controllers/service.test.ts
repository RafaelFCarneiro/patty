import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { err, errAsync, okAsync, ResultAsync } from 'neverthrow';
import { sleep } from '../../../src/common/time.js';
import { afterEach, describe, expect, it } from 'vitest';
import * as serviceControllers from '../../../src/controllers/service.js';
import { withExclusiveLock } from '../../../src/diplomat/db/file-lock.js';
import { FollowOutcome, ServiceErrorCode, ServiceState } from '../../../src/models/service.js';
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

  it('refuses when a service is already installed', async () => {
    const { host } = fakeHost();
    const { store } = fakeStore(manifestAt('1.0.0'));
    const refused = await serviceControllers.install(serviceDepsWith({ host, store }), REQUEST);
    expect(refused._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.already_installed);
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
  it('pins the latest version, restarts onto it and prunes the older copy once it runs', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'), { latest: '3.0.0' });
    const updated = (await serviceControllers.update(serviceDepsWith({ host, store })))._unsafeUnwrap();
    expect(updated.from).toBe('1.0.0');
    expect(updated.to).toMatchObject({ version: '3.0.0', packageDir: `${PINNED_ROOT}/3.0.0` });
    expect(calls).toEqual(['stop', 'install', 'start']);
    expect([...files.copies]).toEqual([`${PINNED_ROOT}/3.0.0`]);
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
});

describe('remove', () => {
  it('stops and unregisters the service and deletes its copies and manifest', async () => {
    const { host, calls } = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    expect((await serviceControllers.remove({ host, store })).isOk()).toBe(true);
    expect(calls).toEqual(['stop', 'remove']);
    expect(files.manifest).toBeNull();
    expect(files.copies.size).toBe(0);
  });

  it('removes a service that was already stopped', async () => {
    const { host } = fakeHost(['stop']);
    const { store, files } = fakeStore(manifestAt('1.0.0'));
    expect((await serviceControllers.remove({ host, store })).isOk()).toBe(true);
    expect(files.manifest).toBeNull();
  });

  it('says nothing is installed', async () => {
    const refused = await serviceControllers.remove({ host: fakeHost().host, store: fakeStore().store });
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
  it('keeps the service running when the latest version cannot be fetched', async () => {
    const host = fakeHost();
    const { store, files } = fakeStore(manifestAt('1.0.0'), { failPin: true });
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
    const removed = await serviceControllers.remove({ host: fakeHost(['remove']).host, store });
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
