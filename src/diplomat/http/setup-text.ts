import { RETRY_TEXT } from './form-text.js';
import { EMAIL_REFUSALS } from './email-text.js';
import { fillText } from './fill-text.js';
import type { Locale } from '../../models/locale.js';

/**
 * Every word of the owner-setup page (`/ui/setup`), in each language the UI speaks. The page is served before anyone
 * has a login, so it follows the browser's language, not the instance's. `{name}` marks a value filled at render.
 */
export type SetupText = {
  title: string;
  heading: string;
  ledeTyped: string;
  ledeOpened: string;
  codeLabel: string;
  usernameLabel: string;
  passwordLabel: string;
  passwordConfirmLabel: string;
  passwordHint: string;
  submit: string;
  submitAndConnect: string;
  connectLegend: string;
  connectFacts: string;
  approveLabel: string;
  accessLegend: string;
  accessRead: string;
  accessWrite: string;
  durationLegend: string;
  durationSession: string;
  durationSessionUnnamed: string;
  unknownClient: string;
  duration24h: string;
  duration7d: string;
  duration30d: string;
  connectWarning: string;
  doneHeading: string;
  doneConnected: string;
  closeTab: string;
  invalidSetupCode: string;
  newerPage: string;
  setupUnavailable: string;
  usernameTaken: string;
  usernameInvalid: string;
  emailCharacters: string;
  emailTooLong: string;
  passwordTooShort: string;
  passwordTooLong: string;
  passwordsDiffer: string;
  invalidGrant: string;
  rateLimited: string;
  tryAgain: string;
};

export type SetupTextKey = keyof SetupText;

const EN: SetupText = {
  title: '{product} — set up',
  heading: 'Set up {product}',
  ledeTyped:
    'Enter the one-time setup code from the {product} log, then choose your login, or run {command} in a terminal.',
  ledeOpened: 'Enter your e-mail and choose a password for {product}.',
  codeLabel: 'Setup code',
  usernameLabel: 'E-mail',
  passwordLabel: 'Password',
  passwordConfirmLabel: 'Password again',
  passwordHint: 'At least {min} characters. There are no other rules — a long passphrase is best.',
  submit: 'Create login',
  submitAndConnect: 'Create login and connect',
  connectLegend: 'Connect {client} (code {code})',
  connectFacts: 'Profile {profile}, asked at {requestedAt}.',
  approveLabel: 'Sign {client} in with this login',
  accessLegend: 'Access',
  accessRead: 'Read only — list and query, never change anything',
  accessWrite: 'Read and write — can also record, edit and delete',
  durationLegend: 'Stay signed in for',
  durationSession: 'This {client} session only',
  durationSessionUnnamed: 'This session only',
  unknownClient: 'An MCP client',
  duration24h: '24 hours',
  duration7d: '7 days',
  duration30d: '30 days',
  connectWarning: 'Only connect it if you just asked Claude on this computer about your money.',
  doneHeading: 'Your login is ready',
  doneConnected: 'Your Claude session is connected too. Go back to Claude and ask again.',
  closeTab: 'You can close this tab.',
  invalidSetupCode: 'That setup code is not valid or has expired. Restart {product} to get a new one.',
  newerPage: 'A newer setup page was opened; use that tab, or ask Claude again for a new one.',
  setupUnavailable: 'Setup has already been completed. Log in instead.',
  usernameTaken: EMAIL_REFUSALS.en.emailTaken,
  usernameInvalid: EMAIL_REFUSALS.en.invalidEmail,
  emailCharacters: EMAIL_REFUSALS.en.emailCharacters,
  emailTooLong: EMAIL_REFUSALS.en.emailTooLong,
  passwordTooShort: 'The password needs at least {min} characters.',
  passwordTooLong: 'The password can have at most {max} characters. Choose a shorter one.',
  passwordsDiffer: 'The two passwords are not the same.',
  invalidGrant: 'This sign-in request has expired or was already answered. Your login can still be created.',
  ...RETRY_TEXT.en,
};

