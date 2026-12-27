import { z } from 'zod';
import { ConfirmationValue, type DeletePreview } from './deletion.js';
import { BillQuerySchema, type BillPeriod, type RawBill } from './bill.js';
import { Id } from './id.js';
import { CurrencyCode } from './money.js';
import { withPersistenceMeta, type Persistable } from '@rfc0/effect-runner';
import {
  CreateTransactionSchema,
  STATEMENT_ITEMS_DESCRIPTION,
  STATEMENT_RAW_INPUT_DESCRIPTION,
  UpdateTransactionSchema,
  type NewTransactionPlan,
} from './transaction.js';
import {
  validationWithRemedy,
  type Ambiguous,
  type DuplicateName,
  type NotFound,
  type ValidationError,
} from './error.js';
import { Remedy } from './remedy.js';
import { CARD_REF_DESCRIPTION } from './resolution.js';

// `.describe()` is domain information — it states what each field is and represents.
// Defaults split by intent: integrity defaults (a value that must exist for the entity to be
// valid) live here; quality-of-life convenience defaults live at the wire boundary
// (see wire/in/credit-cards.ts), keeping the domain contract honest about what is required.
export const CreditCardSchema = z.object({
  id: Id,
  name: z.string().min(1).describe('Card display name'),
  currency: CurrencyCode.describe('Card currency (ISO code); fixed at creation'),
  closingDay: z
    .number()
    .int()
    .min(1)
    .max(28)
    .describe('Day the bill (fatura) closes; transactions after it go to next month'),
  dueDay: z.number().int().min(1).max(28).describe('Day the bill is due for payment'),
  limit: z.number().positive().optional().describe('Credit limit'),
  accountId: Id.describe('Internal liability account (ADR-010)'),
  paymentAccountId: Id.optional().describe('Default paying account for bill payment'),
});
export type CreditCard = z.infer<typeof CreditCardSchema>;

// Entity tag for this aggregate's `Persistable`s.
export const CREDIT_CARD_ENTITY_TAG = 'creditCard';

// `CreditCard` plus the optimistic-concurrency `version` token. Never sent over the wire.
export const CreditCardEntitySchema = withPersistenceMeta(CreditCardSchema);
export type CreditCardEntity = z.infer<typeof CreditCardEntitySchema>;

export const CreateCreditCardSchema = CreditCardSchema.omit({
  id: true,
  accountId: true,
  paymentAccountId: true,
}).extend({
  paymentAccount: z.string().min(1).optional().describe('Default paying account name or id for bill payment'),
});
export type CreateCreditCard = z.infer<typeof CreateCreditCardSchema>;

/** Card-aggregate update schema (mirrors `UpdateAccountSchema`, Feature Design 007): identifies the
 *  card by its current `name`; `newName` renames it. `currency` is fixed once a card exists — it's
 *  baked into the card's internal account and every existing transaction's denormalized currency —
 *  so, like `UpdateCardTransactionSchema`'s `account` field, it's kept reachable (not omitted) so
 *  the controller can reject it with a helpful `cardErrors.currencyChangeRejected` rather than a
 *  generic unrecognized-key error. */
export const UpdateCreditCardSchema = CreditCardSchema.omit({
  id: true,
  currency: true,
  accountId: true,
  paymentAccountId: true,
})
  .partial({ closingDay: true, dueDay: true })
  .extend({
    name: CreditCardSchema.shape.name.describe(CARD_REF_DESCRIPTION),
    currency: CreditCardSchema.shape.currency
      .optional()
      .describe(
        "Rejected: a card's currency is fixed at creation. Sending this field returns a validation " +
          'error rather than silently no-oping — present only so that error can be raised, not because ' +
          'the currency is changeable',
      ),
    newName: z.string().min(1).optional().describe('New card name'),
    paymentAccount: z.string().min(1).optional().describe('New default paying account name or id for bill payment'),
  });
export type UpdateCreditCard = z.infer<typeof UpdateCreditCardSchema>;

/** Natural input for a credit-card purchase (ADR-016): the transaction core's minimal
 *  `CreateTransactionSchema` (ADR-019) plus `card` (required — the card's own internal liability
 *  account is always the destination) and bill-assignment (`billMonth`/`billYear`) — both are
 *  credit-card-only vocabulary the core no longer carries. Depends on the transaction core's schema
 *  (aggregate → core, the allowed direction) — never the reverse. `z.strictObject`: `account` is a
 *  meaningful field on the sibling aggregate schema (`AddAccountMovementSchema`), not a
 *  server-managed one — a caller who mistakenly sends it here should get a validation error, not
 *  have it silently stripped. */
export const AddCardPurchaseSchema = z.strictObject(
  CreateTransactionSchema.extend({
    card: z.string().min(1).describe(`${CARD_REF_DESCRIPTION} — joins the cycle bill`),
    billMonth: BillQuerySchema.shape.month
      .optional()
      .describe(
        'Explicit target bill cycle month (1-12) for a card transaction; overrides cycle-based auto-assignment. ' +
          'Provide with billYear together; requires card. Auto-creates the bill if that cycle has none yet',
      ),
    billYear: BillQuerySchema.shape.year.optional().describe('Explicit target bill cycle year; provide with billMonth'),
  }).shape,
);
export type AddCardPurchase = z.infer<typeof AddCardPurchaseSchema>;

/** A single line of an `import_card_statement` request (ADR-017 step 2): same shape as
 *  `AddCardPurchaseSchema` minus `card` (fixed once, at the statement's top level — single-source,
 *  no per-line card) and minus `rawInput`/`subCategory`/`tags` (statement-level concerns: `rawInput`
 *  belongs to the whole pasted statement, and bulk import classifies automatically rather than
 *  taking a sub-category or tags per line — the same reduced shape the retired god bulk item
 *  carried). */
