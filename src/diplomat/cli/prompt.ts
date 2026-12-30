import { err, errAsync, ok, safeTry, type Result, type ResultAsync } from 'neverthrow';
import type { ZodType } from 'zod';
import { PASSWORD_STDIN_FLAG } from '../../wire/in/cli.js';
import { isExportConfirmation } from '../../logic/auth/key-export.js';
import { KEY_EXPORT_CONFIRMATION_ANSWER, type AdminCredentials } from '../../models/auth/key-export.js';
import { normalizeUsername, PasswordSchema, EmailSchema } from '../../models/auth/password.js';
import { EMAIL_REQUIRED_MESSAGE } from './messages.js';
import { invalidAnswer, PromptFailureCode, type InvalidAnswer, type PromptEnded, type Terminal } from './terminal.js';

export const MAX_PROMPT_ATTEMPTS = 3;

export const PROMPT_MESSAGES = {
  email: 'E-mail: ',
  existingLogin: 'E-mail (or username): ',
  password: 'Password: ',
  confirmation: 'Confirm password: ',
  exportConfirmation: `Write the key file? Type ${KEY_EXPORT_CONFIRMATION_ANSWER} to confirm: `,
  passwordsDiffer: 'The two passwords differ.',
  invalidAnswer: 'That is not valid.',
  usernameNeedsEmail: '--username needs an e-mail: a new login signs in with one.',
  usernameRequiredWithStdin: `--${PASSWORD_STDIN_FLAG} needs --username <e-mail>: stdin carries only the password.`,
  noTerminal:
    'There is no terminal to ask for a password. Run this command in a terminal, or pipe the password in on ' +
    `stdin with --${PASSWORD_STDIN_FLAG} (choosing the owner's login also needs --username <e-mail>).`,
} as const;

export type PromptIo = {
  terminal: Terminal | null;
  readPasswordFromStdin: () => Promise<string>;
};

export type NewCredentialsOptions = { passwordStdin: boolean; username?: string };

/** A decoded answer, or why it is not valid. */
type Answer<T> = Result<T, InvalidAnswer>;

/** Why asking failed: an answer that is not valid (its message), or the prompt ended before one came. */
export type PromptFailure = InvalidAnswer | PromptEnded;
export const isPromptEnded = (failure: PromptFailure): failure is PromptEnded =>
  failure.code === PromptFailureCode.enum.prompt_ended;

type Asked<T> = ResultAsync<T, PromptFailure>;

const decode =
  <T>(schema: ZodType<T, string>) =>
  (raw: string): Answer<T> => {
    const parsed = schema.safeParse(raw);
    return parsed.success
      ? ok(parsed.data)
      : err(invalidAnswer(parsed.error.issues[0]?.message ?? PROMPT_MESSAGES.invalidAnswer));
  };

const checkedEmail = decode(EmailSchema);
const decodeEmail = (raw: string): Answer<string> =>
  checkedEmail(raw).mapErr(() => invalidAnswer(EMAIL_REQUIRED_MESSAGE));
const decodePassword = decode(PasswordSchema);

/** An invalid answer is asked again (and told why) until the attempts run out; an ended prompt is never retried. */
const withRetries = <T>(terminal: Terminal, attempt: () => Asked<T>, attemptsLeft = MAX_PROMPT_ATTEMPTS): Asked<T> =>
  attempt().orElse((failure) => {
    if (isPromptEnded(failure) || attemptsLeft <= 1) return errAsync(failure);
    terminal.tell(failure.message);
    return withRetries(terminal, attempt, attemptsLeft - 1);
  });

const askEmail = (terminal: Terminal): Asked<string> =>
  withRetries(terminal, () => terminal.ask(PROMPT_MESSAGES.email).andThen(decodeEmail));

/** An existing administrator's login. Neither answer is format-checked, so a refusal costs and says the same whatever
 *  was typed (a stored login name may be a username from before e-mails); the password is never echoed. */
export const askAdminCredentials = (terminal: Terminal): Asked<AdminCredentials> =>
  safeTry(async function* () {
    const username = yield* terminal.ask(PROMPT_MESSAGES.existingLogin).map(normalizeUsername);
    const password = yield* terminal.askSecret(PROMPT_MESSAGES.password);
    return ok({ username, password });
  });

/** Whether the person typed the one confirming answer; anything else is a no. */
export const askExportConfirmation = (terminal: Terminal): Asked<boolean> =>
  terminal.ask(PROMPT_MESSAGES.exportConfirmation).map(isExportConfirmation);

const askNewPassword = (terminal: Terminal): Asked<string> =>
  withRetries(terminal, () =>
    safeTry(async function* () {
      const password = yield* terminal.askSecret(PROMPT_MESSAGES.password).andThen(decodePassword);
      const confirmation = yield* terminal.askSecret(PROMPT_MESSAGES.confirmation);
      return confirmation === password ? ok(password) : err(invalidAnswer(PROMPT_MESSAGES.passwordsDiffer));
    }),
  );

const piped = async (io: PromptIo): Promise<Result<string, PromptFailure>> =>
  decodePassword(await io.readPasswordFromStdin());

const canAskPassword = (io: PromptIo, options: Pick<NewCredentialsOptions, 'passwordStdin'>): boolean =>
  options.passwordStdin || io.terminal !== null;

/** Never hangs: with no pipe and no terminal it fails with instructions. */
export const collectNewPassword = async (
  io: PromptIo,
  options: Pick<NewCredentialsOptions, 'passwordStdin'>,
): Promise<Result<string, PromptFailure>> => {
  if (options.passwordStdin) return piped(io);
  return io.terminal ? askNewPassword(io.terminal) : err(invalidAnswer(PROMPT_MESSAGES.noTerminal));
};

const namedEmail = (username: string): Answer<string> =>
  decodeEmail(username).mapErr(() => invalidAnswer(PROMPT_MESSAGES.usernameNeedsEmail));

const collectEmail = async (io: PromptIo, options: NewCredentialsOptions): Promise<Result<string, PromptFailure>> => {
  if (options.username !== undefined) return namedEmail(options.username);
  return io.terminal ? askEmail(io.terminal) : err(invalidAnswer(PROMPT_MESSAGES.noTerminal));
};

/** With `--password-stdin` stdin is only the password, so the e-mail must come from `--username`. */
export const collectNewCredentials = async (
  io: PromptIo,
  options: NewCredentialsOptions,
): Promise<Result<{ username: string; password: string }, PromptFailure>> => {
  if (options.passwordStdin && options.username === undefined)
    return err(invalidAnswer(PROMPT_MESSAGES.usernameRequiredWithStdin));
  if (!canAskPassword(io, options)) return err(invalidAnswer(PROMPT_MESSAGES.noTerminal));

  const username = await collectEmail(io, options);
  if (username.isErr()) return err(username.error);

  const password = await collectNewPassword(io, options);
  return password.map((value) => ({ username: username.value, password: value }));
};
