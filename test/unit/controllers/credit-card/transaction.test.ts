import { Remedy } from '../../../../src/models/remedy.js';
import { describe, expect, it } from 'vitest';
import {
  addCardPurchase,
  deleteCardTransaction,
  importCardStatement,
  updateCardTransaction,
} from '../../../../src/controllers/credit-card/transaction.js';
import type { Deps } from '../../../../src/controllers/deps.js';
import { toIsoDate } from '../../../../src/logic/period.js';
import { AccountType, type Account } from '../../../../src/models/account.js';
import type { CreditCard } from '../../../../src/models/credit-card.js';
import { CurrencyCode } from '../../../../src/models/money.js';
import { Locale } from '../../../../src/models/locale.js';
import { BillStatus, type RawBill } from '../../../../src/models/bill.js';
import { PersistOp, type PersistOutcome } from '@rfc0/effect-runner';
import {
  TransactionSource,
  type RawTransactionView,
  type TransactionView,
} from '../../../../src/models/transaction.js';
import type { ValidationError } from '../../../../src/models/error.js';
import { TRANSACTION_TAG_ENTITY_TAG } from '../../../../src/models/transaction-tag.js';
import { SEEDED_CURRENCIES } from '../../fixtures/currencies.js';
import { confirmedDelete, testConfirmations } from '../../fixtures/confirmations.js';

const account = (overrides: Partial<Account> = {}): Account => ({
  id: 'acc-checking',
  name: 'Checking',
  type: AccountType.enum.checking,
  currency: CurrencyCode.enum.USD,
  initialBalance: 0,
  ...overrides,
});

const makeDeps = (overrides: Partial<Deps> = {}): Deps => ({
  confirmations: testConfirmations(),
  accounts: { findById: async () => null } as unknown as Deps['accounts'],
  bills: {} as Deps['bills'],
  budgets: {} as Deps['budgets'],
  categories: {} as Deps['categories'],
  subCategories: {} as Deps['subCategories'],
  correlations: {} as Deps['correlations'],
  creditCards: { findById: async () => card() } as unknown as Deps['creditCards'],
  currencies: { list: async () => SEEDED_CURRENCIES } as unknown as Deps['currencies'],
  currencyRates: {} as Deps['currencyRates'],
  dashboards: {} as Deps['dashboards'],
  health: {} as Deps['health'],
  history: {} as Deps['history'],
  instance: {} as Deps['instance'],
  merchants: { matchCandidates: async () => [] } as unknown as Deps['merchants'],
  recurring: {} as Deps['recurring'],
  settings: {} as Deps['settings'],
  tags: { list: async () => [] } as unknown as Deps['tags'],
  transactions: {} as Deps['transactions'],
  assets: {} as Deps['assets'],
  assetPrices: {} as Deps['assetPrices'],
  investments: {} as Deps['investments'],
  clock: () => new Date('2026-06-01'),
  newId: () => 'test-id',
  locale: async () => Locale.enum.en,
  rateStaleness: { fiatHours: 24, cryptoHours: 1 },
  priceStaleness: { marketHours: 72, manualDays: 31 },
  ...overrides,
});

const card = (overrides: Partial<CreditCard> = {}): CreditCard => ({
  id: 'card-1',
  name: 'Test Card',
  currency: CurrencyCode.enum.USD,
  closingDay: 28,
  dueDay: 5,
  accountId: 'acc-card-internal',
  ...overrides,
});

const rawBill = (overrides: Partial<RawBill> = {}): RawBill => ({
  id: 'bill-1',
  creditCardId: 'card-1',
  month: 6,
  year: 2026,
  closeDate: '2026-06-28',
  dueDate: '2026-07-05',
  status: BillStatus.enum.open,
  version: 2,
  ...overrides,
});

/** Deterministic, distinguishable ids across a single test — the default `makeDeps` `newId`
 *  returns a constant, which would make a fresh bill id and a fresh transaction id collide in the
 *  same assertion. */
const sequentialNewId = (): (() => string) => {
  let n = 0;
  return () => `id-${n++}`;
};

