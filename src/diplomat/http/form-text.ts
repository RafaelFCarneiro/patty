import type { Locale } from '../../models/locale.js';

export const RETRY_TEXT: Readonly<Record<Locale, { rateLimited: string; tryAgain: string }>> = {
  en: {
    rateLimited: 'Too many attempts. Wait a few minutes and try again.',
    tryAgain: 'Could not complete the request. Try again.',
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

export const BACK_TEXT: Readonly<Record<Locale, { back: string }>> = {
  en: { back: 'Back to the dashboards' },
  pt: { back: 'Voltar aos painéis' },
  es: { back: 'Volver a los paneles' },
};
