import { TERMINAL_SETUP_COMMAND } from '../../models/auth/message.js';
import { type Consent, SignInDuration } from '../../models/auth/grant.js';
import { PASSWORD_MIN_LENGTH, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '../../models/auth/password.js';
import { UNKNOWN_CLIENT_NAME } from '../../models/auth/sign-in.js';
import { TokenAccess } from '../../models/auth/token.js';
import type { Locale } from '../../models/locale.js';
import { PRODUCT_NAME } from '../../models/package.js';
import { SetupIntent } from '../../wire/in/auth.js';
import { errorBlock, escapeHtml, fillTemplate, formatMinute } from './auth-pages.js';
import { SETUP_PATH, UI_APP_CSS_PATH, UI_SETUP_SCRIPT_PATH } from './auth-paths.js';
import { radio } from './connect-pages.js';
import { setupText, type SetupTextKey } from './setup-text.js';
import { readCached, UI_ROOT } from './ui-files.js';

const SETUP_TEMPLATE_PATH = `${UI_ROOT}/setup.html`;
const CONNECT_TEMPLATE_PATH = `${UI_ROOT}/setup-connect.html`;
const DONE_TEMPLATE_PATH = `${UI_ROOT}/setup-done.html`;

const ACCESS_KEY: Readonly<Record<TokenAccess, SetupTextKey>> = {
  [TokenAccess.enum.read]: 'accessRead',
  [TokenAccess.enum.write]: 'accessWrite',
};
const DURATION_KEY: Readonly<Record<SignInDuration, SetupTextKey>> = {
  [SignInDuration.enum.session]: 'durationSession',
  [SignInDuration.enum['24h']]: 'duration24h',
  [SignInDuration.enum['7d']]: 'duration7d',
  [SignInDuration.enum['30d']]: 'duration30d',
};

type OpenedView = { code: string; consent: Consent | null; approve: boolean };
export type SetupView = { locale: Locale; error?: string; opened?: OpenedView };

/** A message of the setup page's table, as plain text (an error block escapes it). */
export const setupMessage = (locale: Locale, key: SetupTextKey): string =>
  setupText(locale, key, {
    product: PRODUCT_NAME,
    min: PASSWORD_MIN_LENGTH,
    usernameMin: USERNAME_MIN_LENGTH,
    usernameMax: USERNAME_MAX_LENGTH,
  });

const textFor =
  (locale: Locale) =>
  (key: SetupTextKey, values: Readonly<Record<string, string | number>> = {}): string =>
    escapeHtml(setupText(locale, key, { product: PRODUCT_NAME, ...values }));

const clientLabel = (locale: Locale, clientName: string): string =>
  clientName === UNKNOWN_CLIENT_NAME ? setupText(locale, 'unknownClient') : clientName;

const durationText = (locale: Locale, duration: SignInDuration, clientName: string): string =>
  duration === SignInDuration.enum.session && clientName === UNKNOWN_CLIENT_NAME
    ? setupText(locale, 'durationSessionUnnamed')
    : setupText(locale, DURATION_KEY[duration], { client: clientName });

const choices = (locale: Locale, consent: Consent) => ({
  accessOptions: TokenAccess.options
    .map((access) => radio('access', access, setupText(locale, ACCESS_KEY[access]), access === consent.choice.access))
    .join(''),
  durationOptions: consent.durations
    .map((duration) =>
      radio(
        'duration',
        duration,
        durationText(locale, duration, consent.request.clientName),
        duration === consent.choice.duration,
      ),
    )
    .join(''),
});

const CHECKED_ATTRIBUTE = 'checked';

const consentBlock = async (locale: Locale, consent: Consent, approve: boolean): Promise<string> => {
  const t = textFor(locale);
  const { request } = consent;
  const client = clientLabel(locale, request.clientName);
  return fillTemplate(await readCached(CONNECT_TEMPLATE_PATH), {
    legend: t('connectLegend', { client, code: request.userCode }),
    facts: t('connectFacts', { profile: request.profile, requestedAt: formatMinute(request.createdAt) }),
    approveChecked: approve ? CHECKED_ATTRIBUTE : '',
    approveLabel: t('approveLabel', { client }),
    accessLegend: t('accessLegend'),
    durationLegend: t('durationLegend'),
    warning: t('connectWarning'),
    userCode: escapeHtml(request.userCode),
    ...choices(locale, consent),
  });
};

const CODE_FIELD_NAME = 'code';

const typedCodeField = (locale: Locale): string =>
  `<label>${textFor(locale)('codeLabel')}<input name="${CODE_FIELD_NAME}" autocomplete="off" ` +
  'autocapitalize="characters" spellcheck="false" required autofocus /></label>';

const openedCodeField = (code: string): string =>
  `<input type="hidden" name="${CODE_FIELD_NAME}" value="${escapeHtml(code)}" />` +
  `<input type="hidden" name="intent" value="${SetupIntent.enum.opened}" />`;

const formParts = async (locale: Locale, opened: OpenedView | undefined) => {
  const t = textFor(locale);
  if (opened === undefined) {
    return {
      lede: t('ledeTyped', { command: TERMINAL_SETUP_COMMAND }),
      codeField: typedCodeField(locale),
      consent: '',
      submit: t('submit'),
    };
  }
  const { consent } = opened;
  return {
    lede: t('ledeOpened'),
    codeField: openedCodeField(opened.code),
    consent: consent === null ? '' : await consentBlock(locale, consent, opened.approve),
    submit: t(consent === null ? 'submit' : 'submitAndConnect'),
  };
};

export const renderSetupPage = async (view: SetupView): Promise<string> => {
  const t = textFor(view.locale);
  return fillTemplate(await readCached(SETUP_TEMPLATE_PATH), {
    lang: view.locale,
    title: t('title'),
    stylesheet: UI_APP_CSS_PATH,
    script: UI_SETUP_SCRIPT_PATH,
    heading: t('heading'),
    action: SETUP_PATH,
    usernameLabel: t('usernameLabel'),
    passwordLabel: t('passwordLabel'),
    passwordConfirmLabel: t('passwordConfirmLabel'),
    passwordMinLength: String(PASSWORD_MIN_LENGTH),
    passwordHint: t('passwordHint', { min: PASSWORD_MIN_LENGTH }),
    openIntent: SetupIntent.enum.launch,
    error: errorBlock(view.error),
    ...(await formParts(view.locale, view.opened)),
  });
};

/** After a claim that also connected the client: nothing left to do on this page. */
export const renderSetupDonePage = async (locale: Locale): Promise<string> => {
  const t = textFor(locale);
  return fillTemplate(await readCached(DONE_TEMPLATE_PATH), {
    lang: locale,
    title: t('title'),
    stylesheet: UI_APP_CSS_PATH,
    heading: t('doneHeading'),
    message: t('doneConnected'),
    closeTab: t('closeTab'),
  });
};
