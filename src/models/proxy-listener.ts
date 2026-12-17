import { z } from 'zod';
import { MCP_PATH } from './auth/bearer.js';
import { TERMINAL_SETUP_COMMAND } from './auth/message.js';
import { SETUP_PATH } from './auth/origin.js';
import { LOG_PREFIX } from './package.js';

export const PROXY_PORT_ENV_VAR = 'PATTY_PROXY_PORT';
export const PUBLIC_URL_ENV_VAR = 'PUBLIC_URL';

const MIN_TCP_PORT = 1;
const MAX_TCP_PORT = 65535;
/** A port already decoded as a number, such as one read back from a file: never coerced. */
export const ListenPort = z.number().int().min(MIN_TCP_PORT).max(MAX_TCP_PORT);
export const TcpPort = z.coerce.number().pipe(ListenPort);

const HTTP_SCHEME = /^https?:\/\//;
export const HTTPS_PREFIX = 'https://';

/** The external origin only: it is compared verbatim against the browser's `Origin` header (CSRF) and decides the
 *  cookie `Secure` flag, so a path, a default port or a trailing slash would make both silently wrong. */
export const isPublicOrigin = (value: string): boolean =>
  HTTP_SCHEME.test(value) && URL.canParse(value) && new URL(value).origin === value;

/** What a proxy in front of the proxy listener publishes: an https origin. */
export const isHttpsPublicOrigin = (value: string): boolean => value.startsWith(HTTPS_PREFIX) && isPublicOrigin(value);

/** The proxy listener's `trustProxy` when `TRUST_PROXY` is unset: a proxy on this machine, such as Tailscale Serve. */
export const DEFAULT_PROXY_TRUST = 'loopback';

/** The proxy listener's port could not be bound: an expected failure that stops the server, never a wait. */
export const ProxyPortUnavailableCode = z.enum(['proxy_port_unavailable']);
export type ProxyPortUnavailable = {
  code: typeof ProxyPortUnavailableCode.enum.proxy_port_unavailable;
  port: number;
  reason: string;
};

export const proxyListenerErrors = {
  portUnavailable: (port: number, reason: string): ProxyPortUnavailable => ({
    code: ProxyPortUnavailableCode.enum.proxy_port_unavailable,
    port,
    reason,
  }),
};

export const proxyPortUnavailableMessage = ({ port, reason }: ProxyPortUnavailable): string =>
  `${LOG_PREFIX} the proxy listener cannot open on port ${port} (${PROXY_PORT_ENV_VAR}): ${reason}. ` +
  `Set ${PROXY_PORT_ENV_VAR} to a free port, then start again.`;

/** Why the proxy listener stays closed on this start, and how the person opens it. */
export const proxyClosedWithoutOwnerMessage = (port: number, mainOrigin: string): string =>
  `${LOG_PREFIX} the proxy listener (${PROXY_PORT_ENV_VAR}=${port}) stays closed: no login exists yet. Create it ` +
  `on this computer at ${mainOrigin}${SETUP_PATH} (or run \`${TERMINAL_SETUP_COMMAND}\`), then restart.`;

export const proxyListenerBanner = (localOrigin: string, publicUrl: string | undefined): string =>
  `${LOG_PREFIX} proxy listener up — MCP only, read-only for now: ${localOrigin}${MCP_PATH}` +
  (publicUrl === undefined ? '' : `, published as ${publicUrl}${MCP_PATH}`);

export const proxyListenerHttpOnlyMessage = (port: number): string =>
  `${LOG_PREFIX} ${PROXY_PORT_ENV_VAR}=${port} is ignored here: the proxy listener opens only where ` +
  'MCP_TRANSPORT=http runs (Docker or a service), never beside a stdio session.';
