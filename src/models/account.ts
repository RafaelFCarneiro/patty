import { z } from 'zod';
import { ConfirmationValue } from './deletion.js';
import { Id } from './id.js';
import { ConvertedValueSchema } from './currency-rate.js';
import { AccountHoldingsSchema, NetWorthHoldingsSchema, type PositionValuation } from './investment/core.js';
import { CurrencyCode, Money } from './money.js';
import { IsoDate } from './date.js';
import { withPersistenceMeta } from '@rfc0/effect-runner';
import {
  CreateTransactionSchema,
  DISCRIMINATOR_DESCRIPTION,
  STATEMENT_ITEMS_DESCRIPTION,
  STATEMENT_RAW_INPUT_DESCRIPTION,
  TransactionStatus,
  UpdateTransactionSchema,
  type TransactionEntity,
  type TransactionSource,
} from './transaction.js';
import {
  validationWithRemedy,
  type Ambiguous,
  type DuplicateName,
  type InUse,
  type NotFound,
  type ValidationError,
} from './error.js';
import { Remedy } from './remedy.js';
import { ACCOUNT_REF_DESCRIPTION } from './resolution.js';
import type { LabelMap } from './locale.js';

export const AccountType = z.enum(['checking', 'savings', 'wallet', 'investment', 'credit']);
export type AccountType = z.infer<typeof AccountType>;

export const accountTypeLabels: LabelMap<AccountType> = {
  checking: { en: 'Checking', pt: 'Conta corrente', es: 'Cuenta corriente' },
  savings: { en: 'Savings', pt: 'Poupança', es: 'Ahorros' },
  wallet: { en: 'Wallet', pt: 'Carteira', es: 'Billetera' },
  investment: { en: 'Investment', pt: 'Investimentos', es: 'Inversiones' },
  credit: { en: 'Credit card', pt: 'Cartão de crédito', es: 'Tarjeta de crédito' },
};

// `.describe()` is domain information — it states what each field is and represents.
// Defaults split by intent: integrity defaults (a value that must exist for the entity to be
// valid, e.g. initialBalance → 0) live here; quality-of-life convenience defaults live at the
// wire boundary (see wire/in/accounts.ts), keeping the domain contract honest about what is required.
const INITIAL_BALANCE_DESCRIPTION = 'Balance at account creation; current balance is always derived';

export const AccountSchema = z.object({
  id: Id,
  name: z.string().min(1).describe('Account name'),
  type: AccountType.describe('checking | savings | wallet | investment (credit is card-managed)'),
  typeLabel: z.string().optional(),
  currency: CurrencyCode.describe('Account currency (ISO code); fixed once the account has activity'),
  initialBalance: z.number().default(0).describe(INITIAL_BALANCE_DESCRIPTION),
});
export type Account = z.infer<typeof AccountSchema>;

// The persistence-side entity (docs/canonical/functional-core-imperative-shell.md): `Account` plus
// the optimistic-concurrency `version` token. Never sent over the wire — kept off `AccountSchema`
// itself so every existing account-returning flow (which reuses `AccountSchema` as its wire/out
// shape) stays unchanged. Only flows that build `Persistable`s and `adapters/accounts.ts`'s
// model→row adaptation (`modelToDb`/`persistableToDb`) speak `AccountEntity` — the applier itself
// doesn't: by the time a batch reaches `diplomat/db`, it's already been adapted to a plain row
// (`versionedTableApplier` in `diplomat/db/effects.ts` is entity-agnostic).
export const AccountEntitySchema = withPersistenceMeta(
  AccountSchema.extend({ cashBeforeHoldings: z.number().nullable().default(null) }),
);
export type AccountEntity = z.infer<typeof AccountEntitySchema>;

// The account aggregate owns its own entity tag — `@rfc0/effect-runner`'s `Persistable` is generic over any
// entity's tag/model and never lists this constant itself, so adding a new converted aggregate
// never means editing that shared file.
export const ACCOUNT_ENTITY_TAG = 'account';

export const CreateAccountSchema = AccountSchema.omit({ id: true, typeLabel: true });
export type CreateAccount = z.infer<typeof CreateAccountSchema>;

