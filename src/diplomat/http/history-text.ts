import type { Locale } from '../../models/locale.js';

/**
 * Every word of the page that clears the change history (`/ui/access/history`), in each language the UI speaks; it
 * follows the signed-in person's language. `{name}` marks a value filled at render.
 */
export type HistoryText = {
  title: string;
  heading: string;
  lede: string;
  oneAction: string;
  manyActions: string;
  empty: string;
  warning: string;
  passwordLabel: string;
  passwordHint: string;
  submit: string;
  back: string;
  invalidPassword: string;
  rateLimited: string;
  tryAgain: string;
};

export type HistoryTextKey = keyof HistoryText;

const EN: HistoryText = {
  title: '{product} — change history',
  heading: 'Clear the change history',
  lede: 'The history lists what was added, edited and deleted in your records, when and by whom.',
  oneAction: '1 action will be removed, recorded on {since}.',
  manyActions: '{count} actions will be removed, recorded since {since}.',
  empty: 'There is no history to clear.',
  warning:
    'Your records stay as they are. The removed history cannot be brought back, although a backup made before this ' +
    'still has it. What is recorded after this page was opened stays.',
  passwordLabel: 'Your password',
  passwordHint: 'Asked again so that nothing running in a dashboard page can clear the history on its own.',
  submit: 'Clear the history',
  back: 'Back to the dashboards',
  invalidPassword: 'That password is not right. Nothing was removed.',
  rateLimited: 'Too many attempts. Wait a few minutes and try again.',
  tryAgain: 'Could not complete the request. Try again.',
};

const PT: HistoryText = {
  title: '{product} — histórico de alterações',
  heading: 'Apagar o histórico de alterações',
  lede: 'O histórico lista o que foi incluído, editado e excluído nos seus registros, quando e por quem.',
  oneAction: '1 ação será removida, registrada em {since}.',
  manyActions: '{count} ações serão removidas, registradas desde {since}.',
  empty: 'Não há histórico para apagar.',
  warning:
    'Seus registros ficam como estão. O histórico removido não pode ser recuperado, embora um backup feito antes ' +
    'ainda o contenha. O que for registrado depois que esta página foi aberta permanece.',
  passwordLabel: 'Sua senha',
  passwordHint: 'Pedida de novo para que nada em uma página de painel possa apagar o histórico sozinho.',
  submit: 'Apagar o histórico',
  back: 'Voltar aos painéis',
  invalidPassword: 'Essa senha não está certa. Nada foi removido.',
  rateLimited: 'Tentativas demais. Espere alguns minutos e tente de novo.',
  tryAgain: 'Não foi possível concluir o pedido. Tente de novo.',
};

const ES: HistoryText = {
  title: '{product} — historial de cambios',
  heading: 'Borrar el historial de cambios',
  lede: 'El historial muestra lo que se añadió, editó y borró en tus registros, cuándo y quién lo hizo.',
  oneAction: 'Se eliminará 1 acción, registrada el {since}.',
  manyActions: 'Se eliminarán {count} acciones, registradas desde el {since}.',
  empty: 'No hay historial que borrar.',
  warning:
    'Tus registros quedan como están. El historial eliminado no se puede recuperar, aunque una copia de seguridad ' +
    'anterior todavía lo tiene. Lo que se registre después de abrir esta página permanece.',
  passwordLabel: 'Tu contraseña',
  passwordHint: 'Se pide de nuevo para que nada en una página de panel pueda borrar el historial por sí solo.',
  submit: 'Borrar el historial',
  back: 'Volver a los paneles',
  invalidPassword: 'Esa contraseña no es correcta. No se eliminó nada.',
  rateLimited: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
  tryAgain: 'No se pudo completar la solicitud. Inténtalo de nuevo.',
};

export const HISTORY_TEXT: Readonly<Record<Locale, HistoryText>> = { en: EN, pt: PT, es: ES };

const PLACEHOLDER = /\{(\w+)\}/g;

/** The text for `key` in `locale`, its `{name}` placeholders filled; an unknown placeholder stays as written. */
export const historyText = (
  locale: Locale,
  key: HistoryTextKey,
  values: Readonly<Record<string, string | number>> = {},
): string =>
  HISTORY_TEXT[locale][key].replace(PLACEHOLDER, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder,
  );
