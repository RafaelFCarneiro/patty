import { z } from 'zod';
import * as accountAdapters from '../../../adapters/accounts.js';
import * as billAdapters from '../../../adapters/bills.js';
import * as creditCardAdapters from '../../../adapters/credit-cards.js';
import * as transactionAdapters from '../../../adapters/transactions.js';
import { getBill, payBill, revertBillPayment } from '../../../controllers/credit-card/bill.js';
import {
  createCreditCard,
  deleteCreditCard,
  listCreditCards,
  updateCreditCard,
} from '../../../controllers/credit-card/credit-card.js';
import {
  addCardPurchase,
  deleteCardTransaction,
  importCardStatement,
  updateCardTransaction,
} from '../../../controllers/credit-card/transaction.js';
import { buildBulkResult } from '../../../controllers/transaction/bulk.js';
import { SettledBillSchema } from '../../../models/bill.js';
import { CreditCardSchema } from '../../../models/credit-card.js';
import { TransactionSource, TransactionViewSchema } from '../../../models/transaction.js';
import {
  BillQuery,
  PayBill,
  RevertBillPayment,
  type BillQuery as BillQueryType,
  type PayBill as PayBillType,
  type RevertBillPayment as RevertBillPaymentType,
} from '../../../wire/in/bills.js';
import * as wireInCreditCards from '../../../wire/in/credit-cards.js';
import { BillViewOut } from '../../../wire/out/bills.js';
import { DeleteCreditCardResultOut } from '../../../wire/out/credit-cards.js';
import { BulkResultOut, CreateTransactionOut, DeleteTransactionOut } from '../../../wire/out/transactions.js';
import { REMEDY_ROUTE } from '../remedy.js';
import { jsonBody, okResponse, type RouteDefinition } from '../openapi.js';
import {
  conflict409,
  confirmQuery,
  idParam,
  isConfirmed,
  nameParam,
  notFound404,
  parse,
  parseBody,
  parseBodyWithParam,
  pathParam,
  send,
  sendUpsert,
  validation422,
} from '../respond.js';
import { READ_SCOPE, WRITE_SCOPE } from '../../../models/auth/scope.js';

const CREDIT_CARDS_TAG = 'CreditCards';
const BILLS_TAG = 'Bills';

const addCardPurchaseRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/credit-cards/purchases',
  tags: [CREDIT_CARDS_TAG],
  summary: 'Add a credit-card purchase',
  request: { body: jsonBody(wireInCreditCards.AddCardPurchaseSchema) },
  responses: {
    200: okResponse('Existing purchase returned (idempotent replay)', CreateTransactionOut),
    201: okResponse('Purchase recorded', CreateTransactionOut),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const wireIn = parseBody(wireInCreditCards.AddCardPurchaseSchema, req.body, reply);
    if (!wireIn) return reply;
    const model = creditCardAdapters.addCardPurchaseWireInToModel(wireIn);
    const flow = () =>
      addCardPurchase(deps, model, TransactionSource.enum.rest)
        .map(billAdapters.outcomeToDb)
        .map(transactionAdapters.outcomeToDb);
    return sendUpsert(reply, (await runEffects(flow)).map(transactionAdapters.createResultToWireOut));
  },
};

const importCardStatementRoute: RouteDefinition = {
  method: 'post',
  scope: WRITE_SCOPE,
  path: '/api/credit-cards/statement',
  tags: [CREDIT_CARDS_TAG],
  summary: 'Import a credit-card statement',
  request: { body: jsonBody(wireInCreditCards.ImportCardStatementSchema) },
  responses: { 201: okResponse('Import result', BulkResultOut), 422: validation422 },
  // Orchestration (plan → run each line → bulk result) that belongs in a controller; kept as one named step here
  // until the controllers can hand back the adapted flow (the adapters are the edge's).
  handler: async (req, reply, scope) => {
    const { deps, runEffectsSequence } = scope();
    const wireIn = parseBody(wireInCreditCards.ImportCardStatementSchema, req.body, reply);
    if (!wireIn) return reply;
    const plan = await importCardStatement(
      deps,
      creditCardAdapters.importCardStatementWireInToModel(wireIn),
      TransactionSource.enum.import,
    );
    const outcomes = await runEffectsSequence(
      plan.lines,
      (line) => () => plan.flowFor(line)().map(billAdapters.outcomeToDb).map(transactionAdapters.outcomeToDb),
    );
    return reply.status(201).send(transactionAdapters.bulkResultToWireOut(buildBulkResult(outcomes, plan.lines)));
  },
};

const listCreditCardsRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/credit-cards',
  tags: [CREDIT_CARDS_TAG],
  summary: 'List credit cards',
  responses: { 200: okResponse('Credit cards', z.array(CreditCardSchema)) },
  handler: async (_req, _reply, scope) => listCreditCards(scope().deps),
};