export const UpdateAccountSchema = AccountSchema.omit({ id: true, typeLabel: true })
  .partial({ type: true, currency: true })
  // zod 4 applies a default inside `.partial()`, so an update that omits the balance would reset it to 0:
  // the balance is restated as plainly optional (an omitted field means "leave it as it is").
  .extend({
    name: AccountSchema.shape.name.describe(ACCOUNT_REF_DESCRIPTION),
    initialBalance: z.number().optional().describe(INITIAL_BALANCE_DESCRIPTION),
    newName: z.string().min(1).optional().describe('New account name'),
  });
export type UpdateAccount = z.infer<typeof UpdateAccountSchema>;

export const AccountBalanceSchema = AccountSchema.extend({
  balance: z.number(),
  income: z.number(),
  expenses: z.number(),
  transfersIn: z.number(),
  transfersOut: z.number(),
  buyLegs: z.number().describe('Cash paid out by buys through today (quantity × price + fees), on the cash account'),
  sellLegs: z
    .number()
    .describe('Cash received from sells through today (quantity × price − fees), on the cash account'),
  projectedBalance: z.number().optional().describe('Effective balance + pending through projectedAsOf, if supplied'),
  converted: ConvertedValueSchema.optional().describe(
    'Read-time valuation of balance in the base currency (ADR-026); absent when no exchange rate is on file',
  ),
  holdings: AccountHoldingsSchema.optional().describe(
    'Only on an investment account with positions (Feature Design 023): its cash balance, the market value of its holdings in ' +
      'the base currency, and their total. `balance` stays the cash balance',
  ),
});
export type AccountBalance = z.infer<typeof AccountBalanceSchema>;

export type AccountSnapshots = Record<string, AccountEntity>;

export type BalancesAndHoldings = { balances: AccountBalance[]; holdings: PositionValuation[] };

export const ConsolidatedNetWorthSchema = z.object({
  baseCurrency: CurrencyCode.describe('The base currency all included balances are summed in'),
  total: z.number().describe('Sum of every included balance converted value'),
  excluded: z
    .array(Id)
    .describe('Account ids left out of total because no exchange rate is on file for their currency'),
  holdings: NetWorthHoldingsSchema.optional().describe(
    'Only when an account holds positions (Feature Design 023): the market value of the holdings, already part of `total`, and ' +
      'the positions left out of it (no price or no exchange rate)',
  ),
});
export type ConsolidatedNetWorth = z.infer<typeof ConsolidatedNetWorthSchema>;

export const AccountBalancesResultSchema = z.object({
  balances: z.array(AccountBalanceSchema),
  consolidatedNetWorth: ConsolidatedNetWorthSchema,
});
export type AccountBalancesResult = z.infer<typeof AccountBalancesResultSchema>;

/** Natural input for an account expense/income: the transaction core's minimal
 *  `CreateTransactionSchema` plus `account`, minus `type` (the movement kind is the tool
 *  itself — `add_account_expense` vs. `add_account_income` — not a field; card/bill-assignment
 *  vocabulary never reaches this schema at all, since the core no longer carries it). `account`
 *  stays optional: an omitted account records an unattached (e.g. cash) movement. Depends on the
 *  transaction core's schema (aggregate → core, the allowed direction) — never the reverse.
 *  `z.strictObject`: `card`/`type`/`billMonth`/`billYear` are meaningful fields on the sibling aggregate
 *  schema (`AddCardPurchaseSchema`), not server-managed ones — a caller who mistakenly sends them
 *  here should get a validation error, not have them silently stripped. */
export const AddAccountMovementSchema = z.strictObject(
  CreateTransactionSchema.extend({
    account: z.string().min(1).optional().describe(`${ACCOUNT_REF_DESCRIPTION}, e.g. "Nubank"`),
  }).omit({ type: true }).shape,
);
export type AddAccountMovement = z.infer<typeof AddAccountMovementSchema>;

/** A single line of an `import_account_statement` request: the transaction core's minimal
 *  `CreateTransactionSchema` minus `rawInput`/`subCategory`/`tags` (statement-level concerns) — no
 *  `account` (fixed once, at the statement's top level — single-source, no per-line account) and no
 *  `card`/`billMonth`/`billYear` (card/bill-assignment vocabulary the core never carries). Unlike
 *  `AddAccountMovementSchema`, `type` stays required — a statement line still needs its own
 *  expense-vs-income marker, since the movement kind isn't fixed by which tool was called. */
