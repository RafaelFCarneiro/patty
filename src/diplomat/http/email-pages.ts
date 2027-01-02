import type { EmailNotice, LoginName } from '../../models/auth/users.js';
import type { Locale } from '../../models/locale.js';
import { DEFAULT_LANDING_PATH } from '../../models/auth/origin.js';
import { PRODUCT_NAME } from '../../models/package.js';
import { errorBlock, escapeHtml, fillTemplate } from './auth-pages.js';
import { EMAIL_PATH, emailPathFor, LOGOUT_PATH, NEXT_PARAM, UI_APP_CSS_PATH, UI_ROOT_PATH } from './auth-paths.js';
import { emailText, type EmailTextKey } from './email-text.js';
import { readCached, UI_ROOT } from './ui-files.js';

const TEMPLATE_PATH = `${UI_ROOT}/email.html`;

export type EmailPageView = {
  notice: EmailNotice;
  account: string;
  next?: string;
  error?: EmailTextKey;
  isSaved?: boolean;
};

type Text = (key: EmailTextKey, values?: Readonly<Record<string, string>>) => string;

const textFor =
  (locale: Locale): Text =>
  (key, values = {}) =>
    escapeHtml(emailText(locale, key, { product: PRODUCT_NAME, ...values }));

const emailField = (label: string): string =>
  `<label>${label}<input name="email" type="text" inputmode="email" autocomplete="username" autocapitalize="none" ` +
  'spellcheck="false" required autofocus /></label>';

const hidden = (name: string, value: string): string =>
  `<input type="hidden" name="${name}" value="${escapeHtml(value)}" />`;

const form = (action: string, content: string, submit: string): string =>
  `<form class="auth-form" method="post" action="${escapeHtml(action)}">${content}` +
  `<button type="submit">${submit}</button></form>`;

const carried = (account: string, next: string | undefined): string =>
  hidden('account', account) + (next === undefined ? '' : hidden(NEXT_PARAM, next));

const logOut = (text: Text): string =>
  `<form class="auth-form" method="post" action="${LOGOUT_PATH}">` +
  `<button type="submit">${text('logOut')}</button></form>`;

const backLink = (text: Text): string => `<p><a href="${UI_ROOT_PATH}">${text('back')}</a></p>`;

const addView = (text: Text, { notice: { username }, account, next = DEFAULT_LANDING_PATH }: EmailPageView) => ({
  heading: text('addHeading'),
  lede: text('addLede', { username }),
  content:
    form(emailPathFor(next), carried(account, next) + emailField(text('emailLabel')), text('addSubmit')) + logOut(text),
});

const changeView = (text: Text, { notice: { username }, account, next }: EmailPageView) => ({
  heading: text('changeHeading'),
  lede: text('changeLede', { email: username }),
  content:
    form(
      next === undefined ? EMAIL_PATH : emailPathFor(next),
      carried(account, next) +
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
  if (view.isSaved) return savedView(text, view.notice);
  return view.notice.needsEmail ? addView(text, view) : changeView(text, view);
};

export const renderEmailPage = async (view: EmailPageView): Promise<string> => {
  const { locale } = view.notice;
  const text = textFor(locale);
  return fillTemplate(await readCached(TEMPLATE_PATH), {
    lang: locale,
    title: text('title'),
    stylesheet: UI_APP_CSS_PATH,
    error: errorBlock(view.error === undefined ? undefined : emailText(locale, view.error)),
    ...viewOf(text, view),
  });
};
