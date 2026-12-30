import type { LoginName } from '../../models/auth/users.js';
import type { Locale } from '../../models/locale.js';
import { PRODUCT_NAME } from '../../models/package.js';
import { errorBlock, escapeHtml, fillTemplate } from './auth-pages.js';
import { EMAIL_PATH, LOGOUT_PATH, UI_APP_CSS_PATH, UI_ROOT_PATH } from './auth-paths.js';
import { emailText, type EmailTextKey } from './email-text.js';
import { readCached, UI_ROOT } from './ui-files.js';

const TEMPLATE_PATH = `${UI_ROOT}/email.html`;

export type EmailPageView = {
  locale: Locale;
  login: LoginName;
  /** The user the page is shown to, carried by its form. */
  account: string;
  next: string;
  error?: EmailTextKey;
  isSaved?: boolean;
};

type Text = (key: EmailTextKey, values?: Readonly<Record<string, string>>) => string;

const textFor =
  (locale: Locale): Text =>
  (key, values = {}) =>
    escapeHtml(emailText(locale, key, { product: PRODUCT_NAME, ...values }));

const emailField = (label: string): string =>
  `<label>${label}<input name="email" type="email" autocomplete="username" autocapitalize="none" ` +
  'spellcheck="false" required autofocus /></label>';

const hidden = (name: string, value: string): string =>
  `<input type="hidden" name="${name}" value="${escapeHtml(value)}" />`;

const form = (account: string, content: string, submit: string): string =>
  `<form class="auth-form" method="post" action="${EMAIL_PATH}">${hidden('account', account)}${content}` +
  `<button type="submit">${submit}</button></form>`;

const logOut = (text: Text): string =>
  `<form class="auth-form" method="post" action="${LOGOUT_PATH}">` +
  `<button type="submit">${text('logOut')}</button></form>`;

const backLink = (text: Text): string => `<p><a href="${UI_ROOT_PATH}">${text('back')}</a></p>`;

const addView = (text: Text, { login: { username }, account, next }: EmailPageView) => ({
  heading: text('addHeading'),
  lede: text('addLede', { username }),
  content: form(account, hidden('next', next) + emailField(text('emailLabel')), text('addSubmit')) + logOut(text),
});

const changeView = (text: Text, { login: { username }, account }: EmailPageView) => ({
  heading: text('changeHeading'),
  lede: text('changeLede', { email: username }),
  content:
    form(
      account,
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

const viewOf = (text: Text, view: EmailPageView) => {
  if (view.isSaved) return savedView(text, view.login);
  return view.login.needsEmail ? addView(text, view) : changeView(text, view);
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