export const ImportAccountStatementItemSchema = z.strictObject(
  CreateTransactionSchema.omit({
    rawInput: true,
    subCategory: true,
    tags: true,
  }).shape,
);
export type ImportAccountStatementItem = z.infer<typeof ImportAccountStatementItemSchema>;

/** Account statement import: single-source — every item is an expense or income (per item's
 *  `type`) on the ONE account named here (omit for unattached, e.g. cash, movements), via
 *  `addAccountExpense`/`addAccountIncome`. A statement can't carry a conflicting per-line owner
 *  by construction. */
export const ImportAccountStatementSchema = z.object({
  account: z
    .string()
    .min(1)
    .optional()
    .describe(
      `${ACCOUNT_REF_DESCRIPTION} — every item in this statement belongs to this one account; omit for unattached (e.g. cash) movements`,
    ),
  items: z.array(ImportAccountStatementItemSchema).min(1).max(200).describe(STATEMENT_ITEMS_DESCRIPTION),
  rawInput: z.string().optional().describe(STATEMENT_RAW_INPUT_DESCRIPTION),
});
export type ImportAccountStatement = z.infer<typeof ImportAccountStatementSchema>;

/** Account-aggregate update schema: `.extend`s the core's minimal `UpdateTransactionSchema` with
 *  `account` — the core no longer carries bill-assignment (`billMonth`/`billYear`) at all, so it
 *  structurally can't reach this schema (mirrors `AddAccountMovementSchema`'s create-side shape).
 *  `z.strictObject`: same REST-boundary-only reasoning as `AddAccountMovementSchema` above. */
export const UpdateAccountTransactionSchema = z.strictObject(
  UpdateTransactionSchema.extend({
    account: z.string().min(1).optional().describe('New account name or id'),
  }).shape,
);
export type UpdateAccountTransaction = z.infer<typeof UpdateAccountTransactionSchema>;

/** Natural input for a transfer: account-context vocabulary — a transfer request is an
 *  account-aggregate concern even though it persists as a transaction row via the shared core
 *  primitive (account → core, the allowed direction). `z.strictObject`: same REST-boundary-only
 *  reasoning as `AddAccountMovementSchema` above. */
export const CreateTransferSchema = z.strictObject(
  z.object({
    from: z.string().min(1).describe('Source account name or id'),
    to: z.string().min(1).describe('Destination account name or id'),
    amount: Money.describe('Transfer amount in full units'),
    status: TransactionStatus.optional().describe('pending | effective; omit for date-aware default'),
    date: IsoDate.optional().describe('YYYY-MM-DD; defaults to today'),
    description: z.string().optional().describe('e.g. "aporte mensal"'),
    discriminator: z.string().min(1).optional().describe(DISCRIMINATOR_DESCRIPTION),
  }).shape,
);
export type CreateTransfer = z.infer<typeof CreateTransferSchema>;

/**
 * What counts as a reference to an account — the domain's definition of what blocks
 * destructive/structural changes (delete, type/currency edits). The repo populates the counts;
 * `logic/account.ts` predicates interpret them.
 */
export type AccountReferences = { transactions: number; recurring: number; cards: number; investmentEvents: number };

export type AccountError =
  | NotFound<'account'>
  | Ambiguous<'account'>
  | DuplicateName<'account'>
  | InUse<'account', AccountReferences>
  | ValidationError;

const CREDIT_REJECTED_MESSAGE = 'credit accounts are managed by their credit card — use the card flow instead';
const creditTransferFromMessage = (name: string): string =>
  `cannot transfer from a credit account (${name}) — pay the card's bill instead`;
const creditTransferToMessage = (name: string): string =>
  `cannot transfer to a credit account (${name}) — pay the card's bill instead`;