export const ImportCardStatementItemSchema = z.strictObject(
  AddCardPurchaseSchema.omit({
    card: true,
    rawInput: true,
    subCategory: true,
    tags: true,
  }).shape,
);
export type ImportCardStatementItem = z.infer<typeof ImportCardStatementItemSchema>;

/** Credit-card statement import (ADR-017 step 2): single-source — every item is a purchase on the
 *  ONE card named here, joining each line's own cycle bill via `addCardPurchase`. Replaces the god
 *  `create_transactions_bulk`'s per-line card routing entirely (a statement can't carry a
 *  conflicting per-line owner by construction). */
export const ImportCardStatementSchema = z.object({
  card: z
    .string()
    .min(1)
    .describe(`${CARD_REF_DESCRIPTION} — every item in this statement is a purchase on this one card`),
  items: z.array(ImportCardStatementItemSchema).min(1).max(200).describe(STATEMENT_ITEMS_DESCRIPTION),
  rawInput: z.string().optional().describe(STATEMENT_RAW_INPUT_DESCRIPTION),
});
export type ImportCardStatement = z.infer<typeof ImportCardStatementSchema>;

/** Card-aggregate update schema (ADR-017/ADR-019): `.extend`s the core's minimal
 *  `UpdateTransactionSchema` with `account` — kept reachable (not omitted) so it can be explicitly
 *  rejected with a helpful message (`cardErrors.accountChangeRejectedForCard`) rather than a generic
 *  `z.strictObject` unrecognized-key error — and `billMonth`/`billYear`, genuine card-only reassignment
 *  vocabulary. `z.strictObject` still rejects truly foreign fields. */
export const UpdateCardTransactionSchema = z.strictObject(
  UpdateTransactionSchema.extend({
    account: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Rejected: a card transaction is always funded by the card's own internal account. Sending this " +
          'field returns a validation error rather than reassigning it — present only so that error can be ' +
          'raised, not because the account is changeable',
      ),
    billMonth: BillQuerySchema.shape.month
      .optional()
      .describe(
        'Reassign to this bill cycle month (1-12) — the transaction must already be a card transaction. ' +
          'Provide with billYear together. Rejected if the current or target bill is paid; auto-creates the ' +
          'target bill if that cycle has none yet',
      ),
    billYear: BillQuerySchema.shape.year
      .optional()
      .describe('Reassignment target bill cycle year; provide with billMonth'),
  }).shape,
);
export type UpdateCardTransaction = z.infer<typeof UpdateCardTransactionSchema>;

export type CardError = NotFound<'card'> | Ambiguous<'card'> | DuplicateName<'credit_card'> | ValidationError;

const PAID_BILL_IMMUTABLE_MESSAGE =
  'this bill is paid; its transactions cannot be added, removed, or reassigned — revert the bill payment first';

const BILL_PAYMENT_PROTECTED_MESSAGE = 'a bill payment cannot be edited or deleted here; revert the payment instead';

export const cardErrors = {
  duplicateName: (name: string): CardError => ({ code: 'duplicate_name', entity: 'credit_card', name }),
  currencyMismatch: (cardCurrency: CurrencyCode, accountCurrency: CurrencyCode): CardError => ({
    code: 'validation',
    issues: [`currency mismatch: card is ${cardCurrency}, payment account is ${accountCurrency}`],
  }),
  // Field-tied to billMonth/billYear (ADR-019 step 1: moved from models/transaction.ts's
  // transactionErrors, where the core used to raise them itself — the core no longer carries these
  // fields at all, so only the credit-card aggregate, which owns them, can raise these now).
  billPeriodIncomplete: {
    code: 'validation',
    issues: ['billMonth and billYear must be provided together'],
  } satisfies CardError,
  billAssignmentRequiresCard: {
    code: 'validation',
    issues: [
      'billMonth/billYear require a credit-card transaction; provide `card` (create) or the transaction must already have one (update)',
    ],
  } satisfies CardError,
  paidBillImmutable: validationWithRemedy(
    PAID_BILL_IMMUTABLE_MESSAGE,
    Remedy.enum.revert_bill_payment,
  ) satisfies CardError,
  billPaymentProtected: validationWithRemedy(
    BILL_PAYMENT_PROTECTED_MESSAGE,
    Remedy.enum.revert_bill_payment,
  ) satisfies CardError,
  accountChangeRejectedForCard: {
    code: 'validation',
    issues: ["cannot change the account of a card transaction; it is always funded by the card's own internal account"],
  } satisfies CardError,
  currencyChangeRejected: {
    code: 'validation',
    issues: ["cannot change a credit card's currency; it is fixed at creation"],
  } satisfies CardError,
};

export type CardPurchasePlan = NewTransactionPlan & {
  billPeriod: BillPeriod;
  existingBill: RawBill | null;
  cardId: string;
};

/** What deleting a card removes with it: its internal account, its bills and every transaction tied to it. */
export const CreditCardDeletionPreviewSchema = z.object({
  card: z.string(),
  account: z.string().describe('The card’s internal account, removed with it'),
  transactions: z.number().int(),
  bills: z.number().int(),
});
export type CreditCardDeletionPreview = z.infer<typeof CreditCardDeletionPreviewSchema>;

export const DeleteCreditCardInputSchema = z.object({
  card: z.string().min(1).describe(CARD_REF_DESCRIPTION),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteCreditCardInput = z.infer<typeof DeleteCreditCardInputSchema>;

export type DeleteCreditCardResult = { deleted: true; card: string } | DeletePreview<CreditCardDeletionPreview>;

export type BillReassignment = { reassignedBillId: string | undefined; billPersistables: Persistable[] };