describe('addCardPurchase — the write is returned as data, not performed (ADR-021 phase 2b)', () => {
  it('on a brand-new cycle, emits a bill insert before a transaction insert referencing it', async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
      newId: sequentialNewId(),
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'New purchase',
        amount: 30,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
      },
      TransactionSource.enum.mcp,
    );

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    expect(persist).toHaveLength(3);
    expect(persist[0]).toMatchObject({ op: PersistOp.enum.insert, entity: 'bill' });
    const billModel = (persist[0] as { model: { id: string; creditCardId: string; status: string } }).model;
    expect(billModel.creditCardId).toBe('card-1');
    expect(billModel.status).toBe(BillStatus.enum.open);
    expect(persist[1]).toMatchObject({ op: PersistOp.enum.insert, entity: 'merchant' });

    expect(persist[2]).toMatchObject({ op: PersistOp.enum.insert, entity: 'transaction' });
    const txModel = (persist[2] as { model: { refs: { billId?: string } } }).model;
    expect(txModel.refs.billId).toBe(billModel.id);
  });

  it('derives a DIFFERENT key for two otherwise-identical purchases targeting different bill cycles', async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
    });
    const shared = { description: 'Purchase', amount: 30, type: 'expense' as const, card: 'Test Card' };

    const juneResult = await addCardPurchase(
      deps,
      { ...shared, billMonth: 6, billYear: 2026 },
      TransactionSource.enum.mcp,
    );
    const julyResult = await addCardPurchase(
      deps,
      { ...shared, billMonth: 7, billYear: 2026 },
      TransactionSource.enum.mcp,
    );

    expect(idempotencyKeyOfPurchase(juneResult._unsafeUnwrap().persist)).not.toBe(
      idempotencyKeyOfPurchase(julyResult._unsafeUnwrap().persist),
    );
  });

  it('on an existing open cycle, emits a version-guarded bill touch (not an insert)', async () => {
    const existingBill = rawBill();
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => existingBill } as unknown as Deps['bills'],
      newId: sequentialNewId(),
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'Repeat cycle purchase',
        amount: 12,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
      },
      TransactionSource.enum.mcp,
    );

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    expect(persist).toHaveLength(3);
    expect(persist[0]).toMatchObject({
      op: PersistOp.enum.update,
      entity: 'bill',
      model: { id: existingBill.id, version: existingBill.version },
    });
    expect(persist[1]).toMatchObject({ op: PersistOp.enum.insert, entity: 'merchant' });
    const txModel = (persist[2] as { model: { refs: { billId?: string } } }).model;
    expect(txModel.refs.billId).toBe(existingBill.id);
  });

  it('rejects landing on an already-paid bill before building any write', async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => rawBill({ status: BillStatus.enum.paid }) } as unknown as Deps['bills'],
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'Blocked purchase',
        amount: 12,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
      },
      TransactionSource.enum.mcp,
    );

    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    expect((error as ValidationError).remedy).toBe(Remedy.enum.revert_bill_payment);
  });

  it('on a merchant match, emits a merchant insert ordered before the transaction insert (rule 5)', async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
      merchants: {
        matchCandidates: async () => [
          {
            merchantKey: 'uber',
            categoryId: 'cat-transport',
            categoryName: 'Transport',
            weight: 3,
            origin: 'rule',
            isBrand: true,
          },
        ],
      } as unknown as Deps['merchants'],
      newId: sequentialNewId(),
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'Uber ride',
        amount: 15,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
      },
      TransactionSource.enum.mcp,
    );

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    // Bill leads (its own FK reason); the merchant insert precedes the transaction it's on
    // (transactions.merchant_key FKs merchants.key) — bill, merchant, transaction.
    expect(persist).toHaveLength(3);
    expect(persist[0]).toMatchObject({ op: PersistOp.enum.insert, entity: 'bill' });
    expect(persist[1]).toEqual({ op: PersistOp.enum.insert, entity: 'merchant', model: { key: 'uber' } });
    expect(persist[2]).toMatchObject({ op: PersistOp.enum.insert, entity: 'transaction' });
  });

  it("response() resolves the transaction's own outcome by entity tag, regardless of position (ADR-023)", async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
      newId: sequentialNewId(),
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'Response check',
        amount: 30,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
      },
      TransactionSource.enum.mcp,
    );
    const outcome = result._unsafeUnwrap();
    expect(typeof outcome.response).toBe('function');

    const billOutcome: PersistOutcome = { entity: 'bill', applied: true };
    const txOutcome: PersistOutcome = {
      entity: 'transaction',
      applied: true,
      read: {
        id: 'tx-new',
        description: 'Response check',
        amount: 30,
        type: 'expense',
        status: 'effective',
        date: '2026-06-15',
        currency: 'USD',
        source: 'mcp',
        idempotencyKey: 'k4',
        classification: { method: 'none', confidence: 0 },
        tags: [],
        version: 0,
      } as RawTransactionView,
    };
    const responseFn = outcome.response as (outcomes: PersistOutcome[]) => {
      created: boolean;
      transaction: { id: string };
    };

    // The transaction's outcome resolves correctly whether it trails the batch (the real shape
    // the shell produces for this flow) or leads it — proving resolution is by entity tag, never
    // by position.
    expect(responseFn([billOutcome, txOutcome]).transaction.id).toBe('tx-new');
    expect(responseFn([txOutcome, billOutcome]).transaction.id).toBe('tx-new');
    expect(responseFn([billOutcome, txOutcome]).created).toBe(true);
  });
});

