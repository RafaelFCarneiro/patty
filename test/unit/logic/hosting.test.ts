import { describe, expect, it } from 'vitest';
import { PROXY_PORT_ENV_VAR } from '../../../src/models/proxy-listener.js';
import { assess, MESSAGES, openWriteConditions } from '../../../src/logic/hosting.js';
import {
  type HostingCheck,
  type HostingFacts,
  HostingItem,
  HostingRemedy,
  HostingStatus,
  HostingVia,
  LOCAL_CONNECTION,
  MAIN_CONNECTION,
  WriteCondition,
} from '../../../src/models/hosting.js';
import { SERVICE_REINSTALL_STEP } from '../../../src/models/service.js';
import { manifestWith, NO_SERVICE } from '../fixtures/service.js';

const PUBLIC_URL = 'https://patty.tailnet.ts.net';
const PROXY = { port: 51738, publicUrl: PUBLIC_URL, trustProxy: 'loopback' as boolean | string };

const facts = (overrides: Partial<HostingFacts> = {}): HostingFacts => ({
  setup: { authRequired: true, proxy: PROXY, servesProxyListener: true },
  connection: { via: HostingVia.enum.proxy, requestHost: new URL(PUBLIC_URL).host },
  ownerClaimed: true,
  version: '1.2.3',
  service: NO_SERVICE,
  ...overrides,
});

const itemOf = (report: ReturnType<typeof assess>, item: HostingItem): HostingCheck => {
  const found = report.checks.find((check) => check.item === item);
  if (found === undefined) throw new Error(`no ${item} check`);
  return found;
};

