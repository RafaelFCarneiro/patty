import { z } from 'zod';
import * as budgetAdapters from '../../../adapters/budgets.js';
import {
  createBudget,
  deleteBudget,
  getBudgetStatus,
  listBudgets,
  updateBudget,
} from '../../../controllers/budgets.js';
import { BudgetListItemSchema, BudgetViewSchema, DeleteBudgetResultSchema } from '../../../models/budget.js';
import { BudgetStatusQuerySchema, CreateBudgetSchema, UpdateBudgetSchema } from '../../../wire/in/budgets.js';
import { BudgetStatusOutSchema } from '../../../wire/out/budgets.js';
import { deletePreviewOut } from '../../../wire/out/deletion.js';
import { BudgetConflictErrorOut } from '../../../wire/out/errors.js';
import { jsonBody, okResponse, type RouteDefinition } from '../openapi.js';
import {
  confirmationBody,
  conflict409,
  idParam,
  notFound404,
  parse,
  parseBody,
  parseBodyWithParam,
  parseConfirmation,
  pathParam,
  previewResponse,
  send,
  sendDeletion,
  validation422,
  withPreviewSummary,
} from '../respond.js';
import { REMEDY_ROUTE } from '../remedy.js';
import { READ_SCOPE, WRITE_SCOPE } from '../../../models/auth/scope.js';

const BUDGETS_TAG = 'Budgets';
const budgetConflict409 = okResponse('Conflict', BudgetConflictErrorOut);

const listBudgetsRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/budgets',
  tags: [BUDGETS_TAG],
  summary: 'List budgets',
  responses: { 200: okResponse('Budgets', z.array(BudgetListItemSchema)) },
  handler: async (_req, _reply, scope) => listBudgets(scope().deps),
};

const getBudgetStatusRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/budgets/status',
  tags: [BUDGETS_TAG],
  summary: 'Get budget status',
  request: { query: BudgetStatusQuerySchema },
  responses: { 200: okResponse('Budget status', BudgetStatusOutSchema), 422: validation422 },
  handler: async (req, reply, scope) => {
    const input = parse(BudgetStatusQuerySchema, req.query, reply);
    if (!input) return reply;
    return reply.send(await getBudgetStatus(scope().deps, input, input.displayCurrency));
  },
};

const createBudgetRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/budgets',
  tags: [BUDGETS_TAG],
  summary: 'Create a budget; a new open-ended one ends the running one the month before',
  request: { body: jsonBody(CreateBudgetSchema) },
  responses: {
    201: okResponse('Budget created', BudgetViewSchema),
    404: notFound404,
    409: budgetConflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(CreateBudgetSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => createBudget(deps, input).map(budgetAdapters.outcomeToDb);
    return send(reply, await runEffects(flow), 201);
  },
};

const updateBudgetRoute: RouteDefinition = {
  method: 'patch',
  scope: WRITE_SCOPE,
  path: '/api/budgets/:id',
  tags: [BUDGETS_TAG],
  summary: 'Update a budget; a new limit keeps the past months and may answer with a new id',
  request: { params: idParam, body: jsonBody(UpdateBudgetSchema.omit({ id: true })) },
  responses: {
    200: okResponse('The budget holding the limit', BudgetViewSchema),
    404: notFound404,
    409: budgetConflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const param = { key: 'id', value: pathParam(req, 'id') } as const;
    const input = parseBodyWithParam(UpdateBudgetSchema, param, req.body, reply);
    if (!input) return reply;
    const flow = () => updateBudget(deps, input).map(budgetAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const deleteBudgetRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_budget,
  scope: WRITE_SCOPE,
  tags: [BUDGETS_TAG],
  summary: withPreviewSummary('Delete one budget'),
  request: { params: idParam, body: jsonBody(confirmationBody) },
  responses: {
    200: okResponse('Budget deleted, or already gone', DeleteBudgetResultSchema),
    428: previewResponse(deletePreviewOut(BudgetViewSchema)),
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const body = parseConfirmation(req, reply);
    if (!body) return reply;
    const flow = () => deleteBudget(deps, { id: pathParam(req, 'id'), ...body }).map(budgetAdapters.outcomeToDb);
    return sendDeletion(reply, await runEffects(flow));
  },
};

export const budgetRoutes: RouteDefinition[] = [
  listBudgetsRoute,
  getBudgetStatusRoute,
  createBudgetRoute,
  updateBudgetRoute,
  deleteBudgetRoute,
];
