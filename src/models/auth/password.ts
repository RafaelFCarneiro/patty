import { z } from 'zod';
import { PRODUCT_NAME } from '../package.js';

export const PASSWORD_MIN_LENGTH = 12;
// Argon2 caps nothing, but an unbounded body is a CPU/memory lever for anyone who can reach /ui/login.
export const PASSWORD_MAX_LENGTH = 1024;

export const PasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `password must be at most ${PASSWORD_MAX_LENGTH} characters; choose a shorter one`);

/** Stored form of a login name — what makes the UNIQUE index case-insensitive. Every schema that accepts one
 *  normalizes through it, so a `LoginInput`/`ClaimOwnerInput` reaching a controller already holds it. */
export const normalizeUsername = (raw: string): string => raw.trim().normalize('NFKC').toLowerCase();

const EMAIL_MAX_LENGTH = 254;
export const EMAIL_EXAMPLE = 'name@example.com';
export const EMAIL_INVALID_MESSAGE = `Enter a valid e-mail address, in the format ${EMAIL_EXAMPLE}.`;
export const EMAIL_CHARACTERS_MESSAGE = `${PRODUCT_NAME} does not accept e-mail addresses with accents or other non-English characters yet. Use another one, in the format ${EMAIL_EXAMPLE}.`;

const NON_ASCII = /[^\p{ASCII}]/u;

// A browser's e-mail field rewrites an accented domain to punycode, while the sign-in field sends it as typed: saved
// that way, the person could never type it back.
const hasNoPunycodeLabel = (email: string): boolean =>
  !email
    .slice(email.lastIndexOf('@') + 1)
    .split('.')
    .some((label) => label.startsWith('xn--'));

export const hasAcceptedCharacters = (email: string): boolean => !NON_ASCII.test(email) && hasNoPunycodeLabel(email);

/** The login name a new or changed login takes. Looking an existing person up only normalizes: a login made before
 *  e-mails holds a username. */
export const EmailSchema = z
  .string()
  .transform(normalizeUsername)
  .pipe(
    z
      .string()
      .refine(hasAcceptedCharacters, EMAIL_CHARACTERS_MESSAGE)
      .pipe(z.string().max(EMAIL_MAX_LENGTH, EMAIL_INVALID_MESSAGE))
      .pipe(z.email(EMAIL_INVALID_MESSAGE)),
  );

/** `username` is already normalized (`normalizeUsername`) — the schemas that produce these inputs do it. */
export type LoginInput = { username: string; password: string };
export type ClaimOwnerLocallyInput = { username: string; password: string };
export type ClaimOwnerInput = ClaimOwnerLocallyInput & { code: string };

/** `username` absent means the owner. */
export type ResetPasswordInput = { username?: string; password: string };

export type PasswordReset = { username: string; sessionsEnded: number; tokensRevoked: number };
