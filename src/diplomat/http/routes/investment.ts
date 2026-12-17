import { z } from 'zod';
import * as investmentAdapters from '../../../adapters/investment-events.js';
import * as transactionAdapters from '../../../adapters/transactions.js';
import { listAssets } from '../../../controllers/investment/assets.js';
import { recordDividend } from '../../../controllers/investment/dividends.js';
import {
  deleteInvestmentEvent,
  listInvestmentEvents,
  updateInvestmentEvent,
} from '../../../controllers/investment/events.js';
import { getPortfolio } from '../../../controllers/investment/portfolio.js';
import { buyAsset, recordSplit, sellAsset } from '../../../controllers/investment/trades.js';
import { READ_SCOPE, WRITE_SCOPE } from '../../../models/auth/scope.js';
import { TransactionSource } from '../../../models/transaction.js';
import { CreateTransactionOut } from '../../../wire/out/transactions.js';
import { AssetViewSchema } from '../../../models/investment/asset.js';
import {
  DeleteInvestmentEventResultSchema,
  InvestmentEventDeletionPreviewSchema,
  GetPortfolioSchema,
  InvestmentEventViewSchema,
  ListInvestmentEventsSchema,
  PortfolioViewSchema,
  RecordDividendSchema,
  RecordSplitSchema,
  SellResultSchema,
  TradeResultSchema,
  TradeSchema,
  UpdateInvestmentEventSchema,
} from '../../../models/investment/core.js';
import { ListAssetsInputSchema, ListAssetsQuerySchema } from '../../../wire/in/investment.js';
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
  sendUpsert,
  validation422,
} from '../respond.js';
import { REMEDY_ROUTE } from '../remedy.js';
import { deletePreviewOut } from '../../../wire/out/deletion.js';

const INVESTMENTS_TAG = 'Investments';

const getPortfolioRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/portfolio',
  tags: [INVESTMENTS_TAG],
  summary: 'Get the portfolio: positions valued at read time',
  request: { query: GetPortfolioSchema },
  responses: {
    200: okResponse('Portfolio', PortfolioViewSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const input = parse(GetPortfolioSchema, req.query, reply);
    if (!input) return reply;
    return send(reply, await getPortfolio(scope().deps, input));
  },
};

const listAssetsRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/assets',
  tags: [INVESTMENTS_TAG],
  summary: 'List assets with their latest price',
  request: { query: ListAssetsQuerySchema },
  responses: { 200: okResponse('Assets', z.array(AssetViewSchema)), 422: validation422 },
  handler: async (req, reply, scope) => {
    const input = parse(ListAssetsInputSchema, req.query, reply);
    if (!input) return reply;
    return reply.send(await listAssets(scope().deps, input));
  },
};

const listInvestmentEventsRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/investment-events',
  tags: [INVESTMENTS_TAG],
  summary: 'List investment events (the events that make up the positions)',
  request: { query: ListInvestmentEventsSchema },
  responses: {
    200: okResponse('Investment events, oldest first', z.array(InvestmentEventViewSchema)),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const input = parse(ListInvestmentEventsSchema, req.query, reply);
    if (!input) return reply;
    return send(reply, await listInvestmentEvents(scope().deps, input));
  },
};

const REPLAY_RESPONSE = 'The same record already existed (idempotent replay)';

const tradeResponses = (recorded: string, schema: typeof TradeResultSchema | typeof SellResultSchema) => ({
  200: okResponse(REPLAY_RESPONSE, schema),
  201: okResponse(recorded, schema),
  404: notFound404,
  409: conflict409,
  422: validation422,
});

const buyAssetRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/investment-events/buy',
  tags: [INVESTMENTS_TAG],
  summary: 'Buy an asset: raises the position, takes the cash leg out of the cash account',
  request: { body: jsonBody(TradeSchema) },
  responses: tradeResponses('Buy recorded', TradeResultSchema),
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(TradeSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => buyAsset(deps, input).map(investmentAdapters.outcomeToDb);
    return sendUpsert(reply, await runEffects(flow));
  },
};

const sellAssetRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/investment-events/sell',
  tags: [INVESTMENTS_TAG],
  summary: 'Sell an asset: lowers the position, puts the cash leg into the cash account, reports realized P&L',
  request: { body: jsonBody(TradeSchema) },
  responses: tradeResponses('Sell recorded', SellResultSchema),
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(TradeSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => sellAsset(deps, input).map(investmentAdapters.outcomeToDb);
    return sendUpsert(reply, await runEffects(flow));
  },
};

const recordSplitRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/investment-events/split',
  tags: [INVESTMENTS_TAG],
  summary: 'Record a split: units × to/from, average cost ÷ to/from, no cash',
  request: { body: jsonBody(RecordSplitSchema) },
  responses: tradeResponses('Split recorded', TradeResultSchema),
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(RecordSplitSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => recordSplit(deps, input).map(investmentAdapters.outcomeToDb);
    return sendUpsert(reply, await runEffects(flow));
  },
};

const recordDividendRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/dividends',
  tags: [INVESTMENTS_TAG],
  summary: 'Record a dividend as income on the cash account, linked to its asset',
  request: { body: jsonBody(RecordDividendSchema) },
  responses: {
    200: okResponse(REPLAY_RESPONSE, CreateTransactionOut),
    201: okResponse('Dividend recorded', CreateTransactionOut),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(RecordDividendSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => recordDividend(deps, input, TransactionSource.enum.rest).map(transactionAdapters.outcomeToDb);
    return sendUpsert(reply, (await runEffects(flow)).map(transactionAdapters.createResultToWireOut));
  },
};

const updateInvestmentEventRoute: RouteDefinition = {
  method: 'patch',
  scope: WRITE_SCOPE,
  path: '/api/investment-events/:id',
  tags: [INVESTMENTS_TAG],
  summary: 'Update an investment event of any type; only the fields its type stores',
  request: { params: idParam, body: jsonBody(UpdateInvestmentEventSchema.omit({ id: true })) },
  responses: {
    200: okResponse('Event updated', InvestmentEventViewSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBodyWithParam(
      UpdateInvestmentEventSchema,
      { key: 'id', value: pathParam(req, 'id') },
      req.body,
      reply,
    );
    if (!input) return reply;
    const flow = () => updateInvestmentEvent(deps, input).map(investmentAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const deleteInvestmentEventRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_investment_event,
  scope: WRITE_SCOPE,
  tags: [INVESTMENTS_TAG],
  summary: 'Delete an investment event: without a confirmation, a 428 with what would go and the confirmation',
  request: { params: idParam, body: jsonBody(confirmationBody) },
  responses: {
    200: okResponse('Event deleted, or already gone', DeleteInvestmentEventResultSchema),
    428: previewResponse(deletePreviewOut(InvestmentEventDeletionPreviewSchema)),
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const body = parseConfirmation(req, reply);
    if (!body) return reply;
    const flow = () =>
      deleteInvestmentEvent(deps, { id: pathParam(req, 'id'), ...body }).map(investmentAdapters.outcomeToDb);
    return sendDeletion(reply, await runEffects(flow));
  },
};

export const investmentRoutes: RouteDefinition[] = [
  getPortfolioRoute,
  listAssetsRoute,
  listInvestmentEventsRoute,
  buyAssetRoute,
  sellAssetRoute,
  recordSplitRoute,
  recordDividendRoute,
  updateInvestmentEventRoute,
  deleteInvestmentEventRoute,
];
