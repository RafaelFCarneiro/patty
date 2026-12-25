import * as R from 'remeda';
import { DEFAULT_LANDING_PATH } from '../../models/auth/origin.js';
import type { Locale } from '../../models/locale.js';
import { PRODUCT_NAME } from '../../models/package.js';
import { escapeHtml, fillTemplate } from './auth-pages.js';
import { LOGOUT_PATH, UI_APP_CSS_PATH } from './auth-paths.js';
import { readCached, UI_ROOT } from './ui-files.js';

const SIGN_OUT_FAILED_TEMPLATE_PATH = `${UI_ROOT}/sign-out-failed.html`;

type SignOutText = { title: string; heading: string; message: string; retry: string; back: string };

/** Every word of the failed sign-out page, which follows the browser's language. */
export const SIGN_OUT_TEXT: Readonly<Record<Locale, SignOutText>> = {
  en: {
    title: `${PRODUCT_NAME} — sign out`,
    heading: 'Sign-out didn’t work',
    message: `You are still signed in to ${PRODUCT_NAME}.`,
    retry: 'Try again',
    back: 'Back to the dashboards',
  },
  pt: {
    title: `${PRODUCT_NAME} — sair`,
    heading: 'Não foi possível sair',
    message: `Sua sessão no ${PRODUCT_NAME} continua aberta.`,
    retry: 'Tentar de novo',
    back: 'Voltar aos painéis',
  },
  es: {
    title: `${PRODUCT_NAME} — cerrar sesión`,
    heading: 'No se pudo cerrar la sesión',
    message: `Tu sesión en ${PRODUCT_NAME} sigue abierta.`,
    retry: 'Intentar de nuevo',
    back: 'Volver a los paneles',
  },
};

export const renderSignOutFailedPage = async (locale: Locale): Promise<string> =>
  fillTemplate(await readCached(SIGN_OUT_FAILED_TEMPLATE_PATH), {
    lang: locale,
    stylesheet: UI_APP_CSS_PATH,
    action: LOGOUT_PATH,
    home: DEFAULT_LANDING_PATH,
    ...R.mapValues(SIGN_OUT_TEXT[locale], escapeHtml),
  });
