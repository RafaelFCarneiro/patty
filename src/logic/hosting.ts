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
  type LocalHostingVia,
  WRITE_CONDITIONS_MET,
  WriteCondition,
} from '../models/hosting.js';
import { hostnameOfHostHeader, isLoopbackHost } from '../common/net.js';
import { AUTH_ENV_VAR } from '../models/auth/mode.js';
import { UI_ROOT_PATH } from '../models/auth/origin.js';
import { DEFAULT_PROXY_TRUST, PROXY_PORT_ENV_VAR } from '../models/proxy-listener.js';
import { PRODUCT_NAME } from '../models/package.js';
import { SERVICE_REINSTALL_STEP, ServiceState, type InstalledServiceState } from '../models/service.js';
import { installedStandingOf } from './service/state.js';

const ASK_REMOTE = 'Ask again through the remote connection to check';
const ASK_REMOTE_IF_OPEN = `${ASK_REMOTE} that it is open.`;

const NO_OWNER = 'No owner login exists yet';
const NO_SERVICE = 'No background service is installed';
const CREATE_OWNER = `Create it on ${PRODUCT_NAME}'s sign-in page on this computer (${UI_ROOT_PATH} on the main port)`;

export const MESSAGES = {
  authDisabled:
    `Sign-in is off (${AUTH_ENV_VAR}=disabled). Hosting needs it on: anything that reaches this instance from ` +
    `another device would act as its owner. Remove ${AUTH_ENV_VAR}.`,
  ownerMissing: `${NO_OWNER}. ${CREATE_OWNER}.`,
  ownerMissingWithProxy: `${NO_OWNER}, so the proxy listener stays closed. ${CREATE_OWNER}, then restart ${PRODUCT_NAME} in http mode.`,
  authOk: 'Sign-in is required and the owner login exists.',
  noProxy:
    `No proxy listener is configured (${PROXY_PORT_ENV_VAR}). A proxy in front of the main port would reach all of ` +
    'it, sign-in pages and REST included; the proxy listener serves MCP only.',
  noPublicUrl: 'The proxy listener has no PUBLIC_URL, the address the proxy publishes.',
  trustTrue:
    'TRUST_PROXY=true believes any forwarding header, so a forged one sets the client address PATTY logs and the ' +
    'host the PUBLIC_URL check reads.',
  trustOff:
    "TRUST_PROXY is off, so every request is logged with the proxy's address and the PUBLIC_URL check sees only " +
    "the listener's own host.",
  surfaceServing: (port: number) => `The proxy listener (port ${port}) serves MCP and its discovery documents only.`,
  surfaceFromStdio: (port: number) =>
    `The proxy listener is configured on port ${port}, but a stdio process never opens it; a process serving HTTP ` +
    `does. ${ASK_REMOTE_IF_OPEN}`,
  surfaceFromMain: (port: number) =>
    `The proxy listener is configured on port ${port}. Only PATTY started in http mode opens it, never a stdio ` +
    'process or its sidecar, and only at start once the owner login exists: a claim made after start needs a ' +
    `restart in http mode. ${ASK_REMOTE_IF_OPEN}`,
  arrivedThrough: (publicUrl: string) => `This request arrived through PUBLIC_URL (${publicUrl}).`,
  arrivedAs: (seen: string, publicUrl: string) =>
    `This request arrived as ${seen}, but PUBLIC_URL is ${publicUrl}. Set PUBLIC_URL to the address the proxy publishes.`,
  serviceAbsent: `${NO_SERVICE}; none is needed without a proxy listener.`,
  serviceAbsentWithProxy: `${NO_SERVICE}, so the proxy listener is open only while ${PRODUCT_NAME} runs in http mode some other way.`,
  serviceAbsentServing: `${NO_SERVICE}; this http process serves the proxy listener.`,
  serviceCurrent: (version: string) => `The background service (${version}) is running, in step with its database.`,
  serviceOlder: (version: string) =>
    `The background service (${version}) is older than its database, which a newer version migrated, so it stays ` +
    'stopped until it is updated.',
  serviceStopped: (version: string) =>
    `The background service (${version}) is installed but not running; updating it restarts it.`,
  serviceUnreadable: (reason: string) =>
    `A background service is installed, but its manifest cannot be read (${reason}), so its version and state are ` +
    `unknown: ${SERVICE_REINSTALL_STEP}.`,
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
  if (!ownerClaimed) {
    const message = setup.proxy === undefined ? MESSAGES.ownerMissing : MESSAGES.ownerMissingWithProxy;
    return fail(item, message, Remedy.enum.claim_owner);
  }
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
      `Checked from this computer: PUBLIC_URL is ${proxy.publicUrl}. ${ASK_REMOTE} that requests arrive through it.`,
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

const SURFACE_UNVERIFIED = {
  [HostingVia.enum.stdio]: MESSAGES.surfaceFromStdio,
  [HostingVia.enum.main]: MESSAGES.surfaceFromMain,
} satisfies Record<LocalHostingVia, (port: number) => string>;

const proxySurfaceCheck = ({ port }: HostingProxy, { connection }: HostingFacts): HostingCheck =>
  connection.via === HostingVia.enum.proxy
    ? ok(HostingItem.enum.proxy_surface, MESSAGES.surfaceServing(port))
    : warn(HostingItem.enum.proxy_surface, SURFACE_UNVERIFIED[connection.via](port), Remedy.enum.check_through_remote);

const absentServiceCheck = ({ setup, connection }: HostingFacts): HostingCheck => {
  const item = HostingItem.enum.service;
  if (setup.proxy === undefined) return ok(item, MESSAGES.serviceAbsent);
  return connection.via === HostingVia.enum.stdio
    ? warn(item, MESSAGES.serviceAbsentWithProxy, Remedy.enum.install_service)
    : ok(item, MESSAGES.serviceAbsentServing);
};

const INSTALLED_SERVICE_CHECKS = {
  [ServiceState.enum.current]: (version) => ok(HostingItem.enum.service, MESSAGES.serviceCurrent(version)),
  [ServiceState.enum.older_than_database]: (version) =>
    fail(HostingItem.enum.service, MESSAGES.serviceOlder(version), Remedy.enum.update_service),
  [ServiceState.enum.not_running]: (version) =>
    warn(HostingItem.enum.service, MESSAGES.serviceStopped(version), Remedy.enum.update_service),
} satisfies Record<InstalledServiceState, (version: string) => HostingCheck>;

const serviceCheck = (facts: HostingFacts): HostingCheck => {
  const observation = facts.service;
  if (!observation.installed) return absentServiceCheck(facts);
  if (observation.manifest === null) {
    return warn(
      HostingItem.enum.service,
      MESSAGES.serviceUnreadable(observation.reason),
      Remedy.enum.reinstall_service,
    );
  }
  return INSTALLED_SERVICE_CHECKS[installedStandingOf(observation)](observation.manifest.version);
};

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
  return [publicUrlCheck(proxy, facts), proxyTrustCheck(proxy), proxySurfaceCheck(proxy, facts)];
};

export const assess = (facts: HostingFacts): HostingReport => {
  const open = openWriteConditions();
  return {
    via: facts.connection.via,
    checks: [
      authCheck(facts),
      ...proxyChecks(facts),
      ok(HostingItem.enum.version, `${PRODUCT_NAME} ${facts.version}.`),
      serviceCheck(facts),
      proxyWritesCheck(open),
    ],
    openWriteConditions: open,
  };
};
