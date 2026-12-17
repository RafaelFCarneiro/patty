import type { Result } from 'neverthrow';
import type { AppError } from '../../../src/common/errors.js';
import type { DeleteConfirmations } from '../../../src/controllers/deps.js';
import { confirmationsFor } from '../../../src/diplomat/auth/confirmations.js';
import { OWNER_PRINCIPAL, type Principal } from '../../../src/models/auth/principal.js';
import { isDeletePreview } from '../../../src/logic/deletion.js';
import type { DeletePreview } from '../../../src/models/deletion.js';

export const TEST_CONFIRMATION_KEY = Buffer.alloc(32, 7);

export const testConfirmations = (principal: Principal = OWNER_PRINCIPAL): DeleteConfirmations =>
  confirmationsFor(async () => TEST_CONFIRMATION_KEY, principal);

/** A delete flow (answering `{ persist, response }`) or its run through the effect runner (the response). */
type DeleteCall<I, T> = (input: I) => PromiseLike<Result<T, AppError>>;

const previewIn = (value: unknown): DeletePreview<unknown> | null => {
  if (isDeletePreview(value)) return value;
  const response = (value as { response?: unknown } | null)?.response;
  return isDeletePreview(response) ? response : null;
};

/** The preview a call without a confirmation answers; throws when it answered anything else. */
export const previewOf = async <I, T>(call: DeleteCall<I, T>, input: I): Promise<DeletePreview<unknown>> => {
  const answer = (await call(input))._unsafeUnwrap();
  const preview = previewIn(answer);
  if (preview === null) throw new Error(`expected a delete preview, got ${JSON.stringify(answer)}`);
  return preview;
};

export const previewConfirmation = async <I, T>(call: DeleteCall<I, T>, input: I): Promise<string> =>
  (await previewOf(call, input)).confirmation;

/** Preview, then confirm with the value the preview issued: the two calls every delete takes. */
export const confirmedDelete = async <I extends object, T>(
  call: DeleteCall<NoInfer<I> & { confirmation?: string }, T>,
  input: I,
) => call({ ...input, confirmation: await previewConfirmation(call, input) });
