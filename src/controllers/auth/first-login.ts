import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { FlowOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { okOr } from '../../common/result.js';
import { approvalOf } from '../../logic/auth/grant.js';
import { isSetupCodeUsable, normalizeSetupCode } from '../../logic/auth/owner.js';
import * as persistence from '../../logic/persistence.js';
import { CLIENT_GRANT_ENTITY_TAG } from '../../models/auth/entity.js';
import { authErrors } from '../../models/auth/errors.js';
import type { ClaimFromSetupInput, OpenedSetup, SetupApproval } from '../../models/auth/first-login.js';
import { OWNER_USER_ID } from '../../models/auth/owner.js';
import type { ClaimOwnerInput } from '../../models/auth/password.js';
import type { StartedSession } from '../../models/auth/session.js';
import type { AuthDeps } from '../deps.js';
import { findConsent } from './grants.js';
import { claimOwner } from './owner.js';
import { readSignInCap, requireAnswerable } from './pending-grant.js';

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

// The password chosen in this request is the approval's step-up: the claim and the approval are one effect run.
const claimAndApprove = (
  deps: AuthDeps,
  input: ClaimOwnerInput,
  approval: SetupApproval,
): ResultAsync<FlowOutcome<StartedSession>, AppError> =>
  safeTry(async function* () {
    const claimed = yield* claimOwner(deps, input);
    const grant = yield* requireAnswerable(deps, approval.userCode);
    const approved = yield* okOr(
      approvalOf(grant, { ...approval, userId: OWNER_USER_ID }, await readSignInCap(deps), deps.clock()),
      authErrors.sessionDurationRefused,
    );
    return ok({
      persist: [...claimed.persist, persistence.update({ entity: CLIENT_GRANT_ENTITY_TAG, model: approved })],
      response: claimed.response,
    });
  });

export const claimFromSetup = (
  deps: AuthDeps,
  { approval, ...claim }: ClaimFromSetupInput,
): ResultAsync<FlowOutcome<StartedSession>, AppError> =>
  approval === null ? claimOwner(deps, claim) : claimAndApprove(deps, claim, approval);
