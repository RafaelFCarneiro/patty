import { z } from 'zod';
import { Id } from './id.js';
import { Remedy } from './remedy.js';

/** What a delete removes: one value per delete operation, so a confirmation issued for one never confirms another. */
export const DeleteTarget = z.enum([
  'account',
  'account_transaction',
  'card_transaction',
  'credit_card',
  'budget',
  'category',
  'sub_category',
  'tag',
  'dashboard',
  'investment_event',
  'bill_payment',
]);
export type DeleteTarget = z.infer<typeof DeleteTarget>;

/** The operation a person runs again, without a confirmation, to see a fresh preview of each target. */
export const PREVIEW_REMEDY = {
  account: Remedy.enum.delete_account,
  account_transaction: Remedy.enum.delete_account_transaction,
  card_transaction: Remedy.enum.delete_card_transaction,
  credit_card: Remedy.enum.delete_credit_card,
  budget: Remedy.enum.delete_budget,
  category: Remedy.enum.delete_category,
  sub_category: Remedy.enum.delete_sub_category,
  tag: Remedy.enum.delete_tag,
  dashboard: Remedy.enum.delete_dashboard,
  investment_event: Remedy.enum.delete_investment_event,
  bill_payment: Remedy.enum.revert_bill_payment,
} as const satisfies Record<DeleteTarget, Remedy>;

const CONFIRMATION_MAX_LENGTH = 1024;

export const CONFIRMATION_DESCRIPTION =
  'The confirmation value from this delete’s preview. Omit it to get the preview: nothing is deleted without it.';

/** The value a delete's preview returns, sent back to confirm exactly that preview. */
export const ConfirmationValue = z.string().min(1).max(CONFIRMATION_MAX_LENGTH).describe(CONFIRMATION_DESCRIPTION);

const MS_PER_MINUTE = 60_000;
/** How long a preview's confirmation stays valid. */
export const DELETE_CONFIRMATION_TTL_MS = 5 * MS_PER_MINUTE;

/** The record a preview shows, at the version it was read. */
export type DeleteSubject = { target: DeleteTarget; id: string; version: number };

/** What a confirmation is bound to: the subject, and a digest of everything the preview showed would go with it. */
export type BoundSubject = DeleteSubject & { digest: string };

/** What a confirmation carries besides its signature. The caller is never carried: the signature binds it. */
export const ConfirmationClaimsSchema = z.object({
  target: DeleteTarget,
  id: Id,
  version: z.number().int().nonnegative(),
  digest: z.string().min(1),
  expiresAt: z.iso.datetime(),
});
export type ConfirmationClaims = z.infer<typeof ConfirmationClaimsSchema>;

export const OpenedConfirmationKind = z.enum(['unreadable', 'opened']);
export type OpenedConfirmationKind = z.infer<typeof OpenedConfirmationKind>;

/** A presented confirmation as the shell read it: `signedForCaller` says whether its signature matches this caller. */
export type OpenedConfirmation =
  | { kind: typeof OpenedConfirmationKind.enum.unreadable }
  | { kind: typeof OpenedConfirmationKind.enum.opened; claims: ConfirmationClaims; signedForCaller: boolean };

export const DeletePreviewStatus = z.enum(['needs_confirmation']);
export type DeletePreviewStatus = z.infer<typeof DeletePreviewStatus>;

export const DELETE_PREVIEW_HINT =
  'Nothing was deleted. Show what would be deleted to the person, then call again with this confirmation value ' +
  'before it expires.';

/** A delete called without a confirmation: what would go, and the one value that confirms exactly that. */
export type DeletePreview<W> = {
  status: typeof DeletePreviewStatus.enum.needs_confirmation;
  deleted: false;
  dryRun: true;
  wouldDelete: W;
  confirmation: string;
  expiresAt: string;
  hint: string;
};

export const ConfirmationErrorCode = z.enum([
  'confirmation_invalid',
  'confirmation_expired',
  'confirmation_other_record',
  'record_changed',
]);
export type ConfirmationErrorCode = z.infer<typeof ConfirmationErrorCode>;

/** Every refusal names the operation to run again, without a confirmation, for a new preview. */
export type ConfirmationError = { code: ConfirmationErrorCode; message: string; remedy: Remedy };

export const CONFIRMATION_MESSAGES = {
  confirmation_invalid: 'This confirmation is not valid for this caller: preview the deletion again.',
  confirmation_expired: 'This confirmation has expired: preview the deletion again.',
  confirmation_other_record: 'This confirmation is for another record: preview the deletion again.',
  record_changed: 'The record changed since its preview: preview the deletion again.',
} as const satisfies Record<ConfirmationErrorCode, string>;

export const confirmationErrors = {
  of: (code: ConfirmationErrorCode, target: DeleteTarget): ConfirmationError => ({
    code,
    message: CONFIRMATION_MESSAGES[code],
    remedy: PREVIEW_REMEDY[target],
  }),
};
