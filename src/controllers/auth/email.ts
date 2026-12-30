import type { FlowOutcome, Persistable } from '@rfc0/effect-runner';
import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { AppError } from '../../common/errors.js';
import { guard, okOr } from '../../common/result.js';
import { liveSessionOf } from '../../logic/auth/session.js';
import { needsEmail, renamed, guardSignedIn, withCredentialsChanged } from '../../logic/auth/users.js';
import * as persistence from '../../logic/persistence.js';
import { SESSION_ENTITY_TAG, USER_ENTITY_TAG } from '../../models/auth/entity.js';
import { authErrors } from '../../models/auth/errors.js';
import type { ClaimedUserEntity } from '../../models/auth/owner.js';
import type { Principal } from '../../models/auth/principal.js';
import type { EmailNotice, SavedEmail, SaveEmailInput } from '../../models/auth/users.js';
import type { AuthDeps, EmailPageDeps } from '../deps.js';
import { confirmedUser } from './step-up.js';

export const read = (deps: EmailPageDeps, principal: Principal): ResultAsync<EmailNotice, AppError> =>
  safeTry(async function* () {
    const user = yield* guardSignedIn(principal, await deps.users.findById(principal.userId));
    return ok({ username: user.username, needsEmail: needsEmail(user), locale: await deps.locale() });
  });

const confirmPassword = (deps: AuthDeps, user: ClaimedUserEntity, password: string | undefined) =>
  safeTry(async function* () {
    // None at all is a form from before the e-mail was saved, not a guess.
    yield* guard(Boolean(password), authErrors.emailAlreadySaved);
    return ok(yield* okOr(await confirmedUser(deps, user, password), authErrors.invalidCredentials));
  });

const replaceLoginName = (deps: AuthDeps, principal: Principal, user: ClaimedUserEntity, input: SaveEmailInput) =>
  safeTry(async function* () {
    const session = yield* okOr(
      liveSessionOf(await deps.sessions.listByUser(user.id), principal.sessionId, deps.clock()),
      authErrors.unauthenticated,
    );
    // Before the name is looked up, so a wrong password never learns whether someone uses that e-mail.
    const needsPassword = !needsEmail(user);
    if (needsPassword) yield* confirmPassword(deps, user, input.password);
    yield* guard((await deps.users.findByUsername(input.email)) === null, authErrors.usernameTaken(input.email));
    const persist: Persistable[] = [
      persistence.check({ entity: SESSION_ENTITY_TAG, id: session.id, version: session.version }),
      persistence.update({
        entity: USER_ENTITY_TAG,
        model: withCredentialsChanged(renamed(user, input.email), deps.clock()),
      }),
    ];
    return ok({ persist, response: { passwordVerified: needsPassword } });
  });

/** The signed-in person's e-mail: added without a password over a username, changed with one. Ends no session. */
export const save = (
  deps: AuthDeps,
  principal: Principal,
  input: SaveEmailInput,
): ResultAsync<FlowOutcome<SavedEmail>, AppError> =>
  safeTry(async function* () {
    yield* guard(input.account === principal.userId, authErrors.anotherAccount);
    const user = yield* guardSignedIn(principal, await deps.users.findById(principal.userId));
    // A lost reply sent again, or a second tab: there is nothing to change and no password to ask for.
    if (user.username === input.email) return ok({ persist: [], response: { passwordVerified: false } });
    return ok(yield* replaceLoginName(deps, principal, user, input));
  });