const createCreditCardRoute: RouteDefinition = {
  ...REMEDY_ROUTE.create_credit_card,
  scope: WRITE_SCOPE,
  tags: [CREDIT_CARDS_TAG],
  summary: 'Create credit card',
  request: { body: jsonBody(wireInCreditCards.CreateCreditCardSchema) },
  responses: {
    201: okResponse('Credit card created', CreditCardSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const wireIn = parseBody(wireInCreditCards.CreateCreditCardSchema, req.body, reply);
    if (!wireIn) return reply;
    const flow = () =>
      createCreditCard(deps, creditCardAdapters.wireInToModel(wireIn))
        .map(accountAdapters.outcomeToDb)
        .map(creditCardAdapters.outcomeToDb);
    return send(reply, await runEffects(flow), 201);
  },
};

const updateCreditCardRoute: RouteDefinition = {
  ...REMEDY_ROUTE.update_credit_card,
  scope: WRITE_SCOPE,
  tags: [CREDIT_CARDS_TAG],
  summary: 'Update credit card',
  request: { params: nameParam, body: jsonBody(wireInCreditCards.UpdateCreditCardSchema.omit({ name: true })) },
  responses: {
    200: okResponse('Credit card updated', CreditCardSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const name = pathParam(req, 'name');
    const wireIn = parseBodyWithParam(
      wireInCreditCards.UpdateCreditCardSchema,
      { key: 'name', value: name },
      req.body,
      reply,
    );
    if (!wireIn) return reply;
    const flow = () =>
      updateCreditCard(deps, creditCardAdapters.updateWireInToModel(wireIn))
        .map(accountAdapters.outcomeToDb)
        .map(creditCardAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const deleteCreditCardRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_credit_card,
  scope: WRITE_SCOPE,
  tags: [CREDIT_CARDS_TAG],
  summary: 'Delete credit card',
  request: { params: nameParam, query: confirmQuery },
  responses: {
    200: okResponse('Deleted, or dry-run preview when confirm is omitted', DeleteCreditCardResultOut),
    404: notFound404,
    409: conflict409,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = { card: pathParam(req, 'name'), confirm: isConfirmed(req) };
    const flow = () =>
      deleteCreditCard(deps, input)
        .map(creditCardAdapters.outcomeToDb)
        .map(accountAdapters.outcomeToDb)
        .map(billAdapters.outcomeToDb)
        .map(transactionAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const getBillRoute: RouteDefinition = {
  method: 'get',
  scope: READ_SCOPE,
  path: '/api/bills',
  tags: [BILLS_TAG],
  summary: 'Get a credit card bill (fatura)',
  request: { query: BillQuery },
  responses: {
    200: okResponse('Bill with items', BillViewOut),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const input = parse(BillQuery, req.query, reply) as BillQueryType;
    if (!input) return reply;
    return send(reply, await getBill(scope().deps, input));
  },
};

const payBillRoute: RouteDefinition = {
  ...REMEDY_ROUTE.pay_bill,
  scope: WRITE_SCOPE,
  tags: [BILLS_TAG],
  summary: 'Pay a credit card bill, whole or in part',
  request: { body: jsonBody(PayBill) },
  responses: {
    200: okResponse('Payment recorded', SettledBillSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(PayBill, req.body, reply) as PayBillType;
    if (!input) return reply;
    const flow = () =>
      payBill(deps, { ...input, source: TransactionSource.enum.rest })
        .map(billAdapters.outcomeToDb)
        .map(transactionAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const revertBillPaymentRoute: RouteDefinition = {
  ...REMEDY_ROUTE.revert_bill_payment,
  scope: WRITE_SCOPE,
  tags: [BILLS_TAG],
  summary: 'Undo one credit card bill payment',
  request: { body: jsonBody(RevertBillPayment) },
  responses: {
    200: okResponse(
      'Payment reverted (or no-op when there is no such payment, so a repeat is safe)',
      SettledBillSchema,
    ),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = parseBody(RevertBillPayment, req.body, reply) as RevertBillPaymentType;
    if (!input) return reply;
    const flow = () =>
      revertBillPayment(deps, input).map(billAdapters.outcomeToDb).map(transactionAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const updateCardTransactionRoute: RouteDefinition = {
  ...REMEDY_ROUTE.update_card_transaction,
  scope: WRITE_SCOPE,
  tags: [CREDIT_CARDS_TAG],
  summary: 'Update a credit-card transaction',
  request: {
    params: idParam,
    body: jsonBody(wireInCreditCards.UpdateCardTransactionSchema.omit({ id: true })),
  },
  responses: {
    200: okResponse('Transaction updated', TransactionViewSchema),
    404: notFound404,
    409: conflict409,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const id = pathParam(req, 'id');
    const wireIn = parseBodyWithParam(
      wireInCreditCards.UpdateCardTransactionSchema,
      { key: 'id', value: id },
      req.body,
      reply,
    );
    if (!wireIn) return reply;
    const model = creditCardAdapters.updateCardTransactionWireInToModel(wireIn);
    const flow = () =>
      updateCardTransaction(deps, model).map(billAdapters.outcomeToDb).map(transactionAdapters.outcomeToDb);
    return send(reply, await runEffects(flow));
  },
};

const deleteCardTransactionRoute: RouteDefinition = {
  ...REMEDY_ROUTE.delete_card_transaction,
  scope: WRITE_SCOPE,
  tags: [CREDIT_CARDS_TAG],
  summary: 'Delete a credit-card transaction',
  request: { params: idParam, query: confirmQuery },
  responses: {
    200: okResponse('Deleted, or dry-run preview when confirm is omitted', DeleteTransactionOut),
    404: notFound404,
    422: validation422,
  },
  handler: async (req, reply, scope) => {
    const { deps, runEffects } = scope();
    const input = { id: pathParam(req, 'id'), confirm: isConfirmed(req) };
    const flow = () =>
      deleteCardTransaction(deps, input).map(billAdapters.outcomeToDb).map(transactionAdapters.outcomeToDb);
    return send(reply, (await runEffects(flow)).map(transactionAdapters.deleteResultToWireOut));
  },
};

export const creditCardRoutes: RouteDefinition[] = [
  addCardPurchaseRoute,
  importCardStatementRoute,
  listCreditCardsRoute,
  createCreditCardRoute,
  updateCreditCardRoute,
  deleteCreditCardRoute,
  getBillRoute,
  payBillRoute,
  revertBillPaymentRoute,
  updateCardTransactionRoute,
  deleteCardTransactionRoute,
];
