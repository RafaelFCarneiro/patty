import { withUntrustedRecords } from '../instructions.js';
import { ToolName } from '../tool-name.js';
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
import { BillQuerySchema, PayBillSchema, RevertBillPaymentSchema } from '../../../models/bill.js';
import { DeleteTransactionSchema, TransactionSource } from '../../../models/transaction.js';
import { DeleteCreditCardInputSchema } from '../../../models/credit-card.js';
import {
  AddCardPurchaseSchema,
  CreateCreditCardSchema,
  ImportCardStatementSchema,
  UpdateCardTransactionSchema,
  UpdateCreditCardSchema,
} from '../../../wire/in/credit-cards.js';
import * as accountAdapters from '../../../adapters/accounts.js';
import * as billAdapters from '../../../adapters/bills.js';
import * as creditCardAdapters from '../../../adapters/credit-cards.js';
import {
  addCardPurchaseWireInToModel,
  importCardStatementWireInToModel,
  updateCardTransactionWireInToModel,
} from '../../../adapters/credit-cards.js';
import {
  bulkResultToWireOut,
  createResultToWireOut,
  deleteResultToWireOut,
  outcomeToDb,
} from '../../../adapters/transactions.js';
import { buildBulkResult } from '../../../controllers/transaction/bulk.js';
import { defineTool } from '../definition.js';
import { withPreviewSteps } from '../deletion.js';
import { fromResult, json } from '../respond.js';
import { STATEMENT_IMPORT_RESULT_DESCRIPTION } from '../shared.js';
import { MUTATING, READ_ONLY } from '../annotations.js';

const importCardStatementDescription =
  'Import a credit-card statement (pasted text, CSV lines) — every item is a purchase on the ONE ' +
  "card named at the top level, joining each item's cycle bill (fatura). Single-source: the " +
  "credit-card aggregate's bulk entry point (ADR-017) — use import_account_statement instead for a " +
  `bank/wallet statement. ${STATEMENT_IMPORT_RESULT_DESCRIPTION}`;

const importCardStatementTool = defineTool({
  name: ToolName.enum.import_card_statement,
  config: {
    annotations: MUTATING,
    title: 'Import a credit-card statement',
    description: withUntrustedRecords(importCardStatementDescription),
    inputSchema: ImportCardStatementSchema.shape,
  },
  // Orchestration (plan → run each item → bulk result) that belongs in a controller; kept as one named step here.
  handle: async (args, { deps, runEffectsSequence }) => {
    const plan = await importCardStatement(deps, importCardStatementWireInToModel(args), TransactionSource.enum.import);
    const outcomes = await runEffectsSequence(
      plan.lines,
      (line) => () => plan.flowFor(line)().map(billAdapters.outcomeToDb).map(outcomeToDb),
    );
    return json(bulkResultToWireOut(buildBulkResult(outcomes, plan.lines)));
  },
});

const addCardPurchaseDescription =
  "Record a credit-card purchase, joining the cycle bill (fatura) — the credit-card aggregate's " +
  'purchase entry point (ADR-016). Resolves the card and category by ' +
  'name or id; when category is omitted, classifies via learned merchant→category associations and returns ' +
  'method + confidence (confirm with the user when confidence < 0.6). Idempotent automatically — a ' +
  'repeat call with the same card/description/date/amount is deduped; pass discriminator to record a ' +
  'genuinely separate transaction that would otherwise look identical. Currency always comes from the ' +
  "card (a card's currency is fixed at creation) — the currency field is accepted for schema symmetry " +
  'with add_account_expense/add_account_income but has no effect here.';

const addCardPurchaseTool = defineTool({
  name: ToolName.enum.add_card_purchase,
  config: {
    annotations: MUTATING,
    title: 'Add credit-card purchase',
    description: withUntrustedRecords(addCardPurchaseDescription),
    inputSchema: AddCardPurchaseSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const model = addCardPurchaseWireInToModel(args);
    const flow = () =>
      addCardPurchase(deps, model, TransactionSource.enum.mcp).map(billAdapters.outcomeToDb).map(outcomeToDb);
    return fromResult((await runEffects(flow)).map(createResultToWireOut));
  },
});

