import { err, ok, safeTry, type Result, type ResultAsync } from 'neverthrow';
import type { FlowOutcome, Persistable } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { okOr } from '../../common/result.js';
import { hasCredentials } from '../../logic/auth/owner.js';
import { withPasswordHash } from '../../logic/auth/password.js';
import { endingCredentials } from '../../logic/auth/revoke.js';
import { withCredentialsChanged } from '../../logic/auth/users.js';
import * as persistence from '../../logic/persistence.js';
import { USER_ENTITY_TAG } from '../../models/auth/entity.js';
import { authErrors } from '../../models/auth/errors.js';
import { type ClaimedUserEntity, OWNER_USER_ID, type UserEntity } from '../../models/auth/owner.js';
import type { PasswordReset, ResetPasswordInput } from '../../models/auth/password.js';
import type { AuthDeps } from '../deps.js';

const withLogin = (user: UserEntity): Result<ClaimedUserEntity, AppError> => {
  if (user.username === null) return err(authErrors.ownerUnclaimed);
  return hasCredentials(user) ? ok(user) : err(authErrors.passwordNotSet(user.username));
};

export const findResetTarget = (
  deps: AuthDeps,
  username: string | undefined,
): ResultAsync<ClaimedUserEntity, AppError> =>
  safeTry(async function* () {
    if (username !== undefined) {
      const named = yield* okOr(await deps.users.findByUsername(username), authErrors.unknownUser(username));
      return withLogin(named);
    }
    return withLogin(yield* okOr(await deps.users.findById(OWNER_USER_ID), authErrors.ownerUnclaimed));
  });

export const resetPassword = (
  deps: AuthDeps,
  input: ResetPasswordInput,
): ResultAsync<FlowOutcome<PasswordReset>, AppError> =>
  safeTry(async function* () {
    const found = yield* okOr(await deps.users.findById(input.userId), authErrors.unknownUser(input.userId));
    const user = yield* withLogin(found);

    const now = deps.clock();
    const ended = endingCredentials(
      {
        sessions: await deps.sessions.listByUser(user.id),
        tokens: await deps.accessTokens.listByUser(user.id),
        approvedGrants: await deps.clientGrants.listApprovedByUser(user.id),
      },
      now,
    );
    const persist: Persistable[] = [
      persistence.update({
        entity: USER_ENTITY_TAG,
        model: withCredentialsChanged(withPasswordHash(user, await deps.secrets.hashPassword(input.password)), now),
      }),
      ...ended.persist,
    ];
    return ok({ persist, response: { username: user.username, ...ended.revoked } });
  });
