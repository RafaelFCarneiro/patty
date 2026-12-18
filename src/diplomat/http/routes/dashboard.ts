import { z } from 'zod';
import * as dashboardAdapters from '../../../adapters/dashboards.js';
import {
  deleteDashboard,
  getDashboard,
  listDashboards,
  renameDashboard,
  saveDashboard,
} from '../../../controllers/dashboards.js';
import {
  DashboardDeletionPreviewSchema,
  DashboardListItemSchema,
  DashboardSchema,
  RenameDashboardSchema,
  SaveDashboardSchema,
} from '../../../models/dashboard.js';
import { DeletedOut } from '../../../wire/out/common.js';
import { deletePreviewOut } from '../../../wire/out/deletion.js';
import { REMEDY_ROUTE } from '../remedy.js';
import { jsonBody, okResponse, type RouteDefinition } from '../openapi.js';
import {
  CACHE_CONTROL_NO_CACHE,
  confirmationBody,
  conflict409,
  nameParam,
  notFound404,
  parseBody,
  parseConfirmation,
  pathParam,
  previewResponse,
  withPreviewSummary,
  send,
  sendDeletion,
  validation422,
} from '../respond.js';
import { READ_SCOPE, WRITE_SCOPE } from '../../../models/auth/scope.js';

const DASHBOARDS_TAG = 'Dashboards';

const renameDashboardBody = RenameDashboardSchema.pick({ newName: true });

const listDashboardsRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/dashboards',
  tags: [DASHBOARDS_TAG],
  summary: 'List dashboards',
  responses: { 200: okResponse('Dashboards (HTML omitted)', z.array(DashboardListItemSchema)) },
  handler: async (_req, _reply, scope) => listDashboards(scope().deps),
};

const getDashboardRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/dashboards/:name',
  tags: [DASHBOARDS_TAG],
  summary: 'Get a dashboard as JSON',
  request: { params: nameParam },
  responses: { 200: okResponse('Dashboard', DashboardSchema), 404: notFound404 },
  handler: async (req, reply, scope) => {
    const result = await getDashboard(scope().deps, pathParam(req, 'name'));
    reply.header('cache-control', CACHE_CONTROL_NO_CACHE);
    return send(reply, result);
  },
};

const saveDashboardRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/dashboards',
  tags: [DASHBOARDS_TAG],
  summary: 'Save (upsert) a dashboard',
  request: { body: jsonBody(SaveDashboardSchema) },
  responses: { 200: okResponse('Dashboard saved', DashboardSchema), 422: validation422 },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const wireIn = parseBody(SaveDashboardSchema, req.body, reply);
    if (!wireIn) return reply;
    const flow = () => saveDashboard(deps, wireIn.name, wireIn.html).map(dashboardAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const deleteDashboardRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_dashboard,
  scope: WRITE_SCOPE,
  tags: [DASHBOARDS_TAG],
  summary: withPreviewSummary('Delete dashboard'),
  request: { params: nameParam, body: jsonBody(confirmationBody) },
  responses: {
    200: okResponse('Dashboard deleted, or already gone', DeletedOut),
    428: previewResponse(deletePreviewOut(DashboardDeletionPreviewSchema)),
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const body = parseConfirmation(req, reply);
    if (!body) return reply;
    const flow = () =>
      deleteDashboard(deps, { name: pathParam(req, 'name'), ...body }).map(dashboardAdapters.outcomeToDb);
    return sendDeletion(reply, await runEffects(flow));
  },
};

const renameDashboardRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/dashboards/:name/rename',
  tags: [DASHBOARDS_TAG],
  summary: 'Rename a dashboard',
  request: { params: nameParam, body: jsonBody(renameDashboardBody) },
  responses: {
    200: okResponse('Dashboard renamed', DashboardSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const wireIn = parseBody(renameDashboardBody, req.body, reply);
    if (!wireIn) return reply;
    const flow = () => renameDashboard(deps, pathParam(req, 'name'), wireIn.newName).map(dashboardAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

export const dashboardRoutes: RouteDefinition[] = [
  listDashboardsRoute,
  getDashboardRoute,
  saveDashboardRoute,
  deleteDashboardRoute,
  renameDashboardRoute,
];