export const accountErrors = {
  creditRejected: (remedy: Remedy): AccountError => validationWithRemedy(CREDIT_REJECTED_MESSAGE, remedy),
  duplicateName: (name: string): AccountError => ({ code: 'duplicate_name', entity: 'account', name }),
  inUse: (name: string, references: AccountReferences): AccountError => ({
    code: 'in_use',
    entity: 'account',
    name,
    references,
  }),
  typeImmutable: (transactions: number): AccountError => ({
    code: 'validation',
    issues: [`type cannot be changed — account has ${transactions} transaction(s)`],
  }),
  typeImmutableHoldings: (investmentEvents: number): AccountError => ({
    code: 'validation',
    issues: [`type cannot be changed — account has ${investmentEvents} investment event(s)`],
  }),
  currencyImmutableTransactions: (transactions: number): AccountError => ({
    code: 'validation',
    issues: [`currency cannot be changed — account has ${transactions} transaction(s)`],
  }),
  currencyImmutableRecurring: {
    code: 'validation',
    issues: ['currency cannot be changed — account has recurring rules that persist the original currency'],
  } satisfies AccountError,
  currencyImmutableHoldings: (investmentEvents: number): AccountError => ({
    code: 'validation',
    issues: [`currency cannot be changed — account has ${investmentEvents} investment event(s)`],
  }),
  currencyImmutableCards: {
    code: 'validation',
    issues: ['currency cannot be changed — account is a credit card payment account'],
  } satisfies AccountError,
  creditPostRejected: {
    code: 'validation',
    issues: ['cannot post directly to a credit account — use the card parameter instead'],
  } satisfies AccountError,
  creditTransferFromRejected: (name: string): AccountError =>
    validationWithRemedy(creditTransferFromMessage(name), Remedy.enum.pay_bill),
  creditTransferToRejected: (name: string): AccountError =>
    validationWithRemedy(creditTransferToMessage(name), Remedy.enum.pay_bill),
  creditPaymentRejected: {
    code: 'validation',
    issues: ['payment account cannot be a credit account'],
  } satisfies AccountError,
  currencyMismatch: (cardCurrency: CurrencyCode, payerCurrency: CurrencyCode): AccountError => ({
    code: 'validation',
    issues: [`currency mismatch: card is ${cardCurrency}, payer is ${payerCurrency}`],
  }),
  sameAccount: {
    code: 'validation',
    issues: ['from and to must be different accounts'],
  } satisfies AccountError,
  crossCurrencyTransfer: (
    from: Pick<Account, 'name' | 'currency'>,
    to: Pick<Account, 'name' | 'currency'>,
  ): AccountError => ({
    code: 'validation',
    issues: [
      `cross-currency transfer not supported yet: ${from.name} is ${from.currency}, ${to.name} is ${to.currency}`,
    ],
  }),
  // Transfer mutation policy: only the account aggregate's update ever reaches a mutable transfer
  // (the credit-card aggregate's only transfer, the bill-payment transfer, is blocked outright by
  // its own bill-process guard, never by these).
  transferTypeImmutable: {
    code: 'validation',
    issues: ['cannot change the type of a transfer transaction'],
  } satisfies AccountError,
  transferCategoryRejected: {
    code: 'validation',
    issues: ['transfer transactions cannot have a category or sub-category'],
  } satisfies AccountError,
};

export type TransferFacts = {
  id: string;
  today: string;
  input: CreateTransfer;
  from: Pick<Account, 'id' | 'name' | 'currency'>;
  to: Pick<Account, 'id' | 'name'>;
  source: TransactionSource;
  decimals: number;
};

export type TransferPlan = { entity: TransactionEntity; idempotencyKey: string };

export const ACCOUNT_OWNED_TYPES: ReadonlySet<AccountType> = new Set([
  AccountType.enum.checking,
  AccountType.enum.savings,
  AccountType.enum.wallet,
  AccountType.enum.investment,
]);

export type PendingParts = {
  income: number;
  expenses: number;
  transfersIn: number;
  transfersOut: number;
};

export type TradeLegs = { buyLegs: number; sellLegs: number };

export type MovementParts = PendingParts & TradeLegs;

export type CashMovements = { movements: MovementParts; legsAhead: number };

export type EffectiveBalance = { balance: number; legsAhead: number };

export type BalanceParts = MovementParts & { initialBalance: number };

/** What deleting an account removes: the account alone, since one that anything still uses is refused. */
export const AccountDeletionPreviewSchema = z.object({
  account: z.string(),
  type: AccountType,
  currency: CurrencyCode,
  initialBalance: z.number().describe('The opening balance that leaves balances and net worth with the account'),
});
export type AccountDeletionPreview = z.infer<typeof AccountDeletionPreviewSchema>;

export const DeleteAccountInputSchema = z.object({
  name: z.string().min(1).describe(ACCOUNT_REF_DESCRIPTION),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteAccountInput = z.infer<typeof DeleteAccountInputSchema>;
