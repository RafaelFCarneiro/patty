import { BACK_TEXT, PASSWORD_TEXT, RETRY_TEXT } from './form-text.js';
import { fillText } from './fill-text.js';
import { AUTH_MESSAGES } from '../../models/auth/message.js';
import {
  EMAIL_CHARACTERS_MESSAGE,
  EMAIL_EXAMPLE,
  EMAIL_INVALID_MESSAGE,
  EMAIL_MAX_LENGTH,
  EMAIL_TOO_LONG_MESSAGE,
} from '../../models/auth/password.js';
import type { Locale } from '../../models/locale.js';
import { PRODUCT_NAME } from '../../models/package.js';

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
  anotherAccount: string;
  alreadySaved: string;
  invalidEmail: string;
  emailCharacters: string;
  emailTooLong: string;
  emailTaken: string;
  invalidPassword: string;
  passwordTooLong: string;
  rateLimited: string;
  tryAgain: string;
};

export type EmailTextKey = keyof EmailText;

export const EMAIL_REFUSALS: Readonly<
  Record<Locale, Pick<EmailText, 'invalidEmail' | 'emailCharacters' | 'emailTooLong' | 'emailTaken'>>
> = {
  en: {
    invalidEmail: EMAIL_INVALID_MESSAGE,
    emailCharacters: EMAIL_CHARACTERS_MESSAGE,
    emailTooLong: EMAIL_TOO_LONG_MESSAGE,
    emailTaken: `${AUTH_MESSAGES.usernameTaken} Use another one.`,
  },
  pt: {
    invalidEmail: `Informe um endereço de e-mail válido, no formato ${EMAIL_EXAMPLE}.`,
    emailCharacters: `O ${PRODUCT_NAME} ainda não aceita e-mails com acentos, outros caracteres fora do inglês, símbolos como # e / ou uma parte do domínio que comece com xn--. Use outro, no formato ${EMAIL_EXAMPLE}.`,
    emailTooLong: `Esse endereço de e-mail é longo demais: um endereço tem no máximo ${EMAIL_MAX_LENGTH} caracteres. Use um mais curto.`,
    emailTaken: 'Esse e-mail já está em uso. Use outro.',
  },
  es: {
    invalidEmail: `Introduce una dirección de correo electrónico válida, con el formato ${EMAIL_EXAMPLE}.`,
    emailCharacters: `${PRODUCT_NAME} todavía no acepta correos electrónicos con acentos, otros caracteres fuera del inglés, símbolos como # y / o una parte del dominio que empiece por xn--. Usa otro, con el formato ${EMAIL_EXAMPLE}.`,
    emailTooLong: `Esa dirección de correo electrónico es demasiado larga: una dirección tiene como máximo ${EMAIL_MAX_LENGTH} caracteres. Usa una más corta.`,
    emailTaken: 'Ese correo electrónico ya está en uso. Usa otro.',
  },
};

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
  ...BACK_TEXT.en,
  logOut: 'Log out',
  ...EMAIL_REFUSALS.en,
  invalidPassword: 'That password is not right. Nothing was changed. Enter the password you sign in with.',
  ...PASSWORD_TEXT.en,
  ...RETRY_TEXT.en,
  anotherAccount:
    'That page was opened by another account. Nothing was changed; this one is for the account signed in now.',
  alreadySaved: 'Your e-mail was already saved. To change it, enter your password too.',
};

const PT: EmailText = {
  title: '{product} — e-mail',
  addHeading: 'Adicione seu e-mail',
  addLede:
    'De agora em diante, seu e-mail substitui “{username}” para entrar. ' + 'O {product} não envia mensagem alguma.',
  addSubmit: 'Salvar e continuar',
  changeHeading: 'Alterar seu e-mail',
  changeLede: 'Você entra com {email}.',
  changeSubmit: 'Alterar e-mail',
  emailLabel: 'E-mail',
  newEmailLabel: 'Novo e-mail',
  passwordLabel: 'Sua senha',
  savedHeading: 'E-mail salvo',
  savedMessage: 'De agora em diante, entre com {email}.',
  ...BACK_TEXT.pt,
  logOut: 'Sair',
  ...EMAIL_REFUSALS.pt,
  invalidPassword: 'Essa senha não está certa. Nada foi alterado. Informe a senha que você usa para entrar.',
  ...PASSWORD_TEXT.pt,
  ...RETRY_TEXT.pt,
  anotherAccount: 'Essa página foi aberta por outra conta. Nada foi alterado; esta é da conta conectada agora.',
  alreadySaved: 'Seu e-mail já foi salvo. Para alterá-lo, informe também sua senha.',
};

const ES: EmailText = {
  title: '{product} — correo electrónico',
  addHeading: 'Añade tu correo electrónico',
  addLede:
    'A partir de ahora, tu correo electrónico sustituye a “{username}” para iniciar sesión. ' +
    '{product} no envía ningún mensaje.',
  addSubmit: 'Guardar y continuar',
  changeHeading: 'Cambia tu correo electrónico',
  changeLede: 'Inicias sesión con {email}.',
  changeSubmit: 'Cambiar correo electrónico',
  emailLabel: 'Correo electrónico',
  newEmailLabel: 'Nuevo correo electrónico',
  passwordLabel: 'Tu contraseña',
  savedHeading: 'Correo electrónico guardado',
  savedMessage: 'A partir de ahora, inicia sesión con {email}.',
  ...BACK_TEXT.es,
  logOut: 'Cerrar sesión',
  ...EMAIL_REFUSALS.es,
  invalidPassword:
    'Esa contraseña no es correcta. No se cambió nada. Introduce la contraseña con la que inicias sesión.',
  ...PASSWORD_TEXT.es,
  ...RETRY_TEXT.es,
  anotherAccount: 'Esa página se abrió con otra cuenta. No se cambió nada; esta es de la cuenta conectada ahora.',
  alreadySaved: 'Tu correo electrónico ya estaba guardado. Para cambiarlo, introduce también tu contraseña.',
};

export const EMAIL_TEXT: Readonly<Record<Locale, EmailText>> = { en: EN, pt: PT, es: ES };

export const emailText = (locale: Locale, key: EmailTextKey, values: Readonly<Record<string, string>> = {}): string =>
  fillText(EMAIL_TEXT[locale][key], values);
