import type { LoginName } from '../../models/auth/users.js';
import type { Locale } from '../../models/locale.js';
import { PRODUCT_NAME } from '../../models/package.js';
import { errorBlock, escapeHtml, fillTemplate } from './auth-pages.js';
import { EMAIL_PATH, LOGOUT_PATH, UI_APP_CSS_PATH, UI_ROOT_PATH } from './auth-paths.js';
import { emailText, type EmailTextKey } from './email-text.js';
import { readCached, UI_ROOT } from './ui-files.js';

const TEMPLATE_PATH = `${UI_ROOT}/email.html`;

type Text = (key: EmailTextKey, values?: Readonly<Record<string, string>>) => string;

// The values are escaped with the sentence they are put in: the login name is the person's own text.
const textFor =
  (locale: Locale): Text =>
  (key, values = {}) =>
    escapeHtml(emailText(locale, key, { product: PRODUCT_NAME, ...values }));

const emailField = (label: string): string =>
  `<label>${label}<input name="email" type="email" autocomplete="username" autocapitalize="none" ` +
  'spellcheck="false" required autofocus /></label>';

const form = (content: string, submit: string): string =>
  `<form class="auth-form" method="post" action="${EMAIL_PATH}">${content}<button type="submit">${submit}</button></form>`;

const logOut = (text: Text): string =>
  `<form class="auth-form" method="post" action="${LOGOUT_PATH}"><button type="submit">${text('logOut')}</button></form>`;

const backLink = (text: Text): string => `<p><a href="${UI_ROOT_PATH}">${text('back')}</a></p>`;

const addView = (text: Text, { username }: LoginName, next: string) => ({
  heading: text('addHeading'),
  lede: text('addLede', { username }),
  content:
    form(
      `<input type="hidden" name="next" value="${escapeHtml(next)}" />${emailField(text('emailLabel'))}`,
      text('addSubmit'),
    ) + logOut(text),
});

const changeView = (text: Text, { username }: LoginName) => ({
  heading: text('changeHeading'),
  lede: text('changeLede', { email: username }),
  content:
    form(
      emailField(text('newEmailLabel')) +
        `<label>${text('passwordLabel')}<input name="password" type="password" autocomplete="current-password" ` +
        'required /></label>',
      text('changeSubmit'),
    ) + backLink(text),
});

const savedView = (text: Text, { username }: LoginName) => ({
  heading: text('savedHeading'),
  lede: text('savedMessage', { email: username }),
  content: backLink(text),
});

export type EmailPageView = { locale: Locale; login: LoginName; next: string; error?: EmailTextKey; saved?: boolean };

const viewOf = (text: Text, { login, next, saved }: EmailPageView) => {
  if (saved) return savedView(text, login);
  return login.emailNeeded ? addView(text, login, next) : changeView(text, login);
};

export const renderEmailPage = async (view: EmailPageView): Promise<string> => {
  const text = textFor(view.locale);
  return fillTemplate(await readCached(TEMPLATE_PATH), {
    lang: view.locale,
    title: text('title'),
    stylesheet: UI_APP_CSS_PATH,
    error: errorBlock(view.error === undefined ? undefined : emailText(view.locale, view.error)),
    ...viewOf(text, view),
  });
};
