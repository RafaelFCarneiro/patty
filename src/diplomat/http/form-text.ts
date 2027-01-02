import { AUTH_MESSAGES } from '../../models/auth/message.js';
import { PASSWORD_MAX_LENGTH } from '../../models/auth/password.js';
import type { Locale } from '../../models/locale.js';

export const RETRY_TEXT: Readonly<Record<Locale, { rateLimited: string; tryAgain: string }>> = {
  en: {
    rateLimited: AUTH_MESSAGES.rateLimited,
    tryAgain: AUTH_MESSAGES.tryAgain,
  },
  pt: {
    rateLimited: 'Tentativas demais. Espere alguns minutos e tente de novo.',
    tryAgain: 'Não foi possível concluir o pedido. Tente de novo.',
  },
  es: {
    rateLimited: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
    tryAgain: 'No se pudo completar la solicitud. Inténtalo de nuevo.',
  },
};

export const PASSWORD_TEXT: Readonly<Record<Locale, { passwordTooLong: string }>> = {
  en: { passwordTooLong: AUTH_MESSAGES.passwordTooLong },
  pt: {
    passwordTooLong: `Essa senha é longa demais: uma senha tem no máximo ${PASSWORD_MAX_LENGTH} caracteres. Digite sua senha de novo.`,
  },
  es: {
    passwordTooLong: `Esa contraseña es demasiado larga: una contraseña tiene como máximo ${PASSWORD_MAX_LENGTH} caracteres. Introduce tu contraseña de nuevo.`,
  },
};

export const BACK_TEXT: Readonly<Record<Locale, { back: string }>> = {
  en: { back: 'Back to the dashboards' },
  pt: { back: 'Voltar aos painéis' },
  es: { back: 'Volver a los paneles' },
};