describe('addCardPurchase — tag-set resolution (ADR-023 step 2)', () => {
  it('resolves given tag names into a trailing tag-set Persistable', async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
      tags: { list: async () => [{ id: 'tag-work', name: 'work' }] } as unknown as Deps['tags'],
      newId: sequentialNewId(),
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'Tagged purchase',
        amount: 10,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
        tags: ['work'],
      },
      TransactionSource.enum.mcp,
    );

    const { persist } = result._unsafeUnwrap();
    expect(persist.find((p) => p.entity === TRANSACTION_TAG_ENTITY_TAG)).toEqual({
      op: PersistOp.enum.insert,
      entity: TRANSACTION_TAG_ENTITY_TAG,
      // Addressed by the flow's own minted transaction id (sequentialNewId's first mint).
      model: { transactionId: 'id-0', tagIds: ['tag-work'] },
    });
  });

  it("a duplicate replay's response keeps the surviving row's tags, not the replay's matched names", async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
      tags: { list: async () => [{ id: 'tag-work', name: 'work' }] } as unknown as Deps['tags'],
      newId: sequentialNewId(),
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'Replay attempt',
        amount: 10,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
        tags: ['work'],
      },
      TransactionSource.enum.mcp,
    );
    const outcome = result._unsafeUnwrap();

    // The shell reports the duplicate: the insert no-op'd, the replay's tag set no-op'd with it
    // (its minted id was never inserted), and the read-back view is the surviving row — whose own
    // tags are untouched (ADR-023 step 3).
    const surviving = {
      ...cardOwnedTx,
      id: 'existing-id',
      description: 'Original',
      tags: ['finance'],
    };
    const responseFn = outcome.response as (outcomes: PersistOutcome[]) => {
      created: boolean;
      transaction: { tags?: string[] };
    };
    // The tag-set Persistable no-op'd too — this is what the overlay gate must key off, not the
    // transaction's own applied flag.
    const response = responseFn([
      { entity: 'bill', applied: true },
      { entity: 'transaction', applied: false, read: surviving },
      { entity: TRANSACTION_TAG_ENTITY_TAG, applied: false },
    ]);

    expect(response.created).toBe(false);
    expect(response.transaction.tags).toEqual(['finance']);
  });

  it('omitting tags emits no tag-set Persistable and never reads the tag catalog', async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
      tags: {
        list: () => {
          throw new Error('must not read the tag catalog when tags is omitted');
        },
      } as unknown as Deps['tags'],
    });

    const result = await addCardPurchase(
      deps,
      {
        description: 'Untagged purchase',
        amount: 10,
        type: 'expense',
        date: '2026-06-15',
        card: 'Test Card',
      },
      TransactionSource.enum.mcp,
    );

    const { persist } = result._unsafeUnwrap();
    expect(persist.some((p) => p.entity === TRANSACTION_TAG_ENTITY_TAG)).toBe(false);
  });
});

/** The derived idempotencyKey off the transaction Persistable in a flow's persist batch. */
const idempotencyKeyOfPurchase = (persist: readonly { entity: string; idempotencyKey?: string }[]): string =>
  (persist.find((p) => p.entity === 'transaction') as { idempotencyKey: string }).idempotencyKey;

describe('importCardStatement — pure per-line plan for the shell', () => {
  it("defaults every line's date, stamps rawInput onto each, and carries discriminator through", async () => {
    const clock = new Date('2026-06-10');
    const deps = makeDeps({
      clock: () => clock,
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
    });

    const plan = await importCardStatement(
      deps,
      {
        card: 'Test Card',
        items: [
          { description: 'Coffee', amount: 5, type: 'expense' },
          { description: 'Taxi', amount: 12, type: 'expense', date: '2026-06-01', discriminator: 'explicit' },
        ],
        rawInput: 'pasted statement text',
      },
      TransactionSource.enum.import,
    );

    expect(plan.lines).toHaveLength(2);
    expect(plan.lines[0]).toMatchObject({ date: toIsoDate(clock), rawInput: 'pasted statement text' });
    expect(plan.lines[1]).toMatchObject({ date: '2026-06-01', discriminator: 'explicit' });
  });

  it("flowFor binds a defaulted line to addCardPurchase's own single-line flow, with the fixed card", async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card()] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
      newId: sequentialNewId(),
    });

    const plan = await importCardStatement(
      deps,
      {
        card: 'Test Card',
        items: [{ description: 'Plan line', amount: 20, type: 'expense', date: '2026-06-15' }],
      },
      TransactionSource.enum.import,
    );

    const result = await plan.flowFor(plan.lines[0]!)();

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    // The batch addCardPurchase itself emits on a fresh cycle: the plan reuses that flow, unmodified.
    expect(persist).toHaveLength(3);
    expect(persist[0]).toMatchObject({ op: PersistOp.enum.insert, entity: 'bill' });
    expect(persist[1]).toMatchObject({ op: PersistOp.enum.insert, entity: 'merchant' });
    expect(persist[2]).toMatchObject({ op: PersistOp.enum.insert, entity: 'transaction' });
  });

  it("resolves the card's currency decimals for the idempotency key, keeping BTC lines distinct", async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [card({ currency: CurrencyCode.enum.BTC })] } as unknown as Deps['creditCards'],
      bills: { findByCycle: async () => null } as unknown as Deps['bills'],
    });

    const plan = await importCardStatement(
      deps,
      {
        card: 'Test Card',
        items: [
          { description: 'BTC buy', amount: 0.12345671, type: 'expense' },
          { description: 'BTC buy', amount: 0.12345679, type: 'expense' },
        ],
      },
      TransactionSource.enum.import,
    );

    const [first, second] = await Promise.all(plan.lines.map((line) => plan.flowFor(line)()));
    expect(idempotencyKeyOfPurchase(first!._unsafeUnwrap().persist)).not.toBe(
      idempotencyKeyOfPurchase(second!._unsafeUnwrap().persist),
    );
  });

  it('builds a valid plan when the card name does not resolve — the line reports notFound independently', async () => {
    const deps = makeDeps({
      creditCards: { list: async () => [] } as unknown as Deps['creditCards'],
    });

    const plan = await importCardStatement(
      deps,
      { card: 'Nonexistent Card', items: [{ description: 'Coffee', amount: 5, type: 'expense' }] },
      TransactionSource.enum.import,
    );

    expect(plan.lines).toHaveLength(1);
    const result = await plan.flowFor(plan.lines[0]!)();
    expect(result.isErr()).toBe(true);
  });
});

