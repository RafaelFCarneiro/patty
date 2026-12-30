import type { FlowOutcome, Persistable } from '@rfc0/effect-runner';
import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { AppError } from '../../common/errors.js';
import { guard, okOr } from '../../common/result.js';
import { isActiveUser } from '../../logic/auth/owner.js';
import { liveSessionOf } from '../../logic/auth/session.js';
import { isEmail, needsEmail, renamedUser, withCredentialsChanged } from '../../logic/auth/users.js';
import * as persistence from '../../logic/persistence.js';
import { SESSION_ENTITY_TAG, USER_ENTITY_TAG } from '../../models/auth/entity.js';
import { authErrors } from '../../models/auth/errors.js';
import type { ClaimedUserEntity } from '../../models/auth/owner.js';
import { type Principal, PrincipalVia } from '../../models/auth/principal.js';
import type { LoginName, SavedEmail, SaveEmailInput } from '../../models/auth/users.js';
import type { AuthDeps } from '../deps.js';
import { confirmedUser } from './step-up.js';

const signedInUser = (deps: AuthDeps, principal: Principal): ResultAsync<ClaimedUserEntity, AppError> =>
  safeTry(async function* () {
    yield* guard(principal.via === PrincipalVia.enum.session, authErrors.sessionRequired);
    const user = await deps.users.findById(principal.userId);
    return ok(yield* okOr(isActiveUser(user) ? user : null, authErrors.unauthenticated));
  });

export const read = (deps: AuthDeps, principal: Principal): ResultAsync<LoginName, AppError> =>
  signedInUser(deps, principal).map((user) => ({ username: user.username, emailNeeded: needsEmail(user) }));

const replaced = (deps: AuthDeps, principal: Principal, user: ClaimedUserEntity, input: SaveEmailInput) =>
  safeTry(async function* () {
    const session = yield* okOr(
      liveSessionOf(await deps.sessions.listByUser(user.id), principal.sessionId, deps.clock()),
      authErrors.unauthenticated,
    );
    // Before the name is looked up, so a wrong password never learns whether someone uses that e-mail.
    const isAsked = isEmail(user.username);
    if (isAsked) yield* okOr(await confirmedUser(deps, user, input.password), authErrors.invalidCredentials);
    yield* guard((await deps.users.findByUsername(input.email)) === null, authErrors.usernameTaken(input.email));
    const persist: Persistable[] = [
      persistence.check({ entity: SESSION_ENTITY_TAG, id: session.id, version: session.version }),
      persistence.update({
        entity: USER_ENTITY_TAG,
        model: withCredentialsChanged(renamedUser(user, input.email), deps.clock()),
      }),
    ];
    return ok({ persist, response: { passwordVerified: isAsked } });
  });

/** The signed-in person's e-mail: added without a password over a username, changed with one. Ends no session. */
export const save = (
  deps: AuthDeps,
  principal: Principal,
  input: SaveEmailInput,
): ResultAsync<FlowOutcome<SavedEmail>, AppError> =>
  safeTry(async function* () {
    const user = yield* signedInUser(deps, principal);
    // A lost reply sent again, or a second tab: there is nothing to change and no password to ask for.
    if (user.username === input.email) return ok({ persist: [], response: { passwordVerified: false } });
    return ok(yield* replaced(deps, principal, user, input));
  });
