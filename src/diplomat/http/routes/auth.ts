import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { startsAtSetup } from '../../../controllers/auth/owner.js';
import { login, logout } from '../../../controllers/auth/session.js';
import { httpStatus, type AppError } from '../../../common/errors.js';
import { authErrors } from '../../../models/auth/errors.js';
import { fromAcceptLanguage } from '../../../logic/locale.js';
import { AUTH_MESSAGES } from '../../../models/auth/message.js';
import { DEFAULT_LANDING_PATH } from '../../../models/auth/origin.js';
import { validation } from '../../../models/error.js';
import { LoginFormSchema, NextQuerySchema } from '../../../wire/in/auth.js';
import { renderLoginPage } from '../auth-pages.js';
import { LOGIN_PATH, LOGOUT_PATH, SEE_OTHER, SETUP_PATH } from '../auth-paths.js';
import type { AuthRoutesContext } from '../context.js';
import { addFormParser, FORM_BODY_LIMIT_BYTES, page } from '../form-pages.js';
import { clearedSessionCookie, readCookie, SESSION_COOKIE_NAME, sessionCookie } from '../cookies.js';
import { createAttemptLimiter } from '../rate-limiter.js';
import { renderSignOutFailedPage } from '../sign-out-page.js';

const statusOf = (error: AppError): number => httpStatus(error);
const RATE_LIMITED_STATUS = statusOf(authErrors.rateLimited);
// An unparsable form is the same "validation" failure every other boundary reports.
const INVALID_FORM_STATUS = statusOf(validation([]));

const messageFor = (e: AppError): string => {
  switch (e.code) {
    case 'invalid_credentials':
      return AUTH_MESSAGES.invalidCredentials;
    case 'rate_limited':
      return AUTH_MESSAGES.rateLimited;
    default:
      return AUTH_MESSAGES.tryAgain;
  }
};

const nextFrom = (query: unknown): string => NextQuerySchema.safeParse(query).data?.next ?? DEFAULT_LANDING_PATH;

type Limiter = ReturnType<typeof createAttemptLimiter>;
type Started = { token: string; expiresAt: string };

const startSession = (ctx: AuthRoutesContext, reply: FastifyReply, started: Started, next: string) =>
  reply.header('set-cookie', sessionCookie(started.token, ctx.secureCookie)).redirect(next, SEE_OTHER);

const loginPage = (ctx: AuthRoutesContext) => async (req: FastifyRequest, reply: FastifyReply) =>
  (await startsAtSetup(ctx.deps))
    ? reply.redirect(SETUP_PATH)
    : page(reply, 200, await renderLoginPage({ next: nextFrom(req.query) }));

const submitLogin = (ctx: AuthRoutesContext, limiter: Limiter) => async (req: FastifyRequest, reply: FastifyReply) => {
  const parsed = LoginFormSchema.safeParse(req.body);
  const next = parsed.success ? parsed.data.next : DEFAULT_LANDING_PATH;
  const failLogin = async (status: number, error: string) =>
    page(reply, status, await renderLoginPage({ next, error }));
  if (!parsed.success) return failLogin(INVALID_FORM_STATUS, AUTH_MESSAGES.invalidCredentials);

  const { username } = parsed.data;
  if (limiter.isLimited(req.ip, username)) return failLogin(RATE_LIMITED_STATUS, AUTH_MESSAGES.rateLimited);
  // Reserve the strike before the slow verification: the check above and this take no await between
  // them, so N concurrent guesses are counted as they arrive rather than all slipping past `isLimited`.
  const result = await limiter.attempt(req.ip, username, () => ctx.runEffects(() => login(ctx.deps, parsed.data)));
  if (result.isOk()) {
    limiter.recordSuccess(req.ip, username);
    return startSession(ctx, reply, result.value, next);
  }
  if (result.error.code !== authErrors.invalidCredentials.code) limiter.forgive(req.ip, username);
  return failLogin(statusOf(result.error), messageFor(result.error));
};

const submitLogout = (ctx: AuthRoutesContext) => async (req: FastifyRequest, reply: FastifyReply) => {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE_NAME);
  const revoked = token ? await ctx.runEffects(() => logout(ctx.deps, ctx.deps.secrets.hashSecret(token))) : undefined;
  // The cookie is only cleared once the session row is really gone: reporting a logout that did not
  // commit would leave a still-valid token (possibly copied elsewhere) behind a "logged out" screen.
  if (revoked?.isErr()) {
    const locale = fromAcceptLanguage(req.headers['accept-language']);
    return page(reply, statusOf(revoked.error), await renderSignOutFailedPage(locale));
  }
  return reply.header('set-cookie', clearedSessionCookie(ctx.secureCookie)).redirect(LOGIN_PATH, SEE_OTHER);
};

/**
 * `/ui/login`, `/ui/logout` (`/ui/setup` is `routes/setup.ts`). Browser-facing HTML, not part of the
 * `/api` JSON contract, so — like `routes/ui.ts` — these are not `RouteDefinition`s. Thin: parse the form, throttle,
 * run the `controllers/auth/session.ts` flow, translate to a cookie + redirect or a page.
 */
export const registerAuthRoutes = (app: FastifyInstance, ctx: AuthRoutesContext): void => {
  const loginLimiter = createAttemptLimiter();
  const formRoute = { bodyLimit: FORM_BODY_LIMIT_BYTES };

  void app.register(async (scope) => {
    addFormParser(scope);
    scope.get(LOGIN_PATH, loginPage(ctx));
    scope.post(LOGIN_PATH, formRoute, submitLogin(ctx, loginLimiter));
    scope.post(LOGOUT_PATH, submitLogout(ctx));
  });
};