const baseTx: RawTransactionView = {
  id: 'tx-1',
  description: 'Card purchase',
  amount: 40,
  type: 'expense',
  status: 'effective',
  date: '2026-06-01',
  currency: 'USD',
  source: 'mcp',
  idempotencyKey: 'existing-key',
  classification: { method: 'none', confidence: 0 },
  tags: [],
  version: 3,
};

const checkingAccountsById = { findById: async () => account({ type: AccountType.enum.checking }) };

describe('updateCardTransaction / deleteCardTransaction — ownership by account type (ADR-020)', () => {
  it('updateCardTransaction rejects a tx with no credit leg, redirecting to update_account_transaction', async () => {
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...baseTx, accountId: 'acc-checking' }),
      } as unknown as Deps['transactions'],
      accounts: checkingAccountsById as unknown as Deps['accounts'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', description: 'Changed' });

    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    expect((error as ValidationError).remedy).toBe(Remedy.enum.update_account_transaction);
  });

  it('deleteCardTransaction rejects a tx with no credit leg, redirecting to delete_account_transaction', async () => {
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...baseTx, accountId: 'acc-checking' }),
      } as unknown as Deps['transactions'],
      accounts: checkingAccountsById as unknown as Deps['accounts'],
    });

    const result = await deleteCardTransaction(deps, { id: 'tx-1' });

    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    expect((error as ValidationError).remedy).toBe(Remedy.enum.delete_account_transaction);
  });
});

describe('updateCardTransaction — category and sub-category together', () => {
  it('is refused as a validation error, by the card patch guard alone', async () => {
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...baseTx, accountId: 'acc-card-internal', cardId: 'card-1' }),
      } as unknown as Deps['transactions'],
      accounts: {
        findById: async () => account({ id: 'acc-card-internal', type: AccountType.enum.credit }),
      } as unknown as Deps['accounts'],
    });
    const result = await updateCardTransaction(deps, { id: 'tx-1', category: 'Food', subCategory: 'Groceries' });
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'validation', issues: [expect.stringContaining('both')] });
  });
});

describe('updateCardTransaction — account field (ADR-019 compose-up watchpoint)', () => {
  // UpdateCardTransactionSchema still accepts `account` (extended onto the minimal core, not
  // omitted) precisely so this dedicated, friendly error fires — a `.strict()` rejection of an
  // unrecognized key would replace it with a generic schema-validation error instead.
  it('rejects a present account with the dedicated accountChangeRejectedForCard message', async () => {
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...baseTx, accountId: 'acc-card-internal', cardId: 'card-1' }),
      } as unknown as Deps['transactions'],
      accounts: {
        findById: async () => account({ id: 'acc-card-internal', type: AccountType.enum.credit }),
      } as unknown as Deps['accounts'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', account: 'Nubank' });

    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    expect((error as ValidationError).issues[0]).toContain('cannot change the account of a card transaction');
  });
});

describe('updateCardTransaction / deleteCardTransaction — bill-payment transfer immutability (ADR-020 §3)', () => {
  // billId set, no cardId: definitionally the transfer pay_bill created — nothing else in the domain
  // has billId without cardId. Its toAccountId is the card's own internal (credit) account — the leg
  // that makes it card-owned under ADR-020's account-type rule.
  const paymentTransfer: TransactionView = {
    ...baseTx,
    cardId: undefined,
    billId: 'bill-1',
    accountId: 'acc-payer',
    toAccountId: 'acc-card-internal',
  };
  const accountsById: Record<string, Account> = {
    'acc-payer': account({ id: 'acc-payer', type: AccountType.enum.checking }),
    'acc-card-internal': account({ id: 'acc-card-internal', type: AccountType.enum.credit }),
  };
  const findById = async (id: string) => accountsById[id] ?? null;

  it('updateCardTransaction rejects any edit, not just reassignment — never via transfer-immutability', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => paymentTransfer } as unknown as Deps['transactions'],
      accounts: { findById } as unknown as Deps['accounts'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', amount: 999 });

    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    // Rejected via the bill-process guard (paidBillImmutable), not transfer-type-immutable —
    // the card aggregate never runs guardTransferMutability (ADR-020 §3/§4).
    expect((error as ValidationError).remedy).toBe(Remedy.enum.revert_bill_payment);
    expect((error as ValidationError).issues[0]).not.toContain('cannot change the type of a transfer');
  });

  it('deleteCardTransaction rejects it via the paid-bill immutability guard', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => paymentTransfer } as unknown as Deps['transactions'],
      accounts: { findById } as unknown as Deps['accounts'],
      bills: {
        get: async () => null,
        findById: async () => ({ id: 'bill-1', status: BillStatus.enum.paid }),
      } as unknown as Deps['bills'],
    });

    const result = await deleteCardTransaction(deps, { id: 'tx-1' });

    expect(result.isErr()).toBe(true);
    const error = result._unsafeUnwrapErr();
    expect(error.code).toBe('validation');
    expect((error as ValidationError).remedy).toBe(Remedy.enum.revert_bill_payment);
  });
});

