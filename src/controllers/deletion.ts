import type { FlowOutcome } from '@rfc0/effect-runner';
import { ok, okAsync, safeTry, type ResultAsync } from 'neverthrow';
import type { AppError } from '../common/errors.js';
import { boundTo, claimsFor, previewOf, verifyConfirmation } from '../logic/deletion.js';
import * as persistence from '../logic/persistence.js';
import type { BoundSubject, DeletePreview, DeleteSubject } from '../models/deletion.js';
import type { Deps } from './deps.js';

/** One delete as every delete flow hands it here: the record and what goes with it, and the batch that removes it. */
export type DeleteRequest<W, R> = {
  subject: DeleteSubject;
  /** The entity tag of the subject's row, whose version the confirmed batch checks first. */
  entity: string;
  confirmation: string | undefined;
  wouldDelete: W;
  remove: () => ResultAsync<FlowOutcome<R>, AppError>;
};

export type Deletion<W, R> = R | DeletePreview<W>;

const issuePreview = async <W>(deps: Deps, subject: BoundSubject, wouldDelete: W): Promise<DeletePreview<W>> => {
  const claims = claimsFor(subject, deps.clock());
  return previewOf(wouldDelete, await deps.confirmations.seal(claims), claims.expiresAt);
};

/**
 * Without a confirmation nothing is removed: the answer is the preview and the value that confirms it. With one, the
 * value must match this caller, this record at its current version and the same preview, and be unexpired; the batch
 * then checks that version first, so a record changed in between conflicts and the re-run refuses it as changed.
 */
export const previewOrDelete = <W, R>(
  deps: Deps,
  request: DeleteRequest<W, R>,
): ResultAsync<FlowOutcome<Deletion<W, R>>, AppError> =>
  safeTry(async function* () {
    const { confirmation, wouldDelete } = request;
    const subject = boundTo(request.subject, wouldDelete);
    if (confirmation === undefined) {
      return ok({ persist: [], response: await issuePreview(deps, subject, wouldDelete) });
    }
    yield* verifyConfirmation(await deps.confirmations.open(confirmation), subject, deps.clock());
    const removal = yield* request.remove();
    const check = persistence.check({ entity: request.entity, id: subject.id, version: subject.version });
    return ok({ ...removal, persist: [check, ...removal.persist] } as FlowOutcome<Deletion<W, R>>);
  });

/** A removal whose batch the flow already built from what it gathered. */
export const removalOf = <R>(outcome: FlowOutcome<R>): ResultAsync<FlowOutcome<R>, AppError> => okAsync(outcome);
