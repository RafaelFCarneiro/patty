import { createHash } from 'node:crypto';
import * as R from 'remeda';
import { err, ok, type Result } from 'neverthrow';
import {
  type ConfirmationClaims,
  type ConfirmationError,
  ConfirmationErrorCode,
  confirmationErrors,
  DELETE_CONFIRMATION_TTL_MS,
  DELETE_PREVIEW_HINT,
  type DeletePreview,
  DeletePreviewStatus,
  type BoundSubject,
  type DeleteSubject,
  type OpenedConfirmation,
  OpenedConfirmationKind,
} from '../models/deletion.js';

/** Binds a subject to what its preview shows, so a confirmation never removes more than the person saw. */
export const boundTo = <W>(subject: DeleteSubject, wouldDelete: W): BoundSubject => ({
  ...subject,
  digest: createHash('sha256').update(JSON.stringify(wouldDelete)).digest('hex'),
});

/** The claims a preview issued at `now` signs: the bound subject, valid for the confirmation's lifetime. */
export const claimsFor = (subject: BoundSubject, now: Date): ConfirmationClaims => ({
  ...subject,
  expiresAt: new Date(now.getTime() + DELETE_CONFIRMATION_TTL_MS).toISOString(),
});

export const previewOf = <W>(wouldDelete: W, confirmation: string, expiresAt: string): DeletePreview<W> => ({
  status: DeletePreviewStatus.enum.needs_confirmation,
  deleted: false,
  dryRun: true,
  wouldDelete,
  confirmation,
  expiresAt,
  hint: DELETE_PREVIEW_HINT,
});

/** Whether a delete flow's answer is its preview (nothing deleted yet) rather than the deletion. */
export const isDeletePreview = (answer: unknown): answer is DeletePreview<unknown> =>
  R.isPlainObject(answer) && answer.status === DeletePreviewStatus.enum.needs_confirmation;

type Refusal = { code: ConfirmationErrorCode; holds: (claims: ConfirmationClaims) => boolean };

/** In order: a confirmation for another record says so before it is judged stale. */
const refusalsFor = (subject: BoundSubject, now: Date): Refusal[] => [
  {
    code: ConfirmationErrorCode.enum.confirmation_other_record,
    holds: (claims) => claims.target !== subject.target || claims.id !== subject.id,
  },
  {
    code: ConfirmationErrorCode.enum.confirmation_expired,
    holds: (claims) => Date.parse(claims.expiresAt) <= now.getTime(),
  },
  {
    code: ConfirmationErrorCode.enum.record_changed,
    holds: (claims) => claims.version !== subject.version || claims.digest !== subject.digest,
  },
];

/** Only a confirmation signed for this caller, for this record as its preview showed it, and unexpired, confirms. */
export const verifyConfirmation = (
  opened: OpenedConfirmation,
  subject: BoundSubject,
  now: Date,
): Result<void, ConfirmationError> => {
  if (opened.kind === OpenedConfirmationKind.enum.unreadable || !opened.signedForCaller) {
    return err(confirmationErrors.of(ConfirmationErrorCode.enum.confirmation_invalid, subject.target));
  }
  const refusal = R.find(refusalsFor(subject, now), (candidate) => candidate.holds(opened.claims));
  return refusal === undefined ? ok(undefined) : err(confirmationErrors.of(refusal.code, subject.target));
};
