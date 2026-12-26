import type { FlowOutcome } from '@rfc0/effect-runner';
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
  'asset',
  'asset_price',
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
  asset: Remedy.enum.delete_asset,
  asset_price: Remedy.enum.delete_asset_price,
} as const satisfies Record<DeleteTarget, Remedy>;

const CONFIRMATION_MAX_LENGTH = 1024;

const PREVIEW_STEP = 'Without it nothing is deleted and the answer is the preview of what would be';
export const CONFIRMATION_DESCRIPTION = `The confirmation value this delete’s preview returned. ${PREVIEW_STEP}.`;

export const ConfirmationValue = z.string().min(1).max(CONFIRMATION_MAX_LENGTH).describe(CONFIRMATION_DESCRIPTION);

const MS_PER_MINUTE = 60_000;
export const DELETE_CONFIRMATION_TTL_MS = 5 * MS_PER_MINUTE;

/** What a confirmation is bound to: the record at the version read, and a digest of everything the preview showed. */
const BoundSubjectSchema = z.strictObject({
  target: DeleteTarget,
  id: Id,
  version: z.number().int().nonnegative(),
  digest: z.string().min(1),
});
export type BoundSubject = z.infer<typeof BoundSubjectSchema>;
export type DeleteSubject = Omit<BoundSubject, 'digest'>;

/** What a confirmation carries besides its signature. The caller is never carried: the signature binds it. */
export const ConfirmationClaimsSchema = z.strictObject({ ...BoundSubjectSchema.shape, expiresAt: z.iso.datetime() });
export type ConfirmationClaims = z.infer<typeof ConfirmationClaimsSchema>;

export const OpenedConfirmationKind = z.enum(['unreadable', 'opened']);
export type OpenedConfirmationKind = z.infer<typeof OpenedConfirmationKind>;

/** A presented confirmation as the shell read it: `signedForCaller` says whether its signature matches this caller. */
export type OpenedConfirmation =
  | { kind: typeof OpenedConfirmationKind.enum.unreadable }
  | { kind: typeof OpenedConfirmationKind.enum.opened; claims: ConfirmationClaims; signedForCaller: boolean };

export const DeletePreviewStatus = z.enum(['needs_confirmation']);
export type DeletePreviewStatus = z.infer<typeof DeletePreviewStatus>;

/** The two steps of every delete, as a tool description and a preview's hint say them. */
export const DELETE_STEPS =
  'Show what would be deleted to the person and ask them; only after their explicit yes, call again with the ' +
  'confirmation value before it expires. A confirmation for a record that changed since is refused, and a new ' +
  'preview is needed.';
export const DELETE_PREVIEW_HINT = `Nothing was deleted. ${DELETE_STEPS}`;

const PreviewMarkerSchema = z.looseObject({ status: z.literal(DeletePreviewStatus.enum.needs_confirmation) });

/** Whether a delete's answer is its preview (nothing deleted yet) rather than the deletion. */
export const isDeletePreview = (answer: unknown): answer is DeletePreview<unknown> =>
  PreviewMarkerSchema.safeParse(answer).success;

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

export type ConfirmationError = { code: ConfirmationErrorCode; message: string; remedy: Remedy };

const CONFIRMATION_REASONS = {
  confirmation_invalid: 'This confirmation is not valid for this caller',
  confirmation_expired: 'This confirmation has expired',
  confirmation_other_record: 'This confirmation is for another record',
  record_changed: 'The record changed since its preview',
} as const satisfies Record<ConfirmationErrorCode, string>;
const PREVIEW_AGAIN = 'preview the deletion again.';

/** Every refusal names the operation to run again, without a confirmation, for a new preview. */
export const confirmationError = (code: ConfirmationErrorCode, target: DeleteTarget): ConfirmationError => ({
  code,
  message: `${CONFIRMATION_REASONS[code]}: ${PREVIEW_AGAIN}`,
  remedy: PREVIEW_REMEDY[target],
});

/** A refusal that holds for some presented claims, checked in a fixed order. */
export type ConfirmationRefusal = { code: ConfirmationErrorCode; holds: (claims: ConfirmationClaims) => boolean };

/** One delete as a flow hands it over: the record and what goes with it, and the batch that removes it. */
export type DeleteRequest<W, R> = {
  subject: DeleteSubject;
  /** The entity tag of the subject's row, whose version the confirmed batch checks first. */
  entity: string;
  confirmation: string | undefined;
  wouldDelete: W;
  /** Bound into the confirmation's digest without being shown: a change in it refuses as `record_changed`. */
  boundUnshown?: unknown;
  removal: FlowOutcome<R>;
};

export type Deletion<W, R> = R | DeletePreview<W>;
