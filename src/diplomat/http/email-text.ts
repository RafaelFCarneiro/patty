import type { Locale } from '../../models/locale.js';

/**
 * Every word of the page that adds or changes the sign-in e-mail (`/ui/access/email`), in each language the UI speaks;
 * it follows the signed-in person's language. `{name}` marks a value filled at render.
 */
export type EmailText = {
  title: string;
  addHeading: string;
  addLede: string;
  addSubmit: string;
  changeHeading: string;
  changeLede: string;
  changeSubmit: string;
  emailLabel: string;
  newEmailLabel: string;
  passwordLabel: string;
  savedHeading: string;
  savedMessage: string;
  back: string;
  logOut: string;
  invalidEmail: string;
  emailTaken: string;
  invalidPassword: string;
  rateLimited: string;
  tryAgain: string;
};

export type EmailTextKey = keyof EmailText;

const EN: EmailText = {
  title: '{product} — e-mail',
  addHeading: 'Add your e-mail',
  addLede: 'From now on your e-mail replaces “{username}” when you sign in. {product} sends you no message.',
  addSubmit: 'Save and continue',
  changeHeading: 'Change your e-mail',
  changeLede: 'You sign in with {email}.',
  changeSubmit: 'Change e-mail',
  emailLabel: 'E-mail',
  newEmailLabel: 'New e-mail',
  passwordLabel: 'Your password',
  savedHeading: 'E-mail saved',
  savedMessage: 'Sign in with {email} from now on.',
  back: 'Back to the dashboards',
  logOut: 'Log out',
  invalidEmail: 'Enter a valid e-mail address.',
  emailTaken: 'That e-mail is already in use.',
  invalidPassword: 'That password is not right. Nothing was changed.',
  rateLimited: 'Too many attempts. Wait a few minutes and try again.',
  tryAgain: 'Could not complete the request. Try again.',
};

const PT: EmailText = {
  title: '{product} — e-mail',
  addHeading: 'Adicione seu e-mail',
  addLede: 'De agora em diante, seu e-mail substitui “{username}” para entrar. O {product} não envia mensagem alguma.',
  addSubmit: 'Salvar e continuar',
  changeHeading: 'Alterar seu e-mail',
  changeLede: 'Você entra com {email}.',
  changeSubmit: 'Alterar e-mail',
  emailLabel: 'E-mail',
  newEmailLabel: 'Novo e-mail',
  passwordLabel: 'Sua senha',
  savedHeading: 'E-mail salvo',
  savedMessage: 'De agora em diante, entre com {email}.',
  back: 'Voltar aos painéis',
  logOut: 'Sair',
  invalidEmail: 'Informe um endereço de e-mail válido.',
  emailTaken: 'Esse e-mail já está em uso.',
  invalidPassword: 'Essa senha não está certa. Nada foi alterado.',
  rateLimited: 'Tentativas demais. Espere alguns minutos e tente de novo.',
  tryAgain: 'Não foi possível concluir o pedido. Tente de novo.',
};

const ES: EmailText = {
  title: '{product} — correo electrónico',
  addHeading: 'Añade tu correo electrónico',
  addLede:
    'A partir de ahora, tu correo electrónico sustituye a “{username}” para iniciar sesión. {product} no envía ningún ' +
    'mensaje.',
  addSubmit: 'Guardar y continuar',
  changeHeading: 'Cambia tu correo electrónico',
  changeLede: 'Inicias sesión con {email}.',
  changeSubmit: 'Cambiar correo electrónico',
  emailLabel: 'Correo electrónico',
  newEmailLabel: 'Nuevo correo electrónico',
  passwordLabel: 'Tu contraseña',
  savedHeading: 'Correo electrónico guardado',
  savedMessage: 'A partir de ahora, inicia sesión con {email}.',
  back: 'Volver a los paneles',
  logOut: 'Cerrar sesión',
  invalidEmail: 'Introduce una dirección de correo electrónico válida.',
  emailTaken: 'Ese correo electrónico ya está en uso.',
  invalidPassword: 'Esa contraseña no es correcta. No se cambió nada.',
  rateLimited: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
  tryAgain: 'No se pudo completar la solicitud. Inténtalo de nuevo.',
};

export const EMAIL_TEXT: Readonly<Record<Locale, EmailText>> = { en: EN, pt: PT, es: ES };

const PLACEHOLDER = /\{(\w+)\}/g;

export const emailText = (locale: Locale, key: EmailTextKey, values: Readonly<Record<string, string>> = {}): string =>
  EMAIL_TEXT[locale][key].replace(PLACEHOLDER, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder,
  );