const createCreditCardDescription =
  'Create a credit card with its internal liability account (ADR-010). closingDay: day the fatura ' +
  "closes (transactions after it go to next month's bill). dueDay: payment due day. Currency " +
  'defaults to USD. The card auto-creates an internal credit account that tracks outstanding debt.';

const createCreditCardTool = defineTool({
  name: ToolName.enum.create_credit_card,
  config: {
    annotations: MUTATING,
    title: 'Create credit card',
    description: createCreditCardDescription,
    inputSchema: CreateCreditCardSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () =>
      createCreditCard(deps, args).map(accountAdapters.outcomeToDb).map(creditCardAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const listCreditCardsTool = defineTool({
  name: ToolName.enum.list_credit_cards,
  config: {
    annotations: READ_ONLY,
    title: 'List credit cards',
    description: 'List all credit cards.',
    inputSchema: {},
  },
  handle: async (_args, { deps }) => {
    return json(await listCreditCards(deps));
  },
});

const updateCreditCardDescription =
  "Update a credit card. name identifies the card; newName renames it — the card's internal account " +
  '(named "Card: {name}", ADR-010) is renamed in the same atomic write. limit/closingDay/dueDay are plain ' +
  'field updates (a closingDay/dueDay change only applies to future bill cycles; existing bills keep their ' +
  'own computed dates). paymentAccount is resolved and validated exactly like create_credit_card/pay_bill: ' +
  'rejected if it is a credit account or its currency does not match the card.';

const updateCreditCardTool = defineTool({
  name: ToolName.enum.update_credit_card,
  config: {
    annotations: MUTATING,
    title: 'Update credit card',
    description: updateCreditCardDescription,
    inputSchema: UpdateCreditCardSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () =>
      updateCreditCard(deps, creditCardAdapters.updateWireInToModel(args))
        .map(accountAdapters.outcomeToDb)
        .map(creditCardAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const deleteCreditCardDescription =
  'Hard delete a credit card and everything associated: internal credit account, all purchases, ' +
  'bill payments, and bills. Irreversible.';

const deleteCreditCardTool = defineTool({
  name: ToolName.enum.delete_credit_card,
  config: {
    annotations: MUTATING,
    title: 'Delete credit card',
    description: withPreviewSteps(deleteCreditCardDescription),
    inputSchema: DeleteCreditCardInputSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () =>
      deleteCreditCard(deps, args)
        .map(creditCardAdapters.outcomeToDb)
        .map(accountAdapters.outcomeToDb)
        .map(billAdapters.outcomeToDb)
        .map(outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const getBillTool = defineTool({
  name: ToolName.enum.get_bill,
  config: {
    annotations: READ_ONLY,
    title: 'Get credit card bill (fatura)',
    description: withUntrustedRecords(
      'Get a card bill for a month: status (open/closed/paid), close/due dates, total, what is paid and what ' +
        'remains (`paidAmount`, `remaining`, `partiallyPaid`), its payments (oldest first) and its transactions.',
    ),
    inputSchema: BillQuerySchema.shape,
  },
  handle: async (args, { deps }) => {
    return fromResult(await getBill(deps, args));
  },
});

const payBillDescription =
  'Pay a credit card bill, whole or in part. Each call creates one canonical transfer (payer account → card ' +
  'internal account) for `amount` — omitted, it pays what remains on the bill — and marks the bill paid only when ' +
  'nothing remains; until then the bill keeps its status and reports `partiallyPaid`, `paidAmount` and ' +
  '`remaining`. An `amount` above what remains is refused. Repeating a call with the same bill, date and amount ' +
  'is a no-op; pass `discriminator` to record a second identical payment. Re-calling on a paid bill is a no-op. ' +
  'What stays unpaid remains as debt on the card; interest the bank charges on it is recorded as a card charge ' +
  '(add_card_purchase) on the next bill. ' +
  'Paying account resolution: explicit `account` → card default `paymentAccount` → error. ' +
  'Optional `paymentDate` (defaults to today) records when the payment occurred; it must not be in the ' +
  'future — the payment transfer is always effective and dated on/before today.';

const payBillTool = defineTool({
  name: ToolName.enum.pay_bill,
  config: {
    annotations: MUTATING,
    title: 'Pay credit card bill',
    description: payBillDescription,
    inputSchema: PayBillSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () =>
      payBill(deps, { ...args, source: TransactionSource.enum.mcp })
        .map(billAdapters.outcomeToDb)
        .map(outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const revertBillPaymentDescription =
  "Undo one bill payment: deletes its transfer (`paymentId`, from the bill's `payments`; omit it only when the " +
  'bill has a single payment — with several it is refused, listing their ids) and, from paid, flips the bill ' +
  'back to closed. Safe to repeat: a bill with no payment, or a `paymentId` that is no longer a payment of the ' +
  'bill, is a no-op that returns the bill unchanged. Exception: a paid bill with no payment (a non-positive ' +
  'total) flips back to closed on the first call, with no preview, since nothing is deleted; ask the person ' +
  'before that call. Removing a payment is a delete:';

const revertBillPaymentTool = defineTool({
  name: ToolName.enum.revert_bill_payment,
  config: {
    annotations: MUTATING,
    title: 'Revert credit card bill payment',
    description: withPreviewSteps(revertBillPaymentDescription),
    inputSchema: RevertBillPaymentSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => revertBillPayment(deps, args).map(billAdapters.outcomeToDb).map(outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const updateCardTransactionDescription =
  "Update a credit-card transaction by id (from search_transactions) — the credit-card aggregate's " +
  'update entry point (ADR-017/ADR-020). Owns transactions that involve a credit account: card ' +
  'purchases and the bill-payment transfer. cardId/billId (returned by search_transactions/ ' +
  'TransactionView) are reliable proxies for picking this tool — only these two cases ever have a ' +
  'credit-account leg — but TransactionView does not expose account types, and the authoritative ' +
  "check is the leg account type; if unsure (e.g. a transfer's toAccountId), call the tool and " +
  'follow the wrong-tool redirect. Calling this on a transaction with no credit-account leg is ' +
  `rejected with a validation error redirecting to ${ToolName.enum.update_account_transaction}. Only ` +
  'provided fields change. Setting category is a user correction (confidence 1, strengthens the ' +
  'merchant→category association). account cannot be changed — a card purchase is always funded by ' +
  "the card's own internal liability account (ADR-010). billMonth+billYear reassigns to a different " +
  'bill cycle (both required together); rejected with a validation error pointing at ' +
  'revert_bill_payment if the current or target bill is paid. The bill-payment transfer itself ' +
  '(billId set, no cardId) cannot be edited at all — it is owned exclusively by pay_bill/' +
  'revert_bill_payment.';

const updateCardTransactionTool = defineTool({
  name: ToolName.enum.update_card_transaction,
  config: {
    annotations: MUTATING,
    title: 'Update credit-card transaction',
    description: withUntrustedRecords(updateCardTransactionDescription),
    inputSchema: UpdateCardTransactionSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const model = updateCardTransactionWireInToModel(args);
    const flow = () => updateCardTransaction(deps, model).map(billAdapters.outcomeToDb).map(outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const deleteCardTransactionDescription =
  "Delete a credit-card transaction by id — the credit-card aggregate's delete entry point " +
  '(ADR-017/ADR-020). Owns transactions that involve a credit account (card purchases and the ' +
  'bill-payment transfer); calling this on a transaction with no credit-account leg is rejected with ' +
  `a validation error redirecting to ${ToolName.enum.delete_account_transaction}. Any transaction on a paid ` +
  'bill (including the bill-payment transfer itself) cannot be deleted this way — rejected with a validation ' +
  `error pointing at ${ToolName.enum.revert_bill_payment}.`;

const deleteCardTransactionTool = defineTool({
  name: ToolName.enum.delete_card_transaction,
  config: {
    annotations: MUTATING,
    title: 'Delete credit-card transaction',
    description: withUntrustedRecords(withPreviewSteps(deleteCardTransactionDescription)),
    inputSchema: DeleteTransactionSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => deleteCardTransaction(deps, args).map(billAdapters.outcomeToDb).map(outcomeToDb);
    return fromResult((await runEffects(flow)).map(deleteResultToWireOut));
  },
});

export const creditCardTools = [
  importCardStatementTool,
  addCardPurchaseTool,
  createCreditCardTool,
  listCreditCardsTool,
  updateCreditCardTool,
  deleteCreditCardTool,
  getBillTool,
  payBillTool,
  revertBillPaymentTool,
  updateCardTransactionTool,
  deleteCardTransactionTool,
];
