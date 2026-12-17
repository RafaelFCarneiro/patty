import { describe, expect, it } from 'vitest';
import { isOwnerOnlyMode } from '../../../../src/logic/key-import.js';
import {
  compareVersions,
  copiesToKeep,
  followableManifestOf,
  installRefusal,
  needsFollow,
  requiredManifestOf,
  standingOf,
  updateStepOf,
} from '../../../../src/logic/service/state.js';
import {
  ManifestReadKind,
  ServiceErrorCode,
  ServicePlatform,
  ServiceState,
  UpdateStep,
  type InstallFacts,
} from '../../../../src/models/service.js';
import { manifestAt, NO_SERVICE } from '../../fixtures/service.js';

describe('compareVersions', () => {
  it.each([
    ['1.2.3', '1.2.3', 0],
    ['1.2.3', '1.10.0', -1],
    ['2.0.0', '1.99.99', 1],
    ['2.0.0-beta.1', '2.0.0', -1],
    ['2.0.0', '2.0.0-beta.1', 1],
    ['1.0.0-rc.1', '1.0.0-rc.2', -1],
    ['1.0.0-rc.10', '1.0.0-rc.9', 1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['1.0.0-1', '1.0.0-alpha', -1],
    ['0.0.0-development', '0.0.1', -1],
  ])('orders %s against %s as %i', (left, right, expected) => {
    expect(compareVersions(left, right)).toBe(expected);
  });
});

describe('needsFollow', () => {
  const own = { version: '2.0.0', dbPath: '/data/patty.db' };

  it('follows an installed service older than this version, on the same database', () => {
    expect(needsFollow(manifestAt('1.9.0'), own)).toBe(true);
  });

  it('leaves alone no service, a current one, a newer one, and one on another database', () => {
    expect(needsFollow(null, own)).toBe(false);
    expect(needsFollow(manifestAt('2.0.0'), own)).toBe(false);
    expect(needsFollow(manifestAt('2.1.0'), own)).toBe(false);
    expect(needsFollow(manifestAt('1.9.0'), { ...own, dbPath: '/tmp/demo.db' })).toBe(false);
  });
});

describe('standingOf', () => {
  const observed = (running: boolean, databaseAppliedMigration: number | undefined) =>
    ({
      installed: true,
      manifest: manifestAt('2.0.0'),
      running,
      pinnedNewestMigration: 100,
      databaseAppliedMigration,
    }) as const;

  it.each([
    ['not installed', NO_SERVICE, ServiceState.enum.not_installed],
    ['running and current', observed(true, 100), ServiceState.enum.current],
    ['running on a database it has never seen', observed(true, undefined), ServiceState.enum.current],
    ['older than its database, running or not', observed(true, 200), ServiceState.enum.older_than_database],
    ['stopped and current', observed(false, 100), ServiceState.enum.not_running],
    ['stopped and older', observed(false, 200), ServiceState.enum.older_than_database],
    ['unreadable', { installed: true, manifest: null, reason: 'not JSON' }, ServiceState.enum.manifest_unreadable],
  ] as const)('is %s', (_name, observation, state) => {
    expect(standingOf(observation)).toBe(state);
  });
});

describe('requiredManifestOf and followableManifestOf', () => {
  const absent = { kind: ManifestReadKind.enum.absent } as const;
  const unreadable = { kind: ManifestReadKind.enum.unreadable, reason: 'not JSON' } as const;
  const found = { kind: ManifestReadKind.enum.found, manifest: manifestAt('1.0.0') } as const;

  it('a step that needs the manifest refuses none and an unreadable one', () => {
    expect(requiredManifestOf(absent)._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.not_installed);
    expect(requiredManifestOf(unreadable)._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.manifest_unreadable);
    expect(requiredManifestOf(found)._unsafeUnwrap()).toEqual(manifestAt('1.0.0'));
  });

  it('following finds nothing to follow without a service, and refuses an unreadable manifest', () => {
    expect(followableManifestOf(absent)._unsafeUnwrap()).toBeNull();
    expect(followableManifestOf(unreadable)._unsafeUnwrapErr().code).toBe(ServiceErrorCode.enum.manifest_unreadable);
    expect(followableManifestOf(found)._unsafeUnwrap()).toEqual(manifestAt('1.0.0'));
  });
});

describe('updateStepOf', () => {
  it('restarts on the same version and upgrades to a newer one', () => {
    expect(updateStepOf('2.0.0', '2.0.0')._unsafeUnwrap()).toBe(UpdateStep.enum.restart);
    expect(updateStepOf('2.0.0', '2.1.0')._unsafeUnwrap()).toBe(UpdateStep.enum.upgrade);
  });

  it('refuses an older latest, naming both versions', () => {
    expect(updateStepOf('2.1.0', '2.0.0')._unsafeUnwrapErr()).toEqual({
      code: ServiceErrorCode.enum.latest_is_older,
      installed: '2.1.0',
      latest: '2.0.0',
    });
  });
});

describe('copiesToKeep', () => {
  it('keeps the current and the previous copy, once when they are the same', () => {
    expect(copiesToKeep(manifestAt('3.0.0'), manifestAt('2.0.0'))).toEqual([
      manifestAt('3.0.0').packageDir,
      manifestAt('2.0.0').packageDir,
    ]);
    expect(copiesToKeep(manifestAt('3.0.0'), manifestAt('3.0.0'))).toEqual([manifestAt('3.0.0').packageDir]);
  });
});

describe('installRefusal', () => {
  const facts = (overrides: Partial<InstallFacts> = {}): InstallFacts => ({
    platform: ServicePlatform.enum.launchd,
    ownerClaimed: true,
    manifest: { kind: ManifestReadKind.enum.absent },
    mainPort: 51737,
    keychainHoldsKey: true,
    ...overrides,
  });
  const request = { publicUrl: 'https://patty.tailnet.ts.net', proxyPort: 51738 };
  const codeOf = (f: InstallFacts, r: Parameters<typeof installRefusal>[1] = request) => installRefusal(f, r)?.code;

  it('lets an install with an owner and a keychain go ahead', () => {
    expect(installRefusal(facts(), request)).toBeNull();
  });

  it('refuses a second install, naming the installed version', () => {
    const found = { kind: ManifestReadKind.enum.found, manifest: manifestAt('1.0.0') };
    expect(installRefusal(facts({ manifest: found }), request)).toMatchObject({
      code: ServiceErrorCode.enum.already_installed,
      version: '1.0.0',
    });
  });

  it('refuses an install over a manifest it cannot read, with that reason', () => {
    const unreadable = { kind: ManifestReadKind.enum.unreadable, reason: 'not JSON' };
    expect(installRefusal(facts({ manifest: unreadable }), request)).toEqual({
      code: ServiceErrorCode.enum.manifest_unreadable,
      reason: 'not JSON',
    });
  });

  it('refuses the main port as the proxy listener’s', () => {
    expect(installRefusal(facts(), { ...request, proxyPort: 51737 })).toEqual({
      code: ServiceErrorCode.enum.proxy_port_is_main_port,
      port: 51737,
    });
  });

  it('refuses without an owner login, since the proxy listener would stay closed', () => {
    expect(codeOf(facts({ ownerClaimed: false }))).toBe(ServiceErrorCode.enum.owner_missing);
  });

  it('asks for the key choice before the owner, which cannot be read without a key', () => {
    expect(codeOf(facts({ ownerClaimed: false, keychainHoldsKey: false }))).toBe(
      ServiceErrorCode.enum.key_choice_needed,
    );
  });

  it('asks for the key file choice when the keychain holds no key the service would find', () => {
    expect(codeOf(facts({ keychainHoldsKey: false }))).toBe(ServiceErrorCode.enum.key_choice_needed);
    expect(codeOf(facts({ keychainHoldsKey: false }), { ...request, keyFile: '/k' })).toBeUndefined();
  });

  it('on systemd asks about lingering first, and lingering needs a key file', () => {
    const systemd = facts({ platform: ServicePlatform.enum.systemd });
    expect(codeOf(systemd)).toBe(ServiceErrorCode.enum.linger_choice_needed);
    expect(codeOf(systemd, { ...request, linger: false })).toBeUndefined();
    expect(codeOf(systemd, { ...request, linger: true })).toBe(ServiceErrorCode.enum.key_choice_needed);
    expect(codeOf(systemd, { ...request, linger: true, keyFile: '/k' })).toBeUndefined();
  });
});

describe('isOwnerOnlyMode', () => {
  it('accepts a file only its owner can read', () => {
    expect(isOwnerOnlyMode(0o100600)).toBe(true);
    expect(isOwnerOnlyMode(0o100400)).toBe(true);
  });

  it('refuses one its group or others can read', () => {
    expect(isOwnerOnlyMode(0o100640)).toBe(false);
    expect(isOwnerOnlyMode(0o100604)).toBe(false);
  });
});
