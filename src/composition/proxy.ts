import { STATUS } from '../common/errors.js';
import { openWriteConditions } from '../logic/hosting.js';
import type { AddressInfo } from 'node:net';
import { err, ok, type Result } from 'neverthrow';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { httpOrigin, isPortInUse, LOOPBACK_HOST, portInUseReason } from '../common/net.js';
import { claimedOwnerOf } from '../controllers/auth/owner.js';
import { mountRoutes } from '../diplomat/http/openapi.js';
import { healthRoute } from '../diplomat/http/routes/system.js';
import type { HttpAuth } from '../diplomat/http/context.js';
import { registerAuthHook } from '../diplomat/http/hooks/auth.js';
import { registerWriteGuard, type WriteGuard } from '../diplomat/http/hooks/write-guard.js';
import { registerProtectedResourceMetadataRoutes } from '../diplomat/http/routes/well-known.js';
import { registerMcpRoute } from '../diplomat/mcp/route.js';
import { AuthMode } from '../models/auth/mode.js';
import { HostingVia } from '../models/hosting.js';
import {
  proxyClosedWithoutOwnerMessage,
  proxyListenerBanner,
  proxyListenerErrors,
  type ProxyPortUnavailable,
} from '../models/proxy-listener.js';
import { isSecureOrigin } from './auth.js';
import { httpLoggerOptions, type HttpSurface } from './http-surface.js';

type RequiredAuth = Extract<HttpAuth, { mode: typeof AuthMode.enum.required }>;
export type ProxyListenerConfig = NonNullable<Config['PROXY_LISTENER']>;

/**
 * The proxy listener's app: MCP and its discovery documents, read-only, and the public health probe, with the
 * listener's own `PUBLIC_URL` and `TRUST_PROXY`. Login, setup, invite, `/ui` and the rest of `/api` stay on the main
 * port, for the person's own computer.
 */
export const buildProxyApp = (
  surface: HttpSurface,
  version: string,
  auth: RequiredAuth,
  listener: ProxyListenerConfig,
  logger = true,
  writeGuard?: WriteGuard,
): FastifyInstance => {
  const app = Fastify({
    logger: httpLoggerOptions(logger),
    trustProxy: listener.trustProxy,
    forceCloseConnections: true,
  });
  // Registered ahead of the auth hook: a path this listener does not serve is a plain 404, never a login redirect
  // or a challenge that would hint at the rest of the surface.
  app.addHook('onRequest', async (req, reply) =>
    req.routeOptions.url === undefined ? reply.code(STATUS.notFound).send() : undefined,
  );
  const proxyAuth: RequiredAuth = {
    ...auth,
    publicUrl: listener.publicUrl,
    secureCookie: isSecureOrigin(listener.publicUrl),
  };
  registerAuthHook(app, proxyAuth);
  registerWriteGuard(app, writeGuard);
  registerProtectedResourceMetadataRoutes(app, listener.publicUrl);
  // `service status` reads the background service's version here: the main port may be a stdio sidecar's.
  mountRoutes(app, [healthRoute(surface.publicDeps, version)], surface);
  registerMcpRoute(app, surface, version, {
    publicUrl: listener.publicUrl,
    via: HostingVia.enum.proxy,
    readOnly: openWriteConditions().length > 0,
    hosting: { authRequired: true, proxy: listener, servesProxyListener: true },
  });
  return app;
};

/**
 * Opens the proxy listener when one is configured, always on loopback. While no owner login exists it stays closed
 * and says so; a port it cannot bind stops the server instead of waiting, unlike the main port.
 */
export const openProxyListener = async (
  surface: HttpSurface,
  version: string,
  auth: HttpAuth,
  config: Pick<Config, 'PROXY_LISTENER'>,
  mainOrigin: string,
  writeGuard?: WriteGuard,
): Promise<Result<FastifyInstance | null, ProxyPortUnavailable>> => {
  const listener = config.PROXY_LISTENER;
  if (listener === undefined || auth.mode !== AuthMode.enum.required) return ok(null);
  if ((await claimedOwnerOf(auth.deps)) === null) {
    console.error(proxyClosedWithoutOwnerMessage(listener.port, mainOrigin));
    return ok(null);
  }
  const app = buildProxyApp(surface, version, auth, listener, true, writeGuard);
  try {
    await app.listen({ port: listener.port, host: LOOPBACK_HOST });
  } catch (e) {
    await app.close();
    return err(
      proxyListenerErrors.portUnavailable(listener.port, isPortInUse(e) ? portInUseReason(listener.port) : String(e)),
    );
  }
  const localOrigin = httpOrigin(LOOPBACK_HOST, (app.server.address() as AddressInfo).port);
  console.error(proxyListenerBanner(localOrigin, listener.publicUrl));
  return ok(app);
};
