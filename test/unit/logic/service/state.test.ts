import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  installRefusal,
  isOwnerOnlyMode,
  needsFollow,
  standingOf,
  type InstallFacts,
} from '../../../../src/logic/service/state.js';
import { ServiceErrorCode, ServicePlatform, ServiceState } from '../../../../src/models/service.js';
import { manifestAt, NO_SERVICE } from '../../fixtures/service.js';

describe('compareVersions', () => {
  it.each([
    ['1.2.3', '1.2.3', 0],
    ['1.2.3', '1.10.0', -1],
    ['2.0.0', '1.99.99', 1],
    ['2.0.0-beta.1', '2.0.0', -1],
    ['2.0.0', '2.0.0-beta.1', 1],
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
  ] as const)('is %s', (_name, observation, state) => {
    expect(standingOf(observation)).toBe(state);
  });
});

describe('installRefusal', () => {
  const facts = (overrides: Partial<InstallFacts> = {}): InstallFacts => ({
    platform: ServicePlatform.enum.launchd,
    ownerClaimed: true,
    installedVersion: null,
    keychainAvailable: true,
    ...overrides,
  });
  const request = { publicUrl: 'https://patty.tailnet.ts.net', proxyPort: 51738 };
  const codeOf = (f: InstallFacts, r: Parameters<typeof installRefusal>[1] = request) => installRefusal(f, r)?.code;

  it('lets an install with an owner and a keychain go ahead', () => {
    expect(installRefusal(facts(), request)).toBeNull();
  });

  it('refuses a second install, naming the installed version', () => {
    expect(installRefusal(facts({ installedVersion: '1.0.0' }), request)).toMatchObject({
      code: ServiceErrorCode.enum.already_installed,
      version: '1.0.0',
    });
  });

  it('refuses without an owner login, since the proxy listener would stay closed', () => {
    expect(codeOf(facts({ ownerClaimed: false }))).toBe(ServiceErrorCode.enum.owner_missing);
  });

  it('asks for the key file choice when no keychain answers', () => {
    expect(codeOf(facts({ keychainAvailable: false }))).toBe(ServiceErrorCode.enum.key_choice_needed);
    expect(codeOf(facts({ keychainAvailable: false }), { ...request, keyFile: '/k' })).toBeUndefined();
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