const cardOwnedTx: RawTransactionView = {
  ...baseTx,
  accountId: 'acc-card-internal',
  cardId: 'card-1',
  billId: 'bill-1',
};
const creditAccountsById = {
  findById: async () => account({ id: 'acc-card-internal', type: AccountType.enum.credit }),
};

describe('updateCardTransaction — bill reassignment is returned as data (ADR-021 phase 2b)', () => {
  it('a plain, non-reassignment edit emits only the transaction update — no bill read at all', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      // Throwing stand-ins prove these are never called for a non-reassignment update — matches
      // the pre-conversion behavior, where only billMonth/billYear reassignment ever reads a bill.
      bills: {
        get: async () => null,
        findById: () => {
          throw new Error('must not read a bill for a non-reassignment update');
        },
        findByCycle: () => {
          throw new Error('must not read a bill for a non-reassignment update');
        },
      } as unknown as Deps['bills'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', description: 'Renamed' });

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    expect(persist).toHaveLength(1);
    expect(persist[0]).toMatchObject({ op: PersistOp.enum.update, entity: 'transaction' });
  });

  it('reassigning to a different open target emits: target touch, current touch, transaction update', async () => {
    const currentBill = rawBill({ id: 'bill-1', month: 6, year: 2026, version: 2 });
    const targetBill = rawBill({ id: 'bill-2', month: 7, year: 2026, version: 5 });
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      creditCards: { findById: async () => card() } as unknown as Deps['creditCards'],
      bills: {
        get: async () => null,
        findById: async () => currentBill,
        findByCycle: async () => targetBill,
      } as unknown as Deps['bills'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', billMonth: 7, billYear: 2026 });

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    expect(persist).toHaveLength(3);
    expect(persist[0]).toMatchObject({
      op: PersistOp.enum.update,
      entity: 'bill',
      model: { id: 'bill-2', version: 5 },
    });
    expect(persist[1]).toMatchObject({
      op: PersistOp.enum.update,
      entity: 'bill',
      model: { id: 'bill-1', version: 2 },
    });
    expect(persist[2]).toMatchObject({ op: PersistOp.enum.update, entity: 'transaction' });
    const txModel = (persist[2] as { model: { refs: { billId?: string } } }).model;
    expect(txModel.refs.billId).toBe('bill-2');
  });

  it('reassigning onto a not-yet-existing target cycle emits a bill insert, not a touch', async () => {
    const currentBill = rawBill({ id: 'bill-1', month: 6, year: 2026, version: 2 });
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      creditCards: { findById: async () => card() } as unknown as Deps['creditCards'],
      bills: {
        get: async () => null,
        findById: async () => currentBill,
        findByCycle: async () => null,
      } as unknown as Deps['bills'],
      newId: sequentialNewId(),
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', billMonth: 8, billYear: 2026 });

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    expect(persist).toHaveLength(3);
    expect(persist[0]).toMatchObject({ op: PersistOp.enum.insert, entity: 'bill' });
  });

  it('reassigning onto the SAME cycle it is already on emits one touch, not two', async () => {
    const currentBill = rawBill({ id: 'bill-1', month: 6, year: 2026, version: 2 });
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      creditCards: { findById: async () => card() } as unknown as Deps['creditCards'],
      bills: {
        get: async () => null,
        findById: async () => currentBill,
        findByCycle: async () => currentBill,
      } as unknown as Deps['bills'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', billMonth: 6, billYear: 2026 });

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    expect(persist).toHaveLength(2);
    expect(persist[0]).toMatchObject({ op: PersistOp.enum.update, entity: 'bill', model: { id: 'bill-1' } });
    expect(persist[1]).toMatchObject({ op: PersistOp.enum.update, entity: 'transaction' });
  });

  it('rejects when the CURRENT bill is paid', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      bills: {
        get: async () => null,
        findById: async () => rawBill({ status: BillStatus.enum.paid }),
      } as unknown as Deps['bills'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', billMonth: 7, billYear: 2026 });

    expect(result.isErr()).toBe(true);
    const error560 = result._unsafeUnwrapErr();
    expect(error560.code).toBe('validation');
    expect((error560 as ValidationError).remedy).toBe(Remedy.enum.revert_bill_payment);
  });

  it('rejects when the TARGET bill is paid', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      creditCards: { findById: async () => card() } as unknown as Deps['creditCards'],
      bills: {
        get: async () => null,
        findById: async () => rawBill({ id: 'bill-1' }),
        findByCycle: async () => rawBill({ id: 'bill-2', status: BillStatus.enum.paid }),
      } as unknown as Deps['bills'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', billMonth: 7, billYear: 2026 });

    expect(result.isErr()).toBe(true);
    const error577 = result._unsafeUnwrapErr();
    expect(error577.code).toBe('validation');
    expect((error577 as ValidationError).remedy).toBe(Remedy.enum.revert_bill_payment);
  });

  it("response() resolves the transaction's own outcome by entity tag, not batch position (ADR-023)", async () => {
    const currentBill = rawBill({ id: 'bill-1', month: 6, year: 2026, version: 2 });
    const targetBill = rawBill({ id: 'bill-2', month: 7, year: 2026, version: 5 });
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      creditCards: { findById: async () => card() } as unknown as Deps['creditCards'],
      bills: {
        get: async () => null,
        findById: async () => currentBill,
        findByCycle: async () => targetBill,
      } as unknown as Deps['bills'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', billMonth: 7, billYear: 2026 });
    const outcome = result._unsafeUnwrap();
    expect(typeof outcome.response).toBe('function');

    const txOutcome: PersistOutcome = {
      entity: 'transaction',
      applied: true,
      read: { ...cardOwnedTx, description: 'Reassigned' },
    };
    // The transaction's outcome trails the batch here (bill writes lead — see the persist-order
    // test above), but resolution is by entity tag, so leading it would work identically too.
    const response = (outcome.response as (outcomes: PersistOutcome[]) => { description: string })([
      { entity: 'bill', applied: true },
      { entity: 'bill', applied: true },
      txOutcome,
    ]);
    expect(response.description).toBe('Reassigned');
  });
});

const newCategory = { id: 'cat-new', name: 'Transporte', kind: 'both', names: null };

describe('updateCardTransaction — merchant learning (ADR-021 rule 5)', () => {
  it('composes a merchant-learning insert into the same atomic batch, before the transaction update', async () => {
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...cardOwnedTx, categoryId: 'cat-old', merchant: 'uber' }),
      } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      categories: { list: async () => [newCategory] } as unknown as Deps['categories'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', category: 'Transporte' });

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    // Merchant insert, then the learning-edge insert (FK: merchant precedes merchant_category),
    // then the transaction update.
    expect(persist).toHaveLength(3);
    expect(persist[0]).toEqual({
      op: PersistOp.enum.insert,
      entity: 'merchant',
      model: { key: 'uber' },
    });
    expect(persist[1]).toEqual({
      op: PersistOp.enum.insert,
      entity: 'merchantCategory',
      model: { merchantKey: 'uber', categoryId: 'cat-new', weightDelta: 1, origin: 'history' },
    });
    expect(persist[2]).toMatchObject({ op: PersistOp.enum.update, entity: 'transaction' });
  });

  it('does not append a merchant-learning Persistable when no category correction was given', async () => {
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...cardOwnedTx, categoryId: 'cat-old', merchant: 'uber' }),
      } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', description: 'No category change' });

    expect(result._unsafeUnwrap().persist).toHaveLength(1);
  });

  it('does not append a merchant-learning Persistable when the transaction has no classified merchant', async () => {
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...cardOwnedTx, categoryId: 'cat-old', merchant: undefined }),
      } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      categories: { list: async () => [newCategory] } as unknown as Deps['categories'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', category: 'Transporte' });

    expect(result._unsafeUnwrap().persist).toHaveLength(1);
  });

  it('places the merchant-learning insert BEFORE the transaction update even when reassigning bills too', async () => {
    const currentBill = rawBill({ id: 'bill-1', month: 6, year: 2026, version: 2 });
    const deps = makeDeps({
      transactions: {
        getById: async () => ({ ...cardOwnedTx, categoryId: 'cat-old', merchant: 'uber' }),
      } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      categories: { list: async () => [newCategory] } as unknown as Deps['categories'],
      creditCards: { findById: async () => card() } as unknown as Deps['creditCards'],
      bills: {
        get: async () => null,
        findById: async () => currentBill,
        findByCycle: async () => currentBill,
      } as unknown as Deps['bills'],
    });

    const result = await updateCardTransaction(deps, {
      id: 'tx-1',
      category: 'Transporte',
      billMonth: 6,
      billYear: 2026,
    });

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    // Same-cycle reassignment dedupes to one bill touch: bill touch, merchant insert,
    // merchant-learning insert, transaction update — in that order (the transaction's own outcome
    // is resolved by entity tag, not position, but the merchant/edge writes still need this order
    // for their own FKs).
    expect(persist).toHaveLength(4);
    expect(persist[0]).toMatchObject({ op: PersistOp.enum.update, entity: 'bill' });
    expect(persist[1]).toMatchObject({ op: PersistOp.enum.insert, entity: 'merchant' });
    expect(persist[2]).toMatchObject({ op: PersistOp.enum.insert, entity: 'merchantCategory' });
    expect(persist[3]).toMatchObject({ op: PersistOp.enum.update, entity: 'transaction' });
  });
});

