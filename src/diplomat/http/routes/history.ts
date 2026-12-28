import * as historyController from '../../../controllers/history.js';
import { READ_SCOPE } from '../../../models/auth/scope.js';
import { HistoryPageSchema } from '../../../models/history.js';
import { ListChangesQuerySchema } from '../../../wire/in/history.js';
import { okResponse, type RouteDefinition } from '../openapi.js';
import { parse, send, validation422 } from '../respond.js';

const HISTORY_TAG = 'History';

const listChangesRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/changes',
  tags: [HISTORY_TAG],
  summary: 'List changes to the records, newest first',
  request: { query: ListChangesQuerySchema },
  responses: {
    200: okResponse('A page of actions, or one action with a page of its changes', HistoryPageSchema),
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const query = parse(ListChangesQuerySchema, req.query, reply);
    if (!query) return reply;
    return send(reply, await historyController.list(scope().deps, query));
  },
};

export const historyRoutes: RouteDefinition[] = [listChangesRoute];
