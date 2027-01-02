import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { httpStatus, type AppError } from '../../../common/errors.js';
import * as authAdapters from '../../../adapters/auth.js';
import { claimFromSetup, findOpenedSetup } from '../../../controllers/auth/first-login.js';
import { ownerNeedsSetup } from '../../../controllers/auth/owner.js';
import { resubmittedConsent } from '../../../logic/auth/grant.js';
import { setupRefusalOf } from '../../../logic/auth/owner.js';
import { authErrors } from '../../../models/auth/errors.js';
import type { Consent } from '../../../models/auth/grant.js';
import { SetupRefusal, type ClaimFromSetupInput } from '../../../models/auth/first-login.js';
import { DEFAULT_LANDING_PATH } from '../../../models/auth/origin.js';
import type { StartedSession } from '../../../models/auth/session.js';
import type { Locale } from '../../../models/locale.js';
import { validation } from '../../../models/error.js';
import {
  CHECKBOX_ON,
  SetupFormSchema,
  SetupIntent,
  SetupIntentSchema,
  SetupOpenedFieldsSchema,
  SetupResubmittedSchema,
} from '../../../wire/in/auth.js';
import { LOGIN_PATH, SEE_OTHER, SETUP_PATH } from '../auth-paths.js';
import type { AuthRoutesContext } from '../context.js';
import { sessionCookie } from '../cookies.js';
import {
  addFormParser,
  FORM_BODY_LIMIT_BYTES,
  hasRefusedCharacters,
  isPasswordTooLong,
  localeOf,
  page,
  SCRIPTED_PAGE_HEADERS,
} from '../form-pages.js';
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