describe('updateCardTransaction — tag-set resolution (ADR-023 step 2)', () => {
  it('omitting tags emits no tag-set Persistable and never reads the tag catalog', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      tags: {
        list: () => {
          throw new Error('must not read the tag catalog when tags is omitted');
        },
      } as unknown as Deps['tags'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', description: 'Renamed' });

    const { persist } = result._unsafeUnwrap();
    expect(persist.some((p) => p.entity === TRANSACTION_TAG_ENTITY_TAG)).toBe(false);
  });

  it('resolves given tag names into a trailing tag-set Persistable', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      tags: { list: async () => [{ id: 'tag-work', name: 'work' }] } as unknown as Deps['tags'],
    });

    const result = await updateCardTransaction(deps, { id: 'tx-1', tags: ['work'] });

    const { persist } = result._unsafeUnwrap();
    expect(persist.find((p) => p.entity === TRANSACTION_TAG_ENTITY_TAG)).toEqual({
      op: PersistOp.enum.insert,
      entity: TRANSACTION_TAG_ENTITY_TAG,
      model: { transactionId: cardOwnedTx.id, tagIds: ['tag-work'] },
    });
  });
});

describe('deleteCardTransaction — guards + is returned as data (ADR-021 phase 2b)', () => {
  it('dry run (no confirm) still reads the bill for the paid-bill guard, but persists nothing', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      bills: { get: async () => null, findById: async () => rawBill() } as unknown as Deps['bills'],
    });

    const result = await deleteCardTransaction(deps, { id: 'tx-1' });

    expect(result.isOk()).toBe(true);
    const outcome = result._unsafeUnwrap();
    expect(outcome.persist).toEqual([]);
    expect(outcome.response).toMatchObject({ deleted: false, dryRun: true });
  });

  it('confirmed delete emits a version-guarded bill touch before the transaction remove', async () => {
    const bill = rawBill({ id: 'bill-1', version: 4 });
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      bills: { get: async () => null, findById: async () => bill } as unknown as Deps['bills'],
    });

    const result = await confirmedDelete((input) => deleteCardTransaction(deps, input), { id: 'tx-1' });

    expect(result.isOk()).toBe(true);
    const { persist } = result._unsafeUnwrap();
    expect(persist).toHaveLength(3);
    expect(persist[0]).toEqual({
      op: PersistOp.enum.check,
      entity: 'transaction',
      id: 'tx-1',
      version: cardOwnedTx.version,
    });
    expect(persist[1]).toMatchObject({
      op: PersistOp.enum.update,
      entity: 'bill',
      model: { id: 'bill-1', version: 4 },
    });
    expect(persist[2]).toEqual({
      op: PersistOp.enum.delete,
      entity: 'transaction',
      id: 'tx-1',
      version: cardOwnedTx.version,
    });
  });

  it('rejects deleting a transaction whose bill is paid', async () => {
    const deps = makeDeps({
      transactions: { getById: async () => cardOwnedTx } as unknown as Deps['transactions'],
      accounts: creditAccountsById as unknown as Deps['accounts'],
      bills: {
        get: async () => null,
        findById: async () => rawBill({ status: BillStatus.enum.paid }),
      } as unknown as Deps['bills'],
    });

    const result = await deleteCardTransaction(deps, { id: 'tx-1' });

    expect(result.isErr()).toBe(true);
    const error757 = result._unsafeUnwrapErr();
    expect(error757.code).toBe('validation');
    expect((error757 as ValidationError).remedy).toBe(Remedy.enum.revert_bill_payment);
  });
});

