import {
  type HostingCheck,
  type HostingFacts,
  HostingItem,
  type HostingRemedy,
  type HostingReport,
  type HostingSetup,
  HostingRemedy as Remedy,
  HostingStatus,
  HostingVia,
  WRITE_CONDITIONS_MET,
  WriteCondition,
} from '../models/hosting.js';
import { DEFAULT_PROXY_TRUST, PROXY_PORT_ENV_VAR } from '../models/proxy-listener.js';
import { PRODUCT_NAME } from '../models/package.js';

type Proxy = NonNullable<HostingSetup['proxy']>;

export const MESSAGES = {
  authDisabled:
    'Sign-in is off (PATTY_AUTH=disabled): anyone who reaches this instance acts as its owner. Remove PATTY_AUTH.',
  ownerMissing:
    'No owner login exists yet, so the proxy listener stays closed. Create it on this computer, then restart.',
  authOk: 'Sign-in is required and the owner login exists.',
  noProxy: `No proxy listener is configured (${PROXY_PORT_ENV_VAR}), so nothing here is reachable through a proxy.`,
  noPublicUrl: 'The proxy listener has no PUBLIC_URL, the address the proxy publishes.',
  trustTrue: 'TRUST_PROXY=true believes any forwarding header, so a forged one escapes the rate limit.',
  trustOff: "TRUST_PROXY is off, so every client shares the proxy's address and one rate-limit bucket.",
} as const;

const check = (item: HostingItem, status: HostingStatus, message: string, remedy?: HostingRemedy): HostingCheck =>
  remedy === undefined ? { item, status, message } : { item, status, message, remedy };

const ok = (item: HostingItem, message: string): HostingCheck => check(item, HostingStatus.enum.ok, message);
const warn = (item: HostingItem, message: string, remedy: HostingRemedy): HostingCheck =>
  check(item, HostingStatus.enum.warn, message, remedy);
const fail = (item: HostingItem, message: string, remedy: HostingRemedy): HostingCheck =>
  check(item, HostingStatus.enum.fail, message, remedy);

const authCheck = ({ setup, ownerClaimed }: HostingFacts): HostingCheck => {
  const item = HostingItem.enum.auth;
  if (!setup.authRequired) return fail(item, MESSAGES.authDisabled, Remedy.enum.require_auth);
  if (!ownerClaimed) return fail(item, MESSAGES.ownerMissing, Remedy.enum.claim_owner);
  return ok(item, MESSAGES.authOk);
};

const publicUrlCheck = (proxy: Proxy, { connection }: HostingFacts): HostingCheck => {
  const item = HostingItem.enum.public_url;
  if (proxy.publicUrl === undefined) return fail(item, MESSAGES.noPublicUrl, Remedy.enum.set_public_url);
  if (connection.via !== HostingVia.enum.proxy) {
    return warn(
      item,
      `Checked from this computer: PUBLIC_URL is ${proxy.publicUrl}. Ask again through the remote connection to ` +
        'check that requests arrive through it.',
      Remedy.enum.check_through_remote,
    );
  }
  return connection.requestOrigin === proxy.publicUrl
    ? ok(item, `This request arrived through PUBLIC_URL (${proxy.publicUrl}).`)
    : warn(
        item,
        `This request arrived as ${connection.requestOrigin ?? 'an unknown origin'}, but PUBLIC_URL is ` +
          `${proxy.publicUrl}. Set PUBLIC_URL to the address the proxy publishes.`,
        Remedy.enum.set_public_url,
      );
};

const trustMessage = (trustProxy: Proxy['trustProxy']): string => {
  if (trustProxy === true) return MESSAGES.trustTrue;
  if (trustProxy === false || trustProxy === undefined) return MESSAGES.trustOff;
  return `TRUST_PROXY=${trustProxy}: for a proxy on this machine, such as Tailscale Serve, use ${DEFAULT_PROXY_TRUST}.`;
};

const proxyTrustCheck = ({ trustProxy }: Proxy): HostingCheck =>
  trustProxy === DEFAULT_PROXY_TRUST
    ? ok(HostingItem.enum.proxy_trust, `The proxy listener trusts ${DEFAULT_PROXY_TRUST} only.`)
    : warn(HostingItem.enum.proxy_trust, trustMessage(trustProxy), Remedy.enum.set_trust_proxy_loopback);

const proxySurfaceCheck = ({ port }: Proxy): HostingCheck =>
  ok(HostingItem.enum.proxy_surface, `The proxy listener (port ${port}) serves MCP and its discovery documents only.`);

export const openWriteConditions = (): WriteCondition[] =>
  WriteCondition.options.filter((condition) => !WRITE_CONDITIONS_MET[condition]);

const proxyWritesCheck = (open: readonly WriteCondition[]): HostingCheck =>
  ok(
    HostingItem.enum.proxy_writes,
    open.length === 0
      ? "Writes through the proxy listener follow the token's scope."
      : `Writes through the proxy listener are refused until these hold: ${open.join(', ')}.`,
  );

const proxyChecks = (facts: HostingFacts): HostingCheck[] => {
  const proxy = facts.setup.proxy;
  if (proxy === undefined) {
    return [HostingItem.enum.public_url, HostingItem.enum.proxy_trust, HostingItem.enum.proxy_surface].map((item) =>
      warn(item, MESSAGES.noProxy, Remedy.enum.set_proxy_port),
    );
  }
  return [publicUrlCheck(proxy, facts), proxyTrustCheck(proxy), proxySurfaceCheck(proxy)];
};

/** Each hosting item as `ok`, `warn` or `fail`, with the fix as data. */
export const assess = (facts: HostingFacts): HostingReport => {
  const open = openWriteConditions();
  return {
    via: facts.connection.via,
    checks: [
      authCheck(facts),
      ...proxyChecks(facts),
      ok(HostingItem.enum.version, `${PRODUCT_NAME} ${facts.version}.`),
      proxyWritesCheck(open),
    ],
    openWriteConditions: open,
  };
};