const PT: SetupText = {
  title: '{product} — configuração',
  heading: 'Configurar o {product}',
  ledeTyped:
    'Digite o código de configuração de uso único do log do {product} e escolha seu login, ou execute {command} ' +
    'em um terminal.',
  ledeOpened: 'Informe seu e-mail e escolha uma senha para o {product}.',
  codeLabel: 'Código de configuração',
  usernameLabel: 'E-mail',
  passwordLabel: 'Senha',
  passwordConfirmLabel: 'Senha de novo',
  passwordHint: 'Pelo menos {min} caracteres. Não há outras regras — uma frase longa é o melhor.',
  submit: 'Criar login',
  submitAndConnect: 'Criar login e conectar',
  connectLegend: 'Conectar {client} (código {code})',
  connectFacts: 'Perfil {profile}, pedido às {requestedAt}.',
  approveLabel: 'Conectar {client} com este login',
  accessLegend: 'Acesso',
  accessRead: 'Somente leitura — listar e consultar, nunca alterar nada',
  accessWrite: 'Leitura e escrita — também pode registrar, editar e excluir',
  durationLegend: 'Manter conectado por',
  durationSession: 'Só esta sessão do {client}',
  durationSessionUnnamed: 'Só esta sessão',
  unknownClient: 'Um cliente MCP',
  duration24h: '24 horas',
  duration7d: '7 dias',
  duration30d: '30 dias',
  connectWarning: 'Só conecte se você acabou de perguntar ao Claude neste computador sobre o seu dinheiro.',
  doneHeading: 'Seu login está pronto',
  doneConnected: 'Sua sessão do Claude também está conectada. Volte ao Claude e pergunte de novo.',
  closeTab: 'Você pode fechar esta aba.',
  invalidSetupCode: 'Esse código de configuração não é válido ou expirou. Reinicie o {product} para obter um novo.',
  newerPage: 'Uma página de configuração mais nova foi aberta; use aquela aba, ou peça de novo ao Claude.',
  setupUnavailable: 'A configuração já foi concluída. Faça login.',
  usernameTaken: EMAIL_REFUSALS.pt.emailTaken,
  usernameInvalid: EMAIL_REFUSALS.pt.invalidEmail,
  emailCharacters: EMAIL_REFUSALS.pt.emailCharacters,
  emailTooLong: EMAIL_REFUSALS.pt.emailTooLong,
  passwordTooShort: 'A senha precisa de pelo menos {min} caracteres.',
  passwordTooLong: 'A senha pode ter no máximo {max} caracteres. Escolha uma mais curta.',
  passwordsDiffer: 'As duas senhas não são iguais.',
  invalidGrant: 'Este pedido de conexão expirou ou já foi respondido. Seu login ainda pode ser criado.',
  ...RETRY_TEXT.pt,
};

const ES: SetupText = {
  title: '{product} — configuración',
  heading: 'Configurar {product}',
  ledeTyped:
    'Introduce el código de configuración de un solo uso del registro de {product} y elige tu acceso, o ejecuta ' +
    '{command} en una terminal.',
  ledeOpened: 'Introduce tu correo electrónico y elige una contraseña para {product}.',
  codeLabel: 'Código de configuración',
  usernameLabel: 'Correo electrónico',
  passwordLabel: 'Contraseña',
  passwordConfirmLabel: 'Contraseña otra vez',
  passwordHint: 'Al menos {min} caracteres. No hay otras reglas: una frase larga es lo mejor.',
  submit: 'Crear acceso',
  submitAndConnect: 'Crear acceso y conectar',
  connectLegend: 'Conectar {client} (código {code})',
  connectFacts: 'Perfil {profile}, pedido a las {requestedAt}.',
  approveLabel: 'Conectar {client} con este acceso',
  accessLegend: 'Acceso',
  accessRead: 'Solo lectura: listar y consultar, nunca cambiar nada',
  accessWrite: 'Lectura y escritura: también puede registrar, editar y borrar',
  durationLegend: 'Mantener la sesión durante',
  durationSession: 'Solo esta sesión de {client}',
  durationSessionUnnamed: 'Solo esta sesión',
  unknownClient: 'Un cliente MCP',
  duration24h: '24 horas',
  duration7d: '7 días',
  duration30d: '30 días',
  connectWarning: 'Conéctalo solo si acabas de preguntarle a Claude en este ordenador por tu dinero.',
  doneHeading: 'Tu acceso está listo',
  doneConnected: 'Tu sesión de Claude también está conectada. Vuelve a Claude y pregunta otra vez.',
  closeTab: 'Puedes cerrar esta pestaña.',
  invalidSetupCode:
    'Ese código de configuración no es válido o ha caducado. Reinicia {product} para obtener uno nuevo.',
  newerPage: 'Se abrió una página de configuración más reciente; usa esa pestaña, o pide a Claude otra nueva.',
  setupUnavailable: 'La configuración ya se completó. Inicia sesión.',
  usernameTaken: EMAIL_REFUSALS.es.emailTaken,
  usernameInvalid: EMAIL_REFUSALS.es.invalidEmail,
  emailCharacters: EMAIL_REFUSALS.es.emailCharacters,
  emailTooLong: EMAIL_REFUSALS.es.emailTooLong,
  passwordTooShort: 'La contraseña necesita al menos {min} caracteres.',
  passwordTooLong: 'La contraseña puede tener como máximo {max} caracteres. Elige una más corta.',
  passwordsDiffer: 'Las dos contraseñas no son iguales.',
  invalidGrant: 'Esta solicitud de conexión caducó o ya fue respondida. Tu acceso aún se puede crear.',
  ...RETRY_TEXT.es,
};

export const SETUP_TEXT: Readonly<Record<Locale, SetupText>> = { en: EN, pt: PT, es: ES };

/** The text for `key` in `locale`, its `{name}` placeholders filled; an unknown placeholder stays as written. */
export const setupText = (
  locale: Locale,
  key: SetupTextKey,
  values: Readonly<Record<string, string | number>> = {},
): string => fillText(SETUP_TEXT[locale][key], values);
