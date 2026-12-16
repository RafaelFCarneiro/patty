import {
  type HostingCheck,
  type HostingFacts,
  HostingItem,
  type HostingRemedy,
  type HostingReport,
  type HostingProxy,
  HostingRemedy as Remedy,
  HostingStatus,
  HostingVia,
  WRITE_CONDITIONS_MET,
  WriteCondition,
} from '../models/hosting.js';
import { hostnameOfHostHeader, isLoopbackHost } from '../common/net.js';
import { DEFAULT_PROXY_TRUST, PROXY_PORT_ENV_VAR } from '../models/proxy-listener.js';
import { PRODUCT_NAME } from '../models/package.js';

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
  arrivedThrough: (publicUrl: string) => `This request arrived through PUBLIC_URL (${publicUrl}).`,
  arrivedAs: (seen: string, publicUrl: string) =>
    `This request arrived as ${seen}, but PUBLIC_URL is ${publicUrl}. Set PUBLIC_URL to the address the proxy publishes.`,
  arrivalUnknown: (seen: string, publicUrl: string) =>
    `The proxy didn't say which address it was reached through (the request names ${seen}), so PUBLIC_URL ` +
    `(${publicUrl}) can't be compared; it stays as configured.`,
} as const;

const UNKNOWN_HOST = 'an unknown host';

const result = (item: HostingItem, status: HostingStatus, message: string, remedy?: HostingRemedy): HostingCheck =>
  remedy === undefined ? { item, status, message } : { item, status, message, remedy };

const ok = (item: HostingItem, message: string): HostingCheck => result(item, HostingStatus.enum.ok, message);
const warn = (item: HostingItem, message: string, remedy: HostingRemedy): HostingCheck =>
  result(item, HostingStatus.enum.warn, message, remedy);
const fail = (item: HostingItem, message: string, remedy: HostingRemedy): HostingCheck =>
  result(item, HostingStatus.enum.fail, message, remedy);

const authCheck = ({ setup, ownerClaimed }: HostingFacts): HostingCheck => {
  const item = HostingItem.enum.auth;
  if (!setup.authRequired) return fail(item, MESSAGES.authDisabled, Remedy.enum.require_auth);
  if (!ownerClaimed) return fail(item, MESSAGES.ownerMissing, Remedy.enum.claim_owner);
  return ok(item, MESSAGES.authOk);
};

/** The hostname a URL names, normalised as a Host header's is (lowercase, IPv6 without brackets). */
const hostnameOf = (url: string): string | null => (URL.canParse(url) ? hostnameOfHostHeader(new URL(url).host) : null);

/** Hostnames only: the proxy may forward neither scheme nor host, and PUBLIC_URL is already required to be https. */
const arrivalCheck = (publicUrl: string, requestHost: string | undefined): HostingCheck => {
  const item = HostingItem.enum.public_url;
  const seen = requestHost === undefined ? null : hostnameOfHostHeader(requestHost);
  if (seen === null) return warn(item, MESSAGES.arrivedAs(UNKNOWN_HOST, publicUrl), Remedy.enum.set_public_url);
  if (isLoopbackHost(seen)) return ok(item, MESSAGES.arrivalUnknown(seen, publicUrl));
  return seen === hostnameOf(publicUrl)
    ? ok(item, MESSAGES.arrivedThrough(publicUrl))
    : warn(item, MESSAGES.arrivedAs(seen, publicUrl), Remedy.enum.set_public_url);
};

const publicUrlCheck = (proxy: HostingProxy, { connection }: HostingFacts): HostingCheck => {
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
  return arrivalCheck(proxy.publicUrl, connection.requestHost);
};

const trustMessage = (trustProxy: HostingProxy['trustProxy']): string => {
  if (trustProxy === true) return MESSAGES.trustTrue;
  if (trustProxy === false) return MESSAGES.trustOff;
  return `TRUST_PROXY=${trustProxy}: for a proxy on this machine, such as Tailscale Serve, use ${DEFAULT_PROXY_TRUST}.`;
};

const proxyTrustCheck = ({ trustProxy }: HostingProxy): HostingCheck =>
  trustProxy === DEFAULT_PROXY_TRUST
    ? ok(HostingItem.enum.proxy_trust, `The proxy listener trusts ${DEFAULT_PROXY_TRUST} only.`)
    : warn(HostingItem.enum.proxy_trust, trustMessage(trustProxy), Remedy.enum.set_trust_proxy_loopback);

const proxySurfaceCheck = ({ port }: HostingProxy): HostingCheck =>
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