type SetupContext = {
  ctx: AuthRoutesContext;
  /** Claims: per address, and per address and username, like the login page. */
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

const intentOf = (req: FastifyRequest): SetupIntent | undefined => SetupIntentSchema.safeParse(req.body).data?.intent;

const errorKeyOf = (error: AppError): SetupTextKey => ERROR_KEY[error.code] ?? 'tryAgain';

const errorText = (locale: Locale, error: AppError): string => setupMessage(locale, errorKeyOf(error));

const fieldErrorKey = (error: z.ZodError): SetupTextKey => {
  if (hasRefusedCharacters(error)) return 'usernameCharacters';
  if (isPasswordTooLong(error)) return 'passwordTooLong';
  return FIELD_ERROR_KEY[String(error.issues[0]?.path[0])] ?? 'tryAgain';
};

const fieldErrorText = (locale: Locale, error: z.ZodError): string => setupMessage(locale, fieldErrorKey(error));

const show = async (reply: FastifyReply, status: number, view: SetupView) =>
  page(reply, status, await renderSetupPage(view), SCRIPTED_PAGE_HEADERS);

const withSession = (ctx: AuthRoutesContext, reply: FastifyReply, started: StartedSession) =>
  reply.header('set-cookie', sessionCookie(started.token, ctx.secureCookie));

/** A first view offers the approval ticked; a refused submit shows again what the person had chosen. */
const openingOf = (req: FastifyRequest, code: string, consent: Consent | null, refusal: Refusal | undefined) => {
  if (refusal === undefined || consent === null) return { code, consent, approve: true };
  const { approve, ...choice } = SetupResubmittedSchema.safeParse(req.body).data ?? {};
  return { code, consent: resubmittedConsent(consent, choice), approve: approve === CHECKBOX_ON };
};

/** The page for the codes an opened page carries — or why there is none. A used or replaced code reads "newer page". */
const showOpened = async (setup: SetupContext, req: FastifyRequest, reply: FastifyReply, refusal?: Refusal) => {
  const locale = localeOf(req);
  const fields = SetupOpenedFieldsSchema.safeParse(req.body);
  if (!fields.success) return show(reply, INVALID_FORM_STATUS, { locale, error: setupMessage(locale, 'tryAgain') });
  if (setup.lookups.isLimited(req.ip)) {
    return show(reply, RATE_LIMITED_STATUS, { locale, error: setupMessage(locale, 'rateLimited') });
  }
  setup.lookups.recordFailure(req.ip);
  const opened = await findOpenedSetup(setup.ctx.deps, fields.data.code, fields.data.connect);
  if (opened === null) return show(reply, INVALID_CODE_STATUS, { locale, error: setupMessage(locale, 'newerPage') });
  setup.lookups.forgive(req.ip);
  const opening = openingOf(req, fields.data.code, opened.consent, refusal);
  return show(reply, refusal?.status ?? OK_STATUS, { locale, error: refusal?.error, opened: opening });
};

const runClaim = (setup: SetupContext, input: ClaimFromSetupInput) =>
  setup.ctx.runEffects(() => claimFromSetup(setup.ctx.deps, input));

const refuse = (setup: SetupContext, req: FastifyRequest, reply: FastifyReply, refusal: Refusal) =>
  intentOf(req) === SetupIntent.enum.opened
    ? showOpened(setup, req, reply, refusal)
    : show(reply, refusal.status, { locale: localeOf(req), error: refusal.error });

const refuseClaim = (setup: SetupContext, req: FastifyRequest, reply: FastifyReply, error: AppError) => {
  const locale = localeOf(req);
  const refusal = setupRefusalOf(error, intentOf(req) === SetupIntent.enum.opened);
  if (refusal === SetupRefusal.enum.retry) {
    return refuse(setup, req, reply, { status: httpStatus(error), error: errorText(locale, error) });
  }
  const key = refusal === SetupRefusal.enum.newer_page ? 'newerPage' : errorKeyOf(error);
  return show(reply, httpStatus(error), { locale, error: setupMessage(locale, key) });
};

const claimed = async (
  setup: SetupContext,
  req: FastifyRequest,
  reply: FastifyReply,
  started: StartedSession,
  approved: boolean,
) =>
  approved
    ? page(withSession(setup.ctx, reply, started), OK_STATUS, await renderSetupDonePage(localeOf(req)))
    : withSession(setup.ctx, reply, started).redirect(DEFAULT_LANDING_PATH, SEE_OTHER);

const submitClaim = async (setup: SetupContext, req: FastifyRequest, reply: FastifyReply) => {
  const locale = localeOf(req);
  const parsed = SetupFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return refuse(setup, req, reply, { status: INVALID_FORM_STATUS, error: fieldErrorText(locale, parsed.error) });
  }
  const { username } = parsed.data;
  if (setup.attempts.isLimited(req.ip, username)) {
    return refuse(setup, req, reply, { status: RATE_LIMITED_STATUS, error: setupMessage(locale, 'rateLimited') });
  }
  const input = authAdapters.setupFormToModel(parsed.data);
  const result = await setup.attempts.attempt(req.ip, username, () => runClaim(setup, input));
  if (result.isOk()) {
    setup.attempts.recordSuccess(req.ip, username);
    return claimed(setup, req, reply, result.value, input.approval !== null);
  }
  if (result.error.code !== authErrors.invalidSetupCode.code) setup.attempts.forgive(req.ip, username);
  return refuseClaim(setup, req, reply, result.error);
};

const showSetupPage = (ctx: AuthRoutesContext) => async (req: FastifyRequest, reply: FastifyReply) =>
  (await ownerNeedsSetup(ctx.deps)) ? show(reply, OK_STATUS, { locale: localeOf(req) }) : reply.redirect(LOGIN_PATH);

const submitSetup = (setup: SetupContext) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (intentOf(req) !== SetupIntent.enum.launch) {
    return submitClaim(setup, req, reply);
  }
  return (await ownerNeedsSetup(setup.ctx.deps))
    ? showOpened(setup, req, reply)
    : reply.redirect(LOGIN_PATH, SEE_OTHER);
};

/**
 * `/ui/setup`: claim the owner with the one-time setup code, typed in or carried by the page a stdio process opened
 * (its script posts the fragment's codes as `launch`; the answer keeps the code and asks to approve that sign-in).
 */
export const registerSetupRoutes = (app: FastifyInstance, ctx: AuthRoutesContext): void => {
  const setup: SetupContext = {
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
    scope.get(SETUP_PATH, showSetupPage(ctx));
    scope.post(SETUP_PATH, { bodyLimit: FORM_BODY_LIMIT_BYTES }, submitSetup(setup));
  });
};