describe('assess', () => {
  it('answers every item once, in order, and says where the request arrived', () => {
    const report = assess(facts());
    expect(report.via).toBe(HostingVia.enum.proxy);
    expect(report.checks.map(({ item }) => item)).toEqual(HostingItem.options);
  });

  it('is all ok for the documented shape, reached through its PUBLIC_URL', () => {
    expect(assess(facts()).checks.every(({ status }) => status === HostingStatus.enum.ok)).toBe(true);
    expect(assess(facts()).checks.every(({ remedy }) => remedy === undefined)).toBe(true);
  });

  describe('auth', () => {
    it.each([
      ['with a proxy listener', { authRequired: false, proxy: PROXY }],
      ['without one', { authRequired: false }],
    ])('fails when sign-in is off %s, saying hosting needs it on', (_case, setup) => {
      const check = itemOf(assess(facts({ setup })), HostingItem.enum.auth);
      expect(check).toEqual({
        item: HostingItem.enum.auth,
        status: HostingStatus.enum.fail,
        message: MESSAGES.authDisabled,
        remedy: HostingRemedy.enum.require_auth,
      });
      expect(check.message).toContain('Hosting needs it on');
      expect(check.message).toContain('act as its owner');
    });

    it('with no owner and a proxy listener, says where to create it, to restart in http mode, and why', () => {
      const check = itemOf(assess(facts({ ownerClaimed: false })), HostingItem.enum.auth);
      expect(check).toEqual({
        item: HostingItem.enum.auth,
        status: HostingStatus.enum.fail,
        message: MESSAGES.ownerMissingWithProxy,
        remedy: HostingRemedy.enum.claim_owner,
      });
      expect(check.message).toContain('/ui on the main port');
      expect(check.message).toContain('then restart PATTY in http mode');
      expect(check.message).toContain('proxy listener stays closed');
    });

    it('with no owner and no proxy listener, says where to create it, with no restart and no listener', () => {
      const check = itemOf(
        assess(facts({ ownerClaimed: false, setup: { authRequired: true } })),
        HostingItem.enum.auth,
      );
      expect(check).toMatchObject({ message: MESSAGES.ownerMissing, remedy: HostingRemedy.enum.claim_owner });
      expect(check.message).toContain('/ui on the main port');
      expect(check.message).not.toContain('restart');
      expect(check.message).not.toContain('proxy listener');
    });
  });

  describe('public_url', () => {
    const arrivedAs = (requestHost?: string) =>
      itemOf(assess(facts({ connection: { via: HostingVia.enum.proxy, requestHost } })), HostingItem.enum.public_url);

    it.each([
      ['the forwarded host alone', 'patty.tailnet.ts.net'],
      ['the forwarded host with a port, in another case', 'PATTY.tailnet.ts.net:443'],
    ])('is ok when the request arrived as PUBLIC_URL’s host: %s', (_case, host) => {
      expect(arrivedAs(host)).toMatchObject({ status: HostingStatus.enum.ok });
      expect(arrivedAs(host).message).toBe(MESSAGES.arrivedThrough(PUBLIC_URL));
    });

    it('compares hostnames only, so a port on either side does not matter', () => {
      const setup = { authRequired: true, proxy: { ...PROXY, publicUrl: 'https://patty.tailnet.ts.net:8443' } };
      const arrived = (requestHost: string) =>
        itemOf(
          assess(facts({ setup, connection: { via: HostingVia.enum.proxy, requestHost } })),
          HostingItem.enum.public_url,
        );
      expect(arrived('patty.tailnet.ts.net:8443').status).toBe(HostingStatus.enum.ok);
      expect(arrived('patty.tailnet.ts.net').status).toBe(HostingStatus.enum.ok);
    });

    it('takes a loopback host as not compared even when PUBLIC_URL is loopback itself', () => {
      const setup = { authRequired: true, proxy: { ...PROXY, publicUrl: 'http://127.0.0.1:51738' } };
      const check = itemOf(
        assess(facts({ setup, connection: { via: HostingVia.enum.proxy, requestHost: '127.0.0.1:51738' } })),
        HostingItem.enum.public_url,
      );
      expect(check).toMatchObject({
        status: HostingStatus.enum.ok,
        message: MESSAGES.arrivalUnknown('127.0.0.1', 'http://127.0.0.1:51738'),
      });
    });

    it('warns when the forwarded host differs from PUBLIC_URL’s', () => {
      const check = arrivedAs('other.example');
      expect(check).toMatchObject({ status: HostingStatus.enum.warn, remedy: HostingRemedy.enum.set_public_url });
      expect(check.message).toBe(MESSAGES.arrivedAs('other.example', PUBLIC_URL));
    });

    it.each(['127.0.0.1:51738', 'localhost:51738', '[::1]:51738'])(
      'is ok, never a mismatch, when the proxy forwarded only the loopback host %s',
      (host) => {
        const check = arrivedAs(host);
        expect(check).toMatchObject({ status: HostingStatus.enum.ok });
        expect(check.remedy).toBeUndefined();
        expect(check.message).toContain("didn't say which address");
        expect(check.message).toContain(PUBLIC_URL);
      },
    );

    it.each([undefined, 'user@host/path'])('warns when the request names no usable host (%s)', (host) => {
      expect(arrivedAs(host)).toMatchObject({
        status: HostingStatus.enum.warn,
        remedy: HostingRemedy.enum.set_public_url,
      });
    });

    it.each([HostingVia.enum.stdio, HostingVia.enum.main])(
      'over %s checks the configuration only, and says to ask through the remote connection',
      (via) => {
        const check = itemOf(assess(facts({ connection: { via } })), HostingItem.enum.public_url);
        expect(check).toMatchObject({
          status: HostingStatus.enum.warn,
          remedy: HostingRemedy.enum.check_through_remote,
        });
        expect(check.message).toContain(PUBLIC_URL);
      },
    );

    it('fails when the proxy listener has no PUBLIC_URL', () => {
      const setup = { authRequired: true, proxy: { ...PROXY, publicUrl: undefined } };
      expect(itemOf(assess(facts({ setup })), HostingItem.enum.public_url)).toMatchObject({
        status: HostingStatus.enum.fail,
        remedy: HostingRemedy.enum.set_public_url,
      });
    });
  });

  describe('proxy_trust', () => {
    it.each([
      [true, MESSAGES.trustTrue],
      [false, MESSAGES.trustOff],
    ])('warns when TRUST_PROXY is %s, naming its real effect and no rate limit', (trustProxy, message) => {
      expect(message).not.toMatch(/rate/i);
      expect(message).toContain('PUBLIC_URL check');
      const setup = { authRequired: true, proxy: { ...PROXY, trustProxy } };
      expect(itemOf(assess(facts({ setup })), HostingItem.enum.proxy_trust)).toEqual({
        item: HostingItem.enum.proxy_trust,
        status: HostingStatus.enum.warn,
        message,
        remedy: HostingRemedy.enum.set_trust_proxy_loopback,
      });
    });

    it('warns about another address list, naming it and loopback', () => {
      const setup = { authRequired: true, proxy: { ...PROXY, trustProxy: '10.0.0.0/8' } };
      const check = itemOf(assess(facts({ setup })), HostingItem.enum.proxy_trust);
      expect(check.status).toBe(HostingStatus.enum.warn);
      expect(check.message).toContain('10.0.0.0/8');
      expect(check.message).toContain('loopback');
    });
  });

  it.each([HostingItem.enum.public_url, HostingItem.enum.proxy_trust, HostingItem.enum.proxy_surface])(
    'warns at %s when no proxy listener is configured',
    (item) => {
      const report = assess(facts({ setup: { authRequired: true }, connection: { via: HostingVia.enum.stdio } }));
      expect(itemOf(report, item)).toEqual({
        item,
        status: HostingStatus.enum.warn,
        message: MESSAGES.noProxy,
        remedy: HostingRemedy.enum.set_proxy_port,
      });
    },
  );

  describe('proxy_surface', () => {
    it('is ok through the proxy listener, the one place that proves it open', () => {
      expect(itemOf(assess(facts()), HostingItem.enum.proxy_surface)).toEqual({
        item: HostingItem.enum.proxy_surface,
        status: HostingStatus.enum.ok,
        message: MESSAGES.surfaceServing(PROXY.port),
      });
    });

    it.each([
      [HostingVia.enum.stdio, MESSAGES.surfaceFromStdio(PROXY.port)],
      [HostingVia.enum.main, MESSAGES.surfaceFromMain(PROXY.port)],
    ])('over %s reports the listener configured but unverified, never serving', (via, message) => {
      expect(message).toContain('Ask again through the remote connection');
      expect(message).not.toContain('serves MCP');
      expect(message).toContain('stdio');
      expect(itemOf(assess(facts({ connection: { via } })), HostingItem.enum.proxy_surface)).toEqual({
        item: HostingItem.enum.proxy_surface,
        status: HostingStatus.enum.warn,
        message,
        remedy: HostingRemedy.enum.check_through_remote,
      });
    });
  });

  it('without the proxy listener, names the setting and says a proxy on the main port reaches all of it', () => {
    const report = assess(facts({ setup: { authRequired: true }, connection: { via: HostingVia.enum.main } }));
    const message = itemOf(report, HostingItem.enum.proxy_surface).message;
    expect(message).toContain(PROXY_PORT_ENV_VAR);
    expect(message).toContain('reach all of it');
    expect(message).not.toMatch(/nothing/i);
  });

  it('reports the version', () => {
    expect(itemOf(assess(facts()), HostingItem.enum.version).message).toContain('1.2.3');
  });

  it('reports the write conditions still open, and that writes through the proxy are refused until they hold', () => {
    const report = assess(facts());
    expect(report.openWriteConditions).toEqual([WriteCondition.enum.dashboards_sandboxed]);
    const check = itemOf(report, HostingItem.enum.proxy_writes);
    expect(check.status).toBe(HostingStatus.enum.ok);
    report.openWriteConditions.forEach((condition) => expect(check.message).toContain(condition));
  });
});

