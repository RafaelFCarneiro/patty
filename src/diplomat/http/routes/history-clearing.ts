import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodError } from 'zod';
import { httpStatus, type AppError } from '../../../common/errors.js';
import * as historyController from '../../../controllers/history.js';
import { scopedFor, type Tenancy } from '../../../controllers/deps.js';
import { authErrors } from '../../../models/auth/errors.js';
import type { Principal } from '../../../models/auth/principal.js';
import { validation } from '../../../models/error.js';
import { ClearHistoryFormSchema } from '../../../wire/in/history.js';
import { HISTORY_CLEARING_PATH, SEE_OTHER } from '../auth-paths.js';
import type { AuthRoutesContext } from '../context.js';
import {
  addFormParser,
  FORM_BODY_LIMIT_BYTES,
  isPasswordTooLong,
  page,
  STEP_UP_REFUSED_STATUS,
} from '../form-pages.js';
import { renderHistoryClearingPage } from '../history-pages.js';
import type { HistoryTextKey } from '../history-text.js';
import { createAttemptLimiter, type AttemptLimiter } from '../rate-limiter.js';
import { requireSession } from '../session.js';

const OK_STATUS = 200;
const INVALID_FORM_STATUS = httpStatus(validation([]));
const RATE_LIMITED_STATUS = httpStatus(authErrors.rateLimited);

type ClearingContext = { auth: AuthRoutesContext; tenancy: Tenancy; limiter: AttemptLimiter };

type Refusal = { status: number; error: HistoryTextKey };

const show = async (
  { tenancy }: ClearingContext,
  reply: FastifyReply,
  principal: Principal,
  refusal?: Refusal,
): Promise<FastifyReply> => {
  const { locale, extent } = await historyController.clearingNotice(tenancy.depsFor(principal));
  const html = await renderHistoryClearingPage({
    locale,
    account: principal.userId,
    extent,
    error: refusal?.error,
  });
  return page(reply, refusal?.status ?? OK_STATUS, html);
};

const refusalOf = (error: AppError): Refusal =>
  error.code === authErrors.invalidCredentials.code
    ? { status: STEP_UP_REFUSED_STATUS, error: 'invalidPassword' }
    : { status: httpStatus(error), error: 'tryAgain' };

const formRefusalOf = (error: ZodError): Refusal => ({
  status: INVALID_FORM_STATUS,
  error: isPasswordTooLong(error) ? 'passwordTooLong' : 'tryAgain',
});

const submit = (context: ClearingContext) => async (req: FastifyRequest, reply: FastifyReply) => {
  const { auth, tenancy, limiter } = context;
  const principal = req.principal!;
  const { userId } = principal;
  const parsed = ClearHistoryFormSchema.safeParse(req.body);
  if (!parsed.success) return show(context, reply, principal, formRefusalOf(parsed.error));
  if (limiter.isLimited(req.ip, userId)) {
    return show(context, reply, principal, { status: RATE_LIMITED_STATUS, error: 'rateLimited' });
  }
  const { runEffects } = scopedFor(tenancy, principal);
  const cleared = await limiter.attempt(req.ip, userId, () =>
    runEffects(() => historyController.clear(auth.deps, principal, parsed.data)),
  );
  if (cleared.isErr()) {
    if (cleared.error.code !== authErrors.invalidCredentials.code) limiter.forgive(req.ip, userId);
    return show(context, reply, principal, refusalOf(cleared.error));
  }
  limiter.recordSuccess(req.ip, userId);
  return reply.redirect(HISTORY_CLEARING_PATH, SEE_OTHER);
};

/**
 * `/ui/access/history`: the one way to remove the change history. Browser HTML behind the session cookie, the hook's
 * CSRF check and the password asked again; there is no tool and no `/api` route for it.
 */
export const registerHistoryClearingRoutes = (
  app: FastifyInstance,
  auth: AuthRoutesContext,
  tenancy: Tenancy,
): void => {
  const context: ClearingContext = { auth, tenancy, limiter: createAttemptLimiter() };

  void app.register(async (scope) => {
    addFormParser(scope);
    scope.addHook('preHandler', requireSession);
    scope.get(HISTORY_CLEARING_PATH, (req, reply) => show(context, reply, req.principal!));
    scope.post(HISTORY_CLEARING_PATH, { bodyLimit: FORM_BODY_LIMIT_BYTES }, submit(context));
  });
};
