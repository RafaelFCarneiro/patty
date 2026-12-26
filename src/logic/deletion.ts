import type { FlowOutcome } from '@rfc0/effect-runner';
import * as R from 'remeda';
import { err, ok, type Result } from 'neverthrow';
import {
  type ConfirmationClaims,
  type ConfirmationError,
  ConfirmationErrorCode,
  type ConfirmationRefusal,
  confirmationError,
  DELETE_CONFIRMATION_TTL_MS,
  DELETE_PREVIEW_HINT,
  type DeletePreview,
  DeletePreviewStatus,
  type BoundSubject,
  type DeleteSubject,
  type OpenedConfirmation,
  OpenedConfirmationKind,
} from '../models/deletion.js';
import { keyOf } from './idempotency.js';
import * as persistence from './persistence.js';

/** Binds a subject to what its preview shows, so a confirmation never removes more than the person saw. */
export const boundTo = <W>(subject: DeleteSubject, wouldDelete: W, boundUnshown?: unknown): BoundSubject => ({
  ...subject,
  digest: keyOf(boundUnshown === undefined ? [wouldDelete] : [wouldDelete, boundUnshown]),
});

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

/** In order: a confirmation for another record says so before it is judged stale. */
const refusalsFor = (subject: BoundSubject, now: Date): ConfirmationRefusal[] => [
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
    return err(confirmationError(ConfirmationErrorCode.enum.confirmation_invalid, subject.target));
  }
  const refusal = R.find(refusalsFor(subject, now), (candidate) => candidate.holds(opened.claims));
  return refusal === undefined ? ok(undefined) : err(confirmationError(refusal.code, subject.target));
};

/** The confirmed batch, the record's version checked first: an edit after this read conflicts and is refused. */
export const checkedFirst = <R>(entity: string, subject: BoundSubject, removal: FlowOutcome<R>): FlowOutcome<R> => ({
  ...removal,
  persist: [persistence.check({ entity, id: subject.id, version: subject.version }), ...removal.persist],
});