describe('openWriteConditions', () => {
  it('counts records as marked untrusted', () => {
    expect(openWriteConditions()).not.toContain(WriteCondition.enum.records_marked_untrusted);
  });

  it('counts deletes as bound to their preview, so only the dashboards stay open', () => {
    expect(openWriteConditions()).toEqual([WriteCondition.enum.dashboards_sandboxed]);
  });
});

describe('the service item', () => {
  const observed = (running: boolean, version: string | undefined = undefined, waiting = false) =>
    ({ installed: true, manifest: manifestWith(), running, version, waiting }) as const;
  const serviceOf = (overrides: Partial<HostingFacts>) => itemOf(assess(facts(overrides)), HostingItem.enum.service);

  it('is ok with no service and no proxy listener', () => {
    expect(serviceOf({ setup: { authRequired: true } })).toEqual({
      item: HostingItem.enum.service,
      status: HostingStatus.enum.ok,
      message: MESSAGES.serviceAbsent,
    });
  });

  it('is ok with no service when this http process serves the proxy listener', () => {
    expect(serviceOf({})).toMatchObject({ status: HostingStatus.enum.ok, message: MESSAGES.serviceAbsentServing });
    expect(serviceOf({ connection: MAIN_CONNECTION }).status).toBe(HostingStatus.enum.ok);
  });

  it('warns through a stdio sidecar with a proxy listener and no service: the sidecar never opens it', () => {
    const sidecar = { authRequired: true, proxy: PROXY, servesProxyListener: false };
    expect(serviceOf({ setup: sidecar, connection: MAIN_CONNECTION })).toMatchObject({
      status: HostingStatus.enum.warn,
      message: MESSAGES.serviceAbsentWithProxy,
      remedy: HostingRemedy.enum.install_service,
    });
  });

  it('warns from stdio with a proxy listener and no service, which nothing then serves', () => {
    const stdio = { authRequired: true, proxy: PROXY, servesProxyListener: false };
    expect(serviceOf({ setup: stdio, connection: LOCAL_CONNECTION })).toMatchObject({
      status: HostingStatus.enum.warn,
      message: MESSAGES.serviceAbsentWithProxy,
      remedy: HostingRemedy.enum.install_service,
    });
  });

  it('is ok when running, naming the version it reports', () => {
    expect(serviceOf({ service: observed(true, '2.1.0') })).toEqual({
      item: HostingItem.enum.service,
      status: HostingStatus.enum.ok,
      message: MESSAGES.serviceRunning('2.1.0'),
    });
    expect(MESSAGES.serviceRunning('2.1.0')).toContain('2.1.0');
    expect(MESSAGES.serviceRunning('2.1.0')).not.toContain('updates itself');
  });

  it('is ok when running even if it did not say its version', () => {
    expect(serviceOf({ service: observed(true) })).toMatchObject({
      status: HostingStatus.enum.ok,
      message: MESSAGES.serviceRunning(undefined),
    });
  });

  it('warns when installed but not running, with removing and installing again as the fix', () => {
    const check = serviceOf({ service: observed(false) });
    expect(check).toEqual({
      item: HostingItem.enum.service,
      status: HostingStatus.enum.warn,
      message: MESSAGES.serviceStopped,
      remedy: HostingRemedy.enum.reinstall_service,
    });
    expect(check.message).toContain(SERVICE_REINSTALL_STEP);
  });

  it('warns with nothing to do while it waits for a newer version, naming its own', () => {
    expect(serviceOf({ service: observed(true, '2.0.0', true) })).toEqual({
      item: HostingItem.enum.service,
      status: HostingStatus.enum.warn,
      message: MESSAGES.serviceWaiting('2.0.0'),
    });
    expect(MESSAGES.serviceWaiting('2.0.0')).toContain('2.0.0');
  });

  it.each([true, false])('warns of a manifest that cannot be read, running: %s, with the repair', (running) => {
    const unreadable = { installed: true, manifest: null, running, version: undefined, waiting: false } as const;
    expect(serviceOf({ service: unreadable })).toEqual({
      item: HostingItem.enum.service,
      status: HostingStatus.enum.warn,
      message: MESSAGES.serviceUnreadable,
      remedy: HostingRemedy.enum.reinstall_service,
    });
  });
});
