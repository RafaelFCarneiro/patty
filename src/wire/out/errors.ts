import { z } from 'zod';
import { BudgetPeriod } from '../../models/budget.js';
import { ConfirmationErrorCode } from '../../models/deletion.js';
import { CurrencyCode } from '../../models/money.js';

// Wire shape of `{ error: AppError }` responses. `common/errors.ts` owns the AppError union and
// its httpStatus mapping (every code resolves to exactly one of 404 / 409 / 422) — but that
// mapping is many-to-one: several distinct AppError shapes share the same HTTP status
// (models/error.ts's shared primitives, plus the transaction/bill one-offs below), so each
// status bucket is documented as a union of every shape reachable at that status, not a single
// uniform shape.

// unknown_*/ambiguous_* (account, category, sub_category, card) — models/error.ts's
// NotFound<E>/Ambiguous<E>.
const ResolutionErrorOut = z.object({ code: z.string(), query: z.string(), candidates: z.array(z.string()) });

// unknown_transaction has its own shape (models/transaction.ts) — an id, not query/candidates.
const UnknownTransactionErrorOut = z.object({ code: z.literal('unknown_transaction'), id: z.string() });

// unknown_bill has its own shape (models/bill.ts) — no query/candidates either.
const UnknownBillErrorOut = z.object({
  code: z.literal('unknown_bill'),
  card: z.string(),
  month: z.number(),
  year: z.number(),
});

// duplicate_name (models/error.ts's DuplicateName<E>).
const DuplicateNameErrorOut = z.object({ code: z.literal('duplicate_name'), entity: z.string(), name: z.string() });

// in_use (models/error.ts's InUse<E, R>) — `references` shape varies per entity
// (AccountReferences vs CategoryReferences have different field names), so it's left loose.
const InUseErrorOut = z.object({
  code: z.literal('in_use'),
  entity: z.string(),
  name: z.string(),
  references: z.record(z.string(), z.unknown()),
  hint: z.string().optional(),
});

// The generic validation shape (models/error.ts's ValidationError) — used by every domain's
// `code: 'validation'` errors (accounts, categories, credit cards, transfers, ...).
// `hint` (optional) names the operation to use instead, in the edge's own words ("use POST /api/bills/pay").
const GenericValidationErrorOut = z.object({
  code: z.literal('validation'),
  issues: z.array(z.string()),
  hint: z.string().optional(),
});

// conflict (models/error.ts's Conflict) — the versioned unit of work's generic optimistic-
// concurrency failure (ADR-021); no business payload, by design.
const VersionConflictErrorOut = z.object({ code: z.literal('conflict') });

const DuplicateBudgetErrorOut = z.object({
  code: z.literal('duplicate_budget'),
  category: z.string(),
  subCategory: z.string().optional(),
  currency: CurrencyCode,
  period: BudgetPeriod,
  id: z.string().describe('The budget already there'),
  startMonth: z.string().optional().describe('Its first month; absent: since always'),
  endMonth: z.string().optional().describe('Its last month; absent: no end'),
});

const NotExpenseCategoryErrorOut = z.object({ code: z.literal('not_expense_category'), category: z.string() });

// category_kind_mismatch has its own shape (models/transaction.ts) — only reachable from
// create/update transaction.
const CategoryKindMismatchErrorOut = z.object({
  code: z.literal('category_kind_mismatch'),
  transactionType: z.string(),
  categoryName: z.string(),
  categoryKind: z.string(),
  hint: z.string(),
});

const confirmationErrorOut = (codes: readonly [ConfirmationErrorCode, ...ConfirmationErrorCode[]]) =>
  z.object({ code: z.enum(codes), message: z.string(), hint: z.string().optional() });
const RecordChangedErrorOut = confirmationErrorOut([ConfirmationErrorCode.enum.record_changed]);
const ConfirmationRefusedErrorOut = confirmationErrorOut([
  ConfirmationErrorCode.enum.confirmation_invalid,
  ConfirmationErrorCode.enum.confirmation_expired,
  ConfirmationErrorCode.enum.confirmation_other_record,
]);

export const NotFoundErrorOut = z.object({
  error: z.union([ResolutionErrorOut, UnknownTransactionErrorOut, UnknownBillErrorOut]),
});
export type NotFoundErrorOut = z.infer<typeof NotFoundErrorOut>;

export const ConflictErrorOut = z.object({
  error: z.union([
    ResolutionErrorOut,
    DuplicateNameErrorOut,
    DuplicateBudgetErrorOut,
    InUseErrorOut,
    VersionConflictErrorOut,
    RecordChangedErrorOut,
  ]),
});
export type ConflictErrorOut = z.infer<typeof ConflictErrorOut>;

export const ValidationErrorOut = z.object({
  error: z.union([
    GenericValidationErrorOut,
    CategoryKindMismatchErrorOut,
    NotExpenseCategoryErrorOut,
    ConfirmationRefusedErrorOut,
  ]),
});
export type ValidationErrorOut = z.infer<typeof ValidationErrorOut>;
