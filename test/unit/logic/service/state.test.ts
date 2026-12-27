import { describe, expect, it } from 'vitest';
import { isOwnerOnlyMode } from '../../../../src/logic/key-import.js';
import {
  compareVersions,
  installRefusal,
  ownerRefusal,
  isNewerPublished,
  isInstalledOn,
  standingOf,
} from '../../../../src/logic/service/state.js';
import {
  ManifestReadKind,
  ServiceErrorCode,
  ServicePlatform,
  ServiceState,
  type InstallFacts,
  type ServiceObservation,
} from '../../../../src/models/service.js';
import { manifestWith, NO_SERVICE } from '../../fixtures/service.js';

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

const INSTALLED = {
  installed: true,
  manifest: manifestWith(),
  running: false,
  version: undefined,
  waiting: false,
} as const satisfies ServiceObservation;

describe('standingOf', () => {
  it.each([
    [NO_SERVICE, ServiceState.enum.not_installed],
    [{ ...INSTALLED, running: true, version: '2.0.0' }, ServiceState.enum.running],
    [{ ...INSTALLED, manifest: null, running: true }, ServiceState.enum.running],
    [{ ...INSTALLED, running: true, version: '2.0.0', waiting: true }, ServiceState.enum.waiting_for_newer],
    [INSTALLED, ServiceState.enum.not_running],
  ] as const)('%o is %s', (observation, state) => {
    expect(standingOf(observation)).toBe(state);
  });
});

describe('isNewerPublished', () => {
  it('hands over when npm publishes a newer version', () => {
    expect(isNewerPublished('2.0.0', '2.1.0')).toBe(true);
  });

  it.each([['2.0.0'], ['1.9.9'], ['2.0.0-rc.1']])('stays on npm’s %s', (latest) => {
    expect(isNewerPublished('2.0.0', latest)).toBe(false);
  });
});

describe('installRefusal', () => {
  const facts = (overrides: Partial<InstallFacts> = {}): InstallFacts => ({
    platform: ServicePlatform.enum.launchd,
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

  it('refuses a second install', () => {
    const found = { kind: ManifestReadKind.enum.found, manifest: manifestWith() };
    expect(installRefusal(facts({ manifest: found }), request)).toEqual({
      code: ServiceErrorCode.enum.already_installed,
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
    expect(ownerRefusal(false)?.code).toBe(ServiceErrorCode.enum.owner_missing);
    expect(ownerRefusal(true)).toBeNull();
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

describe('isInstalledOn', () => {
  const found = (port: number) => ({ kind: ManifestReadKind.enum.found, manifest: manifestWith({ port }) });
  const foundProxy = (proxyPort: number) => ({
    kind: ManifestReadKind.enum.found,
    manifest: manifestWith({ proxyPort }),
  });

  it.each([
    ['no service is installed', { kind: ManifestReadKind.enum.absent }, false],
    ['the manifest names this port', found(51737), true],
    ['the manifest names this port for the proxy listener', foundProxy(51737), true],
    ['the manifest names other ports', found(51738), false],
    ['the manifest cannot be read', { kind: ManifestReadKind.enum.unreadable, reason: 'not JSON' }, true],
  ])('when %s, answers for port 51737', (_case, read, expected) => {
    expect(isInstalledOn(read, 51737)).toBe(expected);
  });
});
