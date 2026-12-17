import { z } from 'zod';
import * as tagAdapters from '../../../adapters/tags.js';
import { createTag, deleteTag, listTags } from '../../../controllers/tags.js';
import { TagDeletionPreviewSchema, TagSchema } from '../../../models/tag.js';
import { CreateTagSchema } from '../../../wire/in/tags.js';
import { DeletedOut } from '../../../wire/out/common.js';
import { deletePreviewOut } from '../../../wire/out/deletion.js';
import { jsonBody, okResponse, type RouteDefinition } from '../openapi.js';
import {
  confirmationBody,
  conflict409,
  idParam,
  parseBody,
  parseConfirmation,
  pathParam,
  previewResponse,
  send,
  sendDeletion,
  validation422,
} from '../respond.js';
import { REMEDY_ROUTE } from '../remedy.js';
import { READ_SCOPE, WRITE_SCOPE } from '../../../models/auth/scope.js';

const TAGS_TAG = 'Tags';

const listTagsRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/tags',
  tags: [TAGS_TAG],
  summary: 'List tags',
  responses: { 200: okResponse('Tags', z.array(TagSchema)) },
  handler: async (_req, _reply, scope) => listTags(scope().deps),
};

const createTagRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/tags',
  tags: [TAGS_TAG],
  summary: 'Create tag',
  request: { body: jsonBody(CreateTagSchema) },
  responses: { 201: okResponse('Tag created', TagSchema), 409: conflict409, 422: validation422 },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(CreateTagSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => createTag(deps, input.name).map(tagAdapters.outcomeToDb);
    return send(reply, await runEffects(flow), 201);
  },
};

const deleteTagRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_tag,
  scope: WRITE_SCOPE,
  tags: [TAGS_TAG],
  summary: 'Delete tag: without a confirmation, a 428 with what would go and the confirmation',
  request: { params: idParam, body: jsonBody(confirmationBody) },
  responses: {
    200: okResponse('Tag deleted, or already gone', DeletedOut),
    428: previewResponse(deletePreviewOut(TagDeletionPreviewSchema)),
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const body = parseConfirmation(req, reply);
    if (!body) return reply;
    const flow = () => deleteTag(deps, { id: pathParam(req, 'id'), ...body }).map(tagAdapters.outcomeToDb);
    return sendDeletion(reply, await runEffects(flow));
  },
};

export const tagRoutes: RouteDefinition[] = [listTagsRoute, createTagRoute, deleteTagRoute];
