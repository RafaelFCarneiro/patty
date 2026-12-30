import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { httpStatus, type AppError } from '../../../common/errors.js';
import * as emailController from '../../../controllers/auth/email.js';
import type { Tenancy } from '../../../controllers/deps.js';
import { authErrors } from '../../../models/auth/errors.js';
import type { SaveEmailInput } from '../../../models/auth/users.js';
import type { Principal } from '../../../models/auth/principal.js';
import { validation } from '../../../models/error.js';
import { EmailFormSchema, NextQuerySchema } from '../../../wire/in/auth.js';
import { EMAIL_PATH, SEE_OTHER } from '../auth-paths.js';
import type { AuthRoutesContext } from '../context.js';
import { renderEmailPage } from '../email-pages.js';
import type { EmailTextKey } from '../email-text.js';
import { addFormParser, FORM_BODY_LIMIT_BYTES, page, STEP_UP_REFUSED_STATUS } from '../form-pages.js';
import { createAttemptLimiter, type AttemptLimiter } from '../rate-limiter.js';
import { requireSession } from '../session.js';

const OK_STATUS = 200;
const INVALID_FORM_STATUS = httpStatus(validation([]));
const RATE_LIMITED_STATUS = httpStatus(authErrors.rateLimited);

type EmailContext = { auth: AuthRoutesContext; tenancy: Tenancy; limiter: AttemptLimiter };

type Shown = { status?: number; error?: EmailTextKey; next?: string; saved?: boolean };

const show = async ({ auth, tenancy }: EmailContext, reply: FastifyReply, principal: Principal, shown: Shown) => {
  const login = await emailController.read(auth.deps, principal);
  if (login.isErr()) return reply.status(httpStatus(login.error)).send({ error: login.error });
  const html = await renderEmailPage({
    locale: await tenancy.depsFor(principal).locale(),
    login: login.value,
    next: shown.next ?? NextQuerySchema.parse({}).next,
    error: shown.error,
    saved: shown.saved,
  });
  return page(reply, shown.status ?? OK_STATUS, html);
};

const REFUSALS: Readonly<Partial<Record<AppError['code'], Shown>>> = {
  invalid_credentials: { status: STEP_UP_REFUSED_STATUS, error: 'invalidPassword' },
  username_taken: { status: httpStatus(authErrors.usernameTaken('')), error: 'emailTaken' },
};

const refusalOf = (error: AppError): Shown => REFUSALS[error.code] ?? { status: httpStatus(error), error: 'tryAgain' };

// Only a password that was checked clears earlier strikes: saving the e-mail one already has asks for none.
const throttled = async ({ auth, limiter }: EmailContext, req: FastifyRequest, input: SaveEmailInput) => {
  const { userId } = req.principal!;
  const saved = await limiter.attempt(req.ip, userId, () =>
    auth.runEffects(() => emailController.save(auth.deps, req.principal!, input)),
  );
  if (saved.isOk() && saved.value.passwordVerified) limiter.recordSuccess(req.ip, userId);
  else if (saved.isOk() || saved.error.code !== authErrors.invalidCredentials.code) limiter.forgive(req.ip, userId);
  return saved;
};

const submit = (context: EmailContext) => async (req: FastifyRequest, reply: FastifyReply) => {
  const principal = req.principal!;
  const parsed = EmailFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return show(context, reply, principal, { status: INVALID_FORM_STATUS, error: 'invalidEmail' });
  }
  const { next } = parsed.data;
  if (context.limiter.isLimited(req.ip, principal.userId)) {
    return show(context, reply, principal, { status: RATE_LIMITED_STATUS, error: 'rateLimited', next });
  }
  const saved = await throttled(context, req, parsed.data);
  if (saved.isErr()) return show(context, reply, principal, { ...refusalOf(saved.error), next });
  // The form that adds a first e-mail holds where the person was going; the one that changes it does not.
  return next === undefined ? show(context, reply, principal, { saved: true }) : reply.redirect(next, SEE_OTHER);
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
    scope.get(EMAIL_PATH, (req, reply) =>
      show(context, reply, req.principal!, { next: NextQuerySchema.parse(req.query).next }),
    );
    scope.post(EMAIL_PATH, { bodyLimit: FORM_BODY_LIMIT_BYTES }, submit(context));
  });
};
