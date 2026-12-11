import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { httpStatus, type AppError } from '../../../common/errors.js';
import { claimAndApprove, findOpenedSetup } from '../../../controllers/auth/first-login.js';
import { claimOwner, ownerNeedsSetup } from '../../../controllers/auth/owner.js';
import { fromAcceptLanguage } from '../../../logic/locale.js';
import { authErrors } from '../../../models/auth/errors.js';
import { DEFAULT_LANDING_PATH } from '../../../models/auth/origin.js';
import type { ClaimAndApproveInput, ClaimOwnerInput } from '../../../models/auth/password.js';
import type { StartedSession } from '../../../models/auth/session.js';
import type { Locale } from '../../../models/locale.js';
import { validation } from '../../../models/error.js';
import {
  CHECKBOX_ON,
  SetupFormSchema,
  SetupIntent,
  SetupIntentSchema,
  SetupOpenedFieldsSchema,
  type SetupForm,
} from '../../../wire/in/auth.js';
import { LOGIN_PATH, SEE_OTHER, SETUP_PATH } from '../auth-paths.js';
import type { AuthRoutesContext } from '../context.js';
import { sessionCookie } from '../cookies.js';
import { addFormParser, FORM_BODY_LIMIT_BYTES, page, SCRIPTED_PAGE_HEADERS } from '../form-pages.js';
import {
  createAttemptLimiter,
  createRateLimiter,
  LOGIN_ATTEMPT_WINDOW_MS,
  MAX_CODE_LOOKUP_FAILURES_PER_IP,
  type AttemptLimiter,
  type RateLimiter,
} from '../rate-limiter.js';
import { renderSetupDonePage, renderSetupPage, setupMessage, type SetupView } from '../setup-pages.js';
import type { SetupTextKey } from '../setup-text.js';

const OK_STATUS = 200;
const RATE_LIMITED_STATUS = httpStatus(authErrors.rateLimited);
const INVALID_FORM_STATUS = httpStatus(validation([]));
const INVALID_CODE_STATUS = httpStatus(authErrors.invalidSetupCode);

type Refusal = { status: number; error: string };

type SetupPages = {
  ctx: AuthRoutesContext;
  /** Claims: per address and per username, like the login page. */
  attempts: AttemptLimiter;
  /** Opening a page by its setup code: an unusable code is a miss, per address, like the connect page's lookups. */
  lookups: RateLimiter;
};

const ERROR_KEY: Readonly<Partial<Record<AppError['code'], SetupTextKey>>> = {
  invalid_setup_code: 'invalidSetupCode',
  setup_unavailable: 'setupUnavailable',
  username_taken: 'usernameTaken',
  rate_limited: 'rateLimited',
  invalid_grant: 'invalidGrant',
};

// The form's own words for its fields; zod's messages are English and never reach this page.
const FIELD_ERROR_KEY: Readonly<Record<string, SetupTextKey>> = {
  username: 'usernameInvalid',
  password: 'passwordTooShort',
  passwordConfirm: 'passwordsDiffer',
};

const localeOf = (req: FastifyRequest): Locale => fromAcceptLanguage(req.headers['accept-language']);

const errorKeyOf = (error: AppError): SetupTextKey => ERROR_KEY[error.code] ?? 'tryAgain';

const errorText = (locale: Locale, error: AppError): string => setupMessage(locale, errorKeyOf(error));

const fieldErrorText = (locale: Locale, error: z.ZodError): string =>
  setupMessage(locale, FIELD_ERROR_KEY[String(error.issues[0]?.path[0])] ?? 'tryAgain');

const show = async (reply: FastifyReply, status: number, view: SetupView) =>
  page(reply, status, await renderSetupPage(view), SCRIPTED_PAGE_HEADERS);

const withSession = (ctx: AuthRoutesContext, reply: FastifyReply, started: StartedSession) =>
  reply.header('set-cookie', sessionCookie(started.token, ctx.secureCookie));

/** The page for the codes an opened page carries — or why there is none. A used or replaced code reads "newer page". */
const showOpened = async (pages: SetupPages, req: FastifyRequest, reply: FastifyReply, refusal?: Refusal) => {
  const locale = localeOf(req);
  const fields = SetupOpenedFieldsSchema.safeParse(req.body);
  if (!fields.success) return show(reply, INVALID_FORM_STATUS, { locale, error: setupMessage(locale, 'tryAgain') });
  if (pages.lookups.isLimited(req.ip)) {
    return show(reply, RATE_LIMITED_STATUS, { locale, error: setupMessage(locale, 'rateLimited') });
  }
  pages.lookups.recordFailure(req.ip);
  const opened = await findOpenedSetup(pages.ctx.deps, fields.data.code, fields.data.connect);
  if (opened === null) return show(reply, INVALID_CODE_STATUS, { locale, error: setupMessage(locale, 'newerPage') });
  pages.lookups.forgive(req.ip);
  const opening = { code: fields.data.code, consent: opened.consent };
  return show(reply, refusal?.status ?? OK_STATUS, { locale, error: refusal?.error, opened: opening });
};

