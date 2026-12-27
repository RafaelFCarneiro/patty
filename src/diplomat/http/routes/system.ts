import { getHealth, getStatus } from '../../../controllers/status.js';
import * as hostingControllers from '../../../controllers/hosting.js';
import { MAIN_CONNECTION } from '../../../models/hosting.js';
import { HostingOut } from '../../../wire/out/hosting.js';
import { HealthOut, StatusOut } from '../../../wire/out/status.js';
import type { HttpContext } from '../context.js';
import { HEALTH_PATH } from '../auth-paths.js';
import { okResponse, type RouteDefinition } from '../openapi.js';
import { READ_SCOPE } from '../../../models/auth/scope.js';

const SYSTEM_TAG = 'System';

export const healthRoute = (publicDeps: HttpContext['publicDeps'], version: string): RouteDefinition => ({
  method: 'get',
  scope: READ_SCOPE,
  path: HEALTH_PATH,
  tags: [SYSTEM_TAG],
  summary: 'Liveness and database probe — the only unauthenticated /api route (ADR-033 §6)',
  responses: { 200: okResponse('OK', HealthOut) },
  handler: async () => getHealth(publicDeps, version),
});

const statusRoute = (ctx: HttpContext): RouteDefinition => ({
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/status',
  tags: [SYSTEM_TAG],
  summary: 'Server status',
  responses: { 200: okResponse('Server status', StatusOut) },
  handler: async (_req, _reply, scope) => getStatus(scope().deps, ctx, ctx.version),
});

const hostingRoute = (ctx: HttpContext): RouteDefinition => ({
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/hosting',
  tags: [SYSTEM_TAG],
  summary: 'Hosting check, from this computer: the configuration only',
  responses: { 200: okResponse('Hosting check', HostingOut) },
  handler: async () => hostingControllers.check(ctx, ctx.hosting, MAIN_CONNECTION, ctx.version),
});

/** The one module that needs the context: health is public (no principal), status reports the process. */
export const systemRoutes = (ctx: HttpContext): RouteDefinition[] => [
  healthRoute(ctx.publicDeps, ctx.version),
  statusRoute(ctx),
  hostingRoute(ctx),
];
