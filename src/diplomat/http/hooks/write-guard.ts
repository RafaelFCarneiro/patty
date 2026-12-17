import type { FastifyInstance, FastifyRequest } from 'fastify';
import * as R from 'remeda';
import { isUnsafeMethod } from '../../../logic/auth/origin.js';
import { MCP_PATH } from '../../../models/auth/bearer.js';
import { MCP_TOOLS_CALL_METHOD } from '../../../models/auth/scope.js';
import {
  SERVICE_RESTARTING_CODE,
  SERVICE_RESTARTING_MESSAGE,
  SERVICE_RESTARTING_STATUS,
} from '../../../models/service.js';

/** Answers whether a write must be refused now; the background service passes its database check. */
export type WriteGuard = () => Promise<boolean>;

const isToolCall = (message: unknown): boolean => R.isPlainObject(message) && message.method === MCP_TOOLS_CALL_METHOD;

/** A write is any REST request that is not a read, and an MCP request that calls a tool (alone or in a batch): every
 *  tool call counts, read tools included, so the check never depends on which tools a listener offers. */
export const isWriteRequest = (req: Pick<FastifyRequest, 'method' | 'body' | 'routeOptions'>): boolean => {
  if (!isUnsafeMethod(req.method)) return false;
  if (req.routeOptions.url !== MCP_PATH) return true;
  return Array.isArray(req.body) ? req.body.some(isToolCall) : isToolCall(req.body);
};

/** Runs the guard before every write, after authentication and body parsing; a refused write gets a 503 that names
 *  no command, so any client can retry it. */
export const registerWriteGuard = (app: FastifyInstance, guard: WriteGuard | undefined): void => {
  if (guard === undefined) return;
  app.addHook('preHandler', async (req, reply) => {
    if (!isWriteRequest(req) || !(await guard())) return;
    return reply
      .code(SERVICE_RESTARTING_STATUS)
      .send({ error: { code: SERVICE_RESTARTING_CODE, message: SERVICE_RESTARTING_MESSAGE } });
  });
};
