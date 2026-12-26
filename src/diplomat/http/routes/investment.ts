import { z } from 'zod';
import * as investmentAdapters from '../../../adapters/investment-events.js';
import * as transactionAdapters from '../../../adapters/transactions.js';
import {
  deleteWithPrices,
  deletePrice,
  listAssets,
  registerAsset,
  setAssetPrice,
  updateRegistered,
} from '../../../controllers/investment/assets.js';
import * as assetAdapters from '../../../adapters/assets.js';
import * as assetPriceAdapters from '../../../adapters/asset-prices.js';
import * as assetRules from '../../../logic/investment/asset.js';
import { SetAssetPricesSchema } from '../../../wire/in/assets.js';
import { BulkSetAssetPricesOut } from '../../../wire/out/assets.js';
import { recordDividend } from '../../../controllers/investment/dividends.js';
import {
  deleteInvestmentEvent,
  listInvestmentEvents,
  openPosition,
  updateInvestmentEvent,
} from '../../../controllers/investment/events.js';
import { getPortfolio } from '../../../controllers/investment/portfolio.js';
import { buyAsset, recordSplit, sellAsset } from '../../../controllers/investment/trades.js';
import { READ_SCOPE, WRITE_SCOPE } from '../../../models/auth/scope.js';
import { TransactionSource } from '../../../models/transaction.js';
import { CreateTransactionOut } from '../../../wire/out/transactions.js';
import {
  AssetDeletionPreviewSchema,
  AssetPriceDeletionPreviewSchema,
  AssetRemovalResultSchema,
  AssetSchema,
  AssetViewSchema,
  DeleteAssetPriceSchema,
  RegisterAssetResultSchema,
  RegisterAssetSchema,
  UpdateAssetSchema,
} from '../../../models/investment/asset.js';
import {
  DeleteInvestmentEventResultSchema,
  InvestmentEventDeletionPreviewSchema,
  GetPortfolioSchema,
  InvestmentEventViewSchema,
  ListInvestmentEventsSchema,
  PortfolioViewSchema,
  OpenPositionResultSchema,
  OpenPositionSchema,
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
  assetParam,
  assetPriceParam,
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
  withPreviewSummary,
  send,
  sendDeletion,
  sendUpsert,
  validation422,
} from '../respond.js';
import { REMEDY_ROUTE } from '../remedy.js';
import { deletePreviewOut } from '../../../wire/out/deletion.js';

const INVESTMENTS_TAG = 'Investments';
const REPLAY_RESPONSE = 'The same record already existed (idempotent replay)';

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

const registerAssetRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/assets',
  tags: [INVESTMENTS_TAG],
  summary: 'Register an asset (idempotent on symbol and exchange)',
  request: { body: jsonBody(RegisterAssetSchema) },
  responses: {
    200: okResponse('Already registered', RegisterAssetResultSchema),
    201: okResponse('Asset registered', RegisterAssetResultSchema),
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(RegisterAssetSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => registerAsset(deps, input).map(assetAdapters.outcomeToDb);
    return sendUpsert(reply, await runEffects(flow));
  },
};

const updateAssetRoute: RouteDefinition = {
  method: 'patch',
  scope: WRITE_SCOPE,
  path: '/api/assets/:asset',
  tags: [INVESTMENTS_TAG],
  summary: 'Update an asset; its currency cannot change',
  request: { params: assetParam, body: jsonBody(UpdateAssetSchema.omit({ asset: true })) },
  responses: {
    200: okResponse('Asset updated', AssetSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const param = { key: 'asset', value: pathParam(req, 'asset') } as const;
    const input = parseBodyWithParam(UpdateAssetSchema, param, req.body, reply);
    if (!input) return reply;
    const flow = () => updateRegistered(deps, input).map(assetAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const deleteAssetRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_asset,
  scope: WRITE_SCOPE,
  tags: [INVESTMENTS_TAG],
  summary: withPreviewSummary('Delete an asset and its prices'),
  request: { params: assetParam, body: jsonBody(confirmationBody) },
  responses: {
    200: okResponse('Asset deleted', AssetRemovalResultSchema),
    428: previewResponse(deletePreviewOut(AssetDeletionPreviewSchema)),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const body = parseConfirmation(req, reply);
    if (!body) return reply;
    const flow = () =>
      deleteWithPrices(deps, { asset: pathParam(req, 'asset'), ...body })
        .map(assetPriceAdapters.outcomeToDb)
        .map(assetAdapters.outcomeToDb);
    return sendDeletion(reply, await runEffects(flow));
  },
};

const deleteAssetPriceRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_asset_price,
  scope: WRITE_SCOPE,
  tags: [INVESTMENTS_TAG],
  summary: withPreviewSummary('Delete one price of an asset'),
  request: { params: assetPriceParam, body: jsonBody(confirmationBody) },
  responses: {
    200: okResponse('Price deleted, or not on file', AssetRemovalResultSchema),
    428: previewResponse(deletePreviewOut(AssetPriceDeletionPreviewSchema)),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const body = parseConfirmation(req, reply);
    if (!body) return reply;
    const target = { asset: pathParam(req, 'asset'), asOf: pathParam(req, 'asOf') };
    const input = parse(DeleteAssetPriceSchema, { ...target, ...body }, reply);
    if (!input) return reply;
    const flow = () => deletePrice(deps, input).map(assetPriceAdapters.outcomeToDb);
    return sendDeletion(reply, await runEffects(flow));
  },
};

const setAssetPricesRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/asset-prices/bulk',
  tags: [INVESTMENTS_TAG],
  summary: 'Set asset prices (bulk upsert, partial success)',
  request: { body: jsonBody(SetAssetPricesSchema) },
  responses: { 200: okResponse('Bulk upsert result', BulkSetAssetPricesOut), 422: validation422 },
  handler: async (req, reply, scope) => {
    const { deps, runEffectsSequence } = scope();
    const input = parseBody(SetAssetPricesSchema, req.body, reply);
    if (!input) return reply;
    const outcomes = await runEffectsSequence(
      input.prices,
      (item) => () => setAssetPrice(deps, item).map(assetPriceAdapters.outcomeToDb),
    );
    return reply.send(assetPriceAdapters.bulkResultToWireOut(assetRules.buildBulkResult(input.prices, outcomes)));
  },
};

const openPositionRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/investment-events/open',
  tags: [INVESTMENTS_TAG],
  summary: 'Open a position: convert an account’s cash into a holding',
  request: { body: jsonBody(OpenPositionSchema) },
  responses: {
    200: okResponse(REPLAY_RESPONSE, OpenPositionResultSchema),
    201: okResponse('Position opened', OpenPositionResultSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(OpenPositionSchema, req.body, reply);
    if (!input) return reply;
    const flow = () => openPosition(deps, input).map(investmentAdapters.outcomeToDb);
    return sendUpsert(reply, await runEffects(flow));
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
  summary: withPreviewSummary('Delete an investment event'),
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
  registerAssetRoute,
  updateAssetRoute,
  deleteAssetRoute,
  deleteAssetPriceRoute,
  setAssetPricesRoute,
  openPositionRoute,
  listInvestmentEventsRoute,
  buyAssetRoute,
  sellAssetRoute,
  recordSplitRoute,
  recordDividendRoute,
  updateInvestmentEventRoute,
  deleteInvestmentEventRoute,
];
