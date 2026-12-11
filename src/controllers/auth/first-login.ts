import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { FlowOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { okOr } from '../../common/result.js';
import { approvalOf } from '../../logic/auth/grant.js';
import { isSetupCodeUsable, normalizeSetupCode } from '../../logic/auth/owner.js';
import * as persistence from '../../logic/persistence.js';
import { CLIENT_GRANT_ENTITY_TAG } from '../../models/auth/entity.js';
import { authErrors } from '../../models/auth/errors.js';
import { OWNER_USER_ID } from '../../models/auth/owner.js';
import type { ClaimAndApproveInput, OpenedSetup } from '../../models/auth/password.js';
import type { StartedSession } from '../../models/auth/session.js';
import type { AuthDeps } from '../deps.js';
import { findConsent, readSignInCap, requireAnswerable } from './grants.js';
import { claimOwner } from './owner.js';

/**
 * The first login created in the browser (ADR-039): the page a stdio process opened claims the owner and, in the same
 * effect run, approves that process's sign-in for the new owner. The password chosen in the request is the step-up.
 */

/** The page for a setup code still usable, with the request `userCode` names while it is answerable; else null. */
export const findOpenedSetup = async (
  deps: AuthDeps,
  code: string,
  userCode: string | undefined,
): Promise<OpenedSetup | null> => {
  const stored = await deps.setupCodes.findByHash(deps.secrets.hashSecret(normalizeSetupCode(code)));
  if (!isSetupCodeUsable(stored, deps.clock())) return null;
  return { consent: userCode === undefined ? null : await findConsent(deps, OWNER_USER_ID, userCode) };
};

export const claimAndApprove = (
  deps: AuthDeps,
  input: ClaimAndApproveInput,
): ResultAsync<FlowOutcome<StartedSession>, AppError> =>
  safeTry(async function* () {
    const claimed = yield* claimOwner(deps, input);
    const grant = yield* requireAnswerable(deps, input.approval.userCode);
    const approved = yield* okOr(
      approvalOf(grant, { ...input.approval, userId: OWNER_USER_ID }, await readSignInCap(deps), deps.clock()),
      authErrors.sessionDurationRefused,
    );
    return ok({
      persist: [...claimed.persist, persistence.update({ entity: CLIENT_GRANT_ENTITY_TAG, model: approved })],
      response: claimed.response,
    });
  });
