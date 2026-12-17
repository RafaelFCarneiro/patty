import { afterEach, describe, expect, it } from 'vitest';
import { hostingSetupOf } from '../../../src/composition/hosting.js';
import { loadConfig } from '../../../src/config.js';
import { assess } from '../../../src/logic/hosting.js';
import { HostingItem, HostingStatus, MAIN_CONNECTION } from '../../../src/models/hosting.js';
import { NO_SERVICE } from '../fixtures/service.js';

const ORIGINAL_ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

const configWith = (env: Record<string, string>) => {
  ['PATTY_AUTH', 'PUBLIC_URL', 'TRUST_PROXY', 'HOST', 'PATTY_PROXY_PORT'].forEach((name) => delete process.env[name]);
  Object.assign(process.env, env);
  return loadConfig();
};

describe('hostingSetupOf', () => {
  it('has no proxy without PATTY_PROXY_PORT, and requires sign-in by default', () => {
    expect(hostingSetupOf(configWith({}), { servesProxyListener: false })).toEqual({ authRequired: true });
  });

  it('says whether this process opens the proxy listener: only http mode does', () => {
    const env = { PATTY_PROXY_PORT: '51738', PUBLIC_URL: 'https://patty.tailnet.ts.net' };
    expect(hostingSetupOf(configWith(env), { servesProxyListener: false }).servesProxyListener).toBe(false);
    expect(hostingSetupOf(configWith(env), { servesProxyListener: true }).servesProxyListener).toBe(true);
  });

  it('carries the proxy listener, whose unset TRUST_PROXY the check finds ok', () => {
    const setup = hostingSetupOf(
      configWith({ PATTY_PROXY_PORT: '51738', PUBLIC_URL: 'https://patty.tailnet.ts.net' }),
      { servesProxyListener: true },
    );
    expect(setup.proxy).toEqual({ port: 51738, publicUrl: 'https://patty.tailnet.ts.net', trustProxy: 'loopback' });
    const report = assess({
      setup,
      connection: MAIN_CONNECTION,
      ownerClaimed: true,
      version: '1',
      service: NO_SERVICE,
    });
    expect(report.checks.find(({ item }) => item === HostingItem.enum.proxy_trust)?.status).toBe(HostingStatus.enum.ok);
  });
});
