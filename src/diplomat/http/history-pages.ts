import type { HistoryExtent } from '../../models/history.js';
import type { Locale } from '../../models/locale.js';
import { PRODUCT_NAME } from '../../models/package.js';
import { errorBlock, escapeHtml, fillTemplate } from './auth-pages.js';
import { HISTORY_CLEARING_PATH, UI_APP_CSS_PATH, UI_ROOT_PATH } from './auth-paths.js';
import { historyText, type HistoryTextKey } from './history-text.js';
import { readCached, UI_ROOT } from './ui-files.js';

const TEMPLATE_PATH = `${UI_ROOT}/history.html`;

type Text = (key: HistoryTextKey, values?: Readonly<Record<string, string | number>>) => string;

const SINCE_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'long' };

const textFor =
  (locale: Locale): Text =>
  (key, values = {}) =>
    escapeHtml(historyText(locale, key, { product: PRODUCT_NAME, ...values }));

const announcement = (text: Text, locale: Locale, extent: HistoryExtent): string =>
  text(extent.count === 1 ? 'oneAction' : 'manyActions', {
    count: extent.count,
    since: new Date(extent.since).toLocaleDateString(locale, SINCE_FORMAT),
  });

const clearForm = (text: Text, account: string, { lastChangeId }: HistoryExtent): string =>
  `<p class="auth-hint">${text('warning')}</p>` +
  `<form class="auth-form" method="post" action="${HISTORY_CLEARING_PATH}">` +
  `<input type="hidden" name="account" value="${escapeHtml(account)}" />` +
  `<input type="hidden" name="upTo" value="${escapeHtml(String(lastChangeId))}" />` +
  `<label>${text('passwordLabel')}<input name="password" type="password" autocomplete="current-password" required /></label>` +
  `<p class="auth-hint">${text('passwordHint')}</p>` +
  `<button type="submit">${text('submit')}</button></form>`;

export type HistoryPageView = { locale: Locale; account: string; extent: HistoryExtent | null; error?: HistoryTextKey };

export const renderHistoryClearingPage = async ({
  locale,
  account,
  extent,
  error,
}: HistoryPageView): Promise<string> => {
  const text = textFor(locale);
  return fillTemplate(await readCached(TEMPLATE_PATH), {
    lang: locale,
    stylesheet: UI_APP_CSS_PATH,
    dashboards: UI_ROOT_PATH,
    title: text('title'),
    heading: text('heading'),
    lede: text('lede'),
    back: text('back'),
    error: errorBlock(error === undefined ? undefined : historyText(locale, error)),
    summary: extent ? announcement(text, locale, extent) : text('empty'),
    form: extent ? clearForm(text, account, extent) : '',
  });
};
