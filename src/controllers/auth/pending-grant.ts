import { ok, safeTry } from 'neverthrow';
import { okOr } from '../../common/result.js';
import { isAnswerable, normalizeUserCode, signInCapOf } from '../../logic/auth/grant.js';
import { authErrors } from '../../models/auth/errors.js';
import type { AuthDeps } from '../deps.js';

export const readSignInCap = async (deps: AuthDeps) => signInCapOf(await deps.instanceSettings.get());

export const requireAnswerable = (deps: AuthDeps, rawUserCode: string) =>
  safeTry(async function* () {
    const grant = await deps.clientGrants.findPendingByUserCode(normalizeUserCode(rawUserCode));
    return ok(yield* okOr(isAnswerable(grant, deps.clock()) ? grant : null, authErrors.invalidGrant));
  });
