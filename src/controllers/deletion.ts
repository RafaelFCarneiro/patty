import type { FlowOutcome } from '@rfc0/effect-runner';
import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { AppError } from '../common/errors.js';
import { boundTo, checkedFirst, claimsFor, previewOf, verifyConfirmation } from '../logic/deletion.js';
import type { BoundSubject, DeletePreview, DeleteRequest, Deletion } from '../models/deletion.js';
import type { Deps } from './deps.js';

const issuePreview = async <W>(deps: Deps, subject: BoundSubject, wouldDelete: W): Promise<DeletePreview<W>> => {
  const claims = claimsFor(subject, deps.clock());
  return previewOf(wouldDelete, await deps.confirmations.seal(claims), claims.expiresAt);
};

/**
 * Without a confirmation nothing is removed: the answer is the preview and the value that confirms it. With one, the
 * value must match this caller, this record at its current version and the same preview, and be unexpired.
 */
export const previewOrDelete = <W, R>(
  deps: Deps,
  request: DeleteRequest<W, R>,
): ResultAsync<FlowOutcome<Deletion<W, R>>, AppError> =>
  safeTry(async function* () {
    const { confirmation, wouldDelete, removal } = request;
    const subject = boundTo(request.subject, wouldDelete, request.boundUnshown);
    if (confirmation === undefined) {
      return ok({ persist: [], response: await issuePreview(deps, subject, wouldDelete) });
    }
    yield* verifyConfirmation(await deps.confirmations.open(confirmation), subject, deps.clock());
    return ok(checkedFirst<Deletion<W, R>>(request.entity, subject, removal));
  });