const approvalOf = (form: SetupForm): ClaimAndApproveInput['approval'] | null =>
  form.approve === CHECKBOX_ON && form.connect && form.access && form.duration
    ? { userCode: form.connect, access: form.access, duration: form.duration }
    : null;

const runClaim = (pages: SetupPages, input: ClaimOwnerInput, approval: ClaimAndApproveInput['approval'] | null) =>
  pages.ctx.runEffects(() =>
    approval === null ? claimOwner(pages.ctx.deps, input) : claimAndApprove(pages.ctx.deps, { ...input, approval }),
  );

const refuse = (pages: SetupPages, req: FastifyRequest, reply: FastifyReply, refusal: Refusal) =>
  SetupIntentSchema.safeParse(req.body).data?.intent === SetupIntent.enum.opened
    ? showOpened(pages, req, reply, refusal)
    : show(reply, refusal.status, { locale: localeOf(req), error: refusal.error });

// A spent or replaced code, or an owner already claimed, leaves nothing to offer again: the page only says why.
const isFinalRefusal = (error: AppError): boolean =>
  error.code === authErrors.invalidSetupCode.code || error.code === authErrors.setupUnavailable.code;

const refuseClaim = (pages: SetupPages, req: FastifyRequest, reply: FastifyReply, error: AppError) => {
  const locale = localeOf(req);
  if (!isFinalRefusal(error)) {
    return refuse(pages, req, reply, { status: httpStatus(error), error: errorText(locale, error) });
  }
  const isOpened = SetupIntentSchema.safeParse(req.body).data?.intent === SetupIntent.enum.opened;
  const key = error.code === authErrors.invalidSetupCode.code && isOpened ? 'newerPage' : errorKeyOf(error);
  return show(reply, httpStatus(error), { locale, error: setupMessage(locale, key) });
};

const claimed = async (
  pages: SetupPages,
  req: FastifyRequest,
  reply: FastifyReply,
  started: StartedSession,
  approved: boolean,
) =>
  approved
    ? page(withSession(pages.ctx, reply, started), OK_STATUS, await renderSetupDonePage(localeOf(req)))
    : withSession(pages.ctx, reply, started).redirect(DEFAULT_LANDING_PATH, SEE_OTHER);

const submitClaim = async (pages: SetupPages, req: FastifyRequest, reply: FastifyReply) => {
  const locale = localeOf(req);
  const parsed = SetupFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return refuse(pages, req, reply, { status: INVALID_FORM_STATUS, error: fieldErrorText(locale, parsed.error) });
  }
  const { username } = parsed.data;
  if (pages.attempts.isLimited(req.ip, username)) {
    return refuse(pages, req, reply, { status: RATE_LIMITED_STATUS, error: setupMessage(locale, 'rateLimited') });
  }
  const approval = approvalOf(parsed.data);
  const result = await pages.attempts.attempt(req.ip, username, () => runClaim(pages, parsed.data, approval));
  if (result.isOk()) {
    pages.attempts.recordSuccess(req.ip, username);
    return claimed(pages, req, reply, result.value, approval !== null);
  }
  if (result.error.code !== authErrors.invalidSetupCode.code) pages.attempts.forgive(req.ip, username);
  return refuseClaim(pages, req, reply, result.error);
};

const setupPage = (ctx: AuthRoutesContext) => async (req: FastifyRequest, reply: FastifyReply) =>
  (await ownerNeedsSetup(ctx.deps)) ? show(reply, OK_STATUS, { locale: localeOf(req) }) : reply.redirect(LOGIN_PATH);

const submitSetup = (pages: SetupPages) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (SetupIntentSchema.safeParse(req.body).data?.intent !== SetupIntent.enum.launch) {
    return submitClaim(pages, req, reply);
  }
  return (await ownerNeedsSetup(pages.ctx.deps))
    ? showOpened(pages, req, reply)
    : reply.redirect(LOGIN_PATH, SEE_OTHER);
};

/**
 * `/ui/setup` (ADR-033 §2, ADR-039): claim the owner with the one-time setup code. Typed in, the page is today's.
 * Opened by a stdio process, the page's script posts the codes it found in the fragment (`launch`) and gets the page
 * for them: the code kept in the form, and the consent for that process's sign-in, approved in the same submit. Thin:
 * parse, throttle, run the `controllers/auth/{owner,first-login}.ts` flow, answer with a cookie and a page.
 */
export const registerSetupRoutes = (app: FastifyInstance, ctx: AuthRoutesContext): void => {
  const pages: SetupPages = {
    ctx,
    attempts: createAttemptLimiter(),
    lookups: createRateLimiter({
      windowMs: LOGIN_ATTEMPT_WINDOW_MS,
      maxFailures: MAX_CODE_LOOKUP_FAILURES_PER_IP,
      now: Date.now,
    }),
  };

  void app.register(async (scope) => {
    addFormParser(scope);
    scope.get(SETUP_PATH, setupPage(ctx));
    scope.post(SETUP_PATH, { bodyLimit: FORM_BODY_LIMIT_BYTES }, submitSetup(pages));
  });
};