describe('an edit that changes the total of a paid bill is refused (Feature Design 025 §7)', () => {
  const purchase: RawTransactionView = { ...cardOwnedTx, id: 'purchase', amount: 100, type: 'expense' };
  const depsOn = (status: BillStatus, target: RawTransactionView = purchase): Deps =>
    makeDeps({
      clock: () => new Date('2026-06-15'),
      transactions: { getById: async () => target } as unknown as Deps['transactions'],
      accounts: {
        findById: async () => account({ id: 'acc-card-internal', type: AccountType.enum.credit }),
      } as unknown as Deps['accounts'],
      bills: {
        findById: async () => rawBill({ status }),
        findByCycle: async () => rawBill({ status }),
        get: async () => ({ bill: rawBill({ status }), cardName: 'Test Card', transactions: [purchase] }),
      } as unknown as Deps['bills'],
    });

  it('raising or lowering the amount, or changing the type, is refused with the paid-bill error', async () => {
    const deps = depsOn(BillStatus.enum.paid);

    const results = await Promise.all([
      updateCardTransaction(deps, { id: 'purchase', amount: 150 }),
      updateCardTransaction(deps, { id: 'purchase', amount: 50 }),
      updateCardTransaction(deps, { id: 'purchase', type: 'income' }),
    ]);

    results.forEach((result) =>
      expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'validation', remedy: Remedy.enum.revert_bill_payment }),
    );
  });

  it('changing the description or the category is allowed', async () => {
    const deps = depsOn(BillStatus.enum.paid);

    expect((await updateCardTransaction(deps, { id: 'purchase', description: 'Renamed' })).isOk()).toBe(true);
    expect((await updateCardTransaction(deps, { id: 'purchase', note: 'memo' })).isOk()).toBe(true);
  });

  it('the same amount edit on a bill that is not paid is allowed', async () => {
    const result = await updateCardTransaction(depsOn(BillStatus.enum.closed), { id: 'purchase', amount: 150 });

    expect(result.isOk()).toBe(true);
  });
});

