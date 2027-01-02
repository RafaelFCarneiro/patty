import type { ZodError } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { httpStatus, type AppError } from '../../../common/errors.js';
import * as emailController from '../../../controllers/auth/email.js';
import type { Tenancy } from '../../../controllers/deps.js';
import { authErrors } from '../../../models/auth/errors.js';
import type { Principal } from '../../../models/auth/principal.js';
import type { EmailNotice, SaveEmailInput } from '../../../models/auth/users.js';
import { validation } from '../../../models/error.js';
import { EmailContextSchema, EmailFormSchema, EmailQuerySchema } from '../../../wire/in/auth.js';
import { EMAIL_PATH, SEE_OTHER } from '../auth-paths.js';
import type { AuthRoutesContext } from '../context.js';
import { renderEmailPage } from '../email-pages.js';
import type { EmailTextKey } from '../email-text.js';
import {
  addFormParser,
  FORM_BODY_LIMIT_BYTES,
  hasRefusedCharacters,
  isPasswordTooLong,
  page,
  STEP_UP_REFUSED_STATUS,
} from '../form-pages.js';
import { createAttemptLimiter, type AttemptLimiter } from '../rate-limiter.js';
import { replyError } from '../respond.js';
import { requireSession } from '../session.js';

const OK_STATUS = 200;
const INVALID_FORM_STATUS = httpStatus(validation([]));
const RATE_LIMITED_STATUS = httpStatus(authErrors.rateLimited);

type EmailContext = { auth: AuthRoutesContext; tenancy: Tenancy; limiter: AttemptLimiter };

type Shown = { status?: number; error?: EmailTextKey; next?: string; isSaved?: boolean };

const readNotice = ({ auth, tenancy }: EmailContext, principal: Principal) =>
  emailController.read({ users: auth.deps.users, locale: tenancy.depsFor(principal).locale }, principal);

const render = async (reply: FastifyReply, principal: Principal, notice: EmailNotice, shown: Shown) => {
  const html = await renderEmailPage({
    notice,
    account: principal.userId,
    next: shown.next,
    error: shown.error,
    isSaved: shown.isSaved,
  });
  return page(reply, shown.status ?? OK_STATUS, html);
};

const show = async (context: EmailContext, reply: FastifyReply, principal: Principal, shown: Shown) => {
  const notice = await readNotice(context, principal);
  return notice.isErr() ? replyError(reply, notice.error) : render(reply, principal, notice.value, shown);
};

const open = (context: EmailContext) => async (req: FastifyRequest, reply: FastifyReply) => {
  const principal = req.principal!;
  const { next } = EmailQuerySchema.parse(req.query);
  const notice = await readNotice(context, principal);
  if (notice.isErr()) return replyError(reply, notice.error);
  if (next !== undefined && !notice.value.needsEmail) return reply.redirect(next, SEE_OTHER);
  return render(reply, principal, notice.value, { next });
};

const VALIDATION_TEXTS: ReadonlyMap<AppError, EmailTextKey> = new Map<AppError, EmailTextKey>([
  [authErrors.anotherAccount, 'anotherAccount'],
  [authErrors.emailAlreadySaved, 'alreadySaved'],
]);

const REFUSALS: Readonly<Partial<Record<AppError['code'], Shown>>> = {
  invalid_credentials: { status: STEP_UP_REFUSED_STATUS, error: 'invalidPassword' },
  username_taken: { error: 'emailTaken' },
};

const refusalOf = (error: AppError): Shown => ({
  status: httpStatus(error),
  error: VALIDATION_TEXTS.get(error) ?? 'tryAgain',
  ...REFUSALS[error.code],
});

const COUNTED_REFUSALS: readonly AppError['code'][] = [
  authErrors.invalidCredentials.code,
  authErrors.usernameTaken('').code,
];

const saveThrottled = async ({ auth, limiter }: EmailContext, req: FastifyRequest, input: SaveEmailInput) => {
  const { userId } = req.principal!;
  const saved = await limiter.attempt(req.ip, userId, () =>
    auth.runEffects(() => emailController.save(auth.deps, req.principal!, input)),
  );
  if (saved.isOk() && saved.value.passwordVerified) limiter.recordSuccess(req.ip, userId);
  else if (saved.isOk() || !COUNTED_REFUSALS.includes(saved.error.code)) limiter.forgive(req.ip, userId);
  return saved;
};

const formErrorKey = (error: ZodError): EmailTextKey => {
  if (hasRefusedCharacters(error)) return 'emailCharacters';
  return isPasswordTooLong(error) ? 'passwordTooLong' : 'invalidEmail';
};

const submit = (context: EmailContext) => async (req: FastifyRequest, reply: FastifyReply) => {
  const principal = req.principal!;
  const { account, next: posted } = EmailContextSchema.parse(req.body);
  const next = account === principal.userId ? posted : undefined;
  const refuse = (shown: Shown) => show(context, reply, principal, { ...shown, next });
  const parsed = EmailFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return refuse({ status: INVALID_FORM_STATUS, error: formErrorKey(parsed.error) });
  }
  if (context.limiter.isLimited(req.ip, principal.userId)) {
    return refuse({ status: RATE_LIMITED_STATUS, error: 'rateLimited' });
  }
  const saved = await saveThrottled(context, req, { account, ...parsed.data });
  if (saved.isErr()) return refuse(refusalOf(saved.error));
  return next === undefined ? show(context, reply, principal, { isSaved: true }) : reply.redirect(next, SEE_OTHER);
};

/**
 * `/ui/access/email`: the sign-in e-mail. Browser HTML behind the session cookie and the hook's CSRF check; there is no
 * tool and no `/api` route for it.
 */
export const registerEmailRoutes = (app: FastifyInstance, auth: AuthRoutesContext, tenancy: Tenancy): void => {
  const context: EmailContext = { auth, tenancy, limiter: createAttemptLimiter() };

  void app.register(async (scope) => {
    addFormParser(scope);
    scope.addHook('preHandler', requireSession);
    scope.get(EMAIL_PATH, open(context));
    scope.post(EMAIL_PATH, { bodyLimit: FORM_BODY_LIMIT_BYTES }, submit(context));
  });
};