describe('a bill whose payments exceed its new total is refused (Feature Design 025 §7)', () => {
  const purchase: RawTransactionView = { ...cardOwnedTx, id: 'purchase', amount: 100, type: 'expense' };
  const payment: RawTransactionView = {
    ...baseTx,
    id: 'payment',
    type: 'transfer',
    amount: 60,
    cardId: undefined,
    billId: 'bill-1',
    accountId: 'acc-payer',
    toAccountId: 'acc-card-internal',
  };
  const partlyPaidDeps = (targetTransaction: RawTransactionView, extra: Partial<Deps> = {}): Deps =>
    makeDeps({
      transactions: { getById: async () => targetTransaction } as unknown as Deps['transactions'],
      accounts: {
        findById: async () => account({ id: 'acc-card-internal', type: AccountType.enum.credit }),
      } as unknown as Deps['accounts'],
      bills: {
        findById: async () => rawBill(),
        findByCycle: async () => rawBill(),
        get: async () => ({ bill: rawBill(), cardName: 'Test Card', transactions: [purchase, payment] }),
      } as unknown as Deps['bills'],
      ...extra,
    });
  const refused = (error: unknown) => {
    expect(error).toMatchObject({ code: 'validation', remedy: Remedy.enum.revert_bill_payment });
    expect((error as ValidationError).issues[0]).toContain('below what is already paid (60)');
  };

  it('deleting the purchase that the payment covers is refused', async () => {
    const result = await deleteCardTransaction(partlyPaidDeps(purchase), { id: 'purchase' });

    refused(result._unsafeUnwrapErr());
  });

  it('lowering a purchase below what is paid is refused; raising it or staying above is allowed', async () => {
    const deps = partlyPaidDeps(purchase);

    refused((await updateCardTransaction(deps, { id: 'purchase', amount: 50 }))._unsafeUnwrapErr());
    expect((await updateCardTransaction(deps, { id: 'purchase', amount: 60 })).isOk()).toBe(true);
    expect((await updateCardTransaction(deps, { id: 'purchase', amount: 500 })).isOk()).toBe(true);
  });

  it('an amount edit that stays on the bill writes the bill back under its version', async () => {
    const result = await updateCardTransaction(partlyPaidDeps(purchase), { id: 'purchase', amount: 500 });

    const { persist } = result._unsafeUnwrap();
    expect(persist.filter((p) => p.entity === 'bill')).toEqual([
      expect.objectContaining({ op: PersistOp.enum.update, entity: 'bill' }),
    ]);
  });

  it('turning the purchase into a refund is refused', async () => {
    const result = await updateCardTransaction(partlyPaidDeps(purchase), { id: 'purchase', type: 'income' });

    refused(result._unsafeUnwrapErr());
  });

  it('moving the purchase to another bill is refused when it leaves the payments uncovered', async () => {
    const deps = partlyPaidDeps(purchase);
    const otherBill = rawBill({ id: 'bill-2', month: 7 });
    const moving = {
      ...deps,
      bills: { ...deps.bills, findByCycle: async () => otherBill } as unknown as Deps['bills'],
    };

    const result = await updateCardTransaction(moving, { id: 'purchase', billMonth: 7, billYear: 2026 });

    refused(result._unsafeUnwrapErr());
  });

  it('repeating a refund already on the bill is a no-op, not a second refund', async () => {
    const input = { description: 'Refund', amount: 30, date: '2026-06-15', card: 'Test Card', type: 'income' as const };
    const withCard = {
      creditCards: { list: async () => [card()], findById: async () => card() } as unknown as Deps['creditCards'],
    };
    const base = partlyPaidDeps(purchase, { clock: () => new Date('2026-06-15'), ...withCard });
    const first = (await addCardPurchase(base, input, TransactionSource.enum.mcp))._unsafeUnwrap();
    const refund: RawTransactionView = {
      ...purchase,
      id: 'refund',
      type: 'income',
      amount: 30,
      idempotencyKey: idempotencyKeyOfPurchase(first.persist),
    };
    const replayDeps = {
      ...base,
      bills: {
        ...base.bills,
        get: async () => ({ bill: rawBill(), cardName: 'Test Card', transactions: [purchase, refund, payment] }),
      } as unknown as Deps['bills'],
    };

    const replay = await addCardPurchase(replayDeps, input, TransactionSource.enum.mcp);
    const another = await addCardPurchase(
      replayDeps,
      { ...input, description: 'Other refund' },
      TransactionSource.enum.mcp,
    );

    expect(replay.isOk()).toBe(true);
    refused(another._unsafeUnwrapErr());
  });

  it('a refund that brings the total below what is paid is refused; a purchase is not', async () => {
    const deps = partlyPaidDeps(purchase, { clock: () => new Date('2026-06-15') });
    const input = { description: 'Refund', amount: 50, date: '2026-06-15', card: 'Test Card' };
    const withCard = {
      creditCards: { list: async () => [card()], findById: async () => card() } as unknown as Deps['creditCards'],
    };
    const refundDeps = { ...deps, ...withCard };

    refused(
      (await addCardPurchase(refundDeps, { ...input, type: 'income' }, TransactionSource.enum.mcp))._unsafeUnwrapErr(),
    );
    expect((await addCardPurchase(refundDeps, { ...input, type: 'expense' }, TransactionSource.enum.mcp)).isOk()).toBe(
      true,
    );
  });

  it('the payment transfer itself cannot be deleted here, even while the bill is not paid', async () => {
    const result = await deleteCardTransaction(partlyPaidDeps(payment), { id: 'payment' });

    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'validation', remedy: Remedy.enum.revert_bill_payment });
  });
});
