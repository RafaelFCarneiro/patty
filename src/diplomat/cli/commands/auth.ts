import type { ParseArgsConfig } from 'node:util';
import type { ZodType } from 'zod';
import { formatAppError, type AppError } from '../../../common/errors.js';
import { claimOwnerLocally, claimRaceWinnerOf, ownerClaimPlan } from '../../../controllers/auth/owner.js';
import { findResetTarget, resetPassword } from '../../../controllers/auth/password.js';
import type { PasswordReset } from '../../../models/auth/password.js';
import { NPX_COMMAND } from '../../../models/package.js';
import {
  AUTH_POSITIONALS,
  AuthSubcommand,
  ClaimOptionsSchema,
  EMAIL_REQUIRED_MESSAGES,
  PASSWORD_STDIN_FLAG,
  ResetOptionsSchema,
  USERNAME_FLAG,
  type ClaimOptions,
  type ResetOptions,
} from '../../../wire/in/cli.js';
import {
  EXIT_FAILURE,
  EXIT_OK,
  exitCodeOf,
  exitCodeOfPrompt,
  fail,
  failed,
  parseFlags,
  withShell,
  type CliIo,
  type ParsedFlags,
} from '../io.js';
import { CLI_MESSAGES, usersCommand } from '../messages.js';
import { collectNewCredentials, collectNewPassword, type PromptIo } from '../prompt.js';

export const AUTH_HELP = `
Usage: ${NPX_COMMAND} auth <command>

Commands:
  setup            Choose the owner's e-mail and password (once; claims the existing owner, never creates a user)
  reset-password   Choose a new password and end every session and access token of that user

Options:
  --${USERNAME_FLAG} <e-mail>  (setup) the owner's e-mail — required with --${PASSWORD_STDIN_FLAG}
  --user <e-mail>      (reset-password) whose password, by e-mail (or username, if they have not added one);
                       default: the owner
  --${PASSWORD_STDIN_FLAG}   read the password from stdin instead of asking (scripted installs; stdin must not be a terminal)
`.trimStart();

const withPromptIo = async <T>(
  io: CliIo,
  options: { passwordStdin: boolean },
  work: (promptIo: PromptIo) => Promise<T>,
): Promise<T> => {
  const terminal = options.passwordStdin ? null : io.openTerminal();
  try {
    return await work({ terminal, readPasswordFromStdin: io.readPasswordFromStdin });
  } finally {
    terminal?.close();
  }
};

const reissueHint = (username: string): string =>
  `Run ${usersCommand('reissue', username)}: they choose a password with the new invite. If they are disabled, run ${usersCommand('enable', username)} first.`;

const refusalHint = (error: AppError): string | null => {
  if (error.code === 'username_taken') return 'Use another e-mail.';
  if (error.code === 'unknown_user') return CLI_MESSAGES.findUser;
  return error.code === 'password_not_set' ? reissueHint(error.username) : null;
};

const refused = (io: CliIo, error: AppError): number =>
  failed(io, [formatAppError(error), refusalHint(error)].filter(Boolean).join(' '));

export const ensureOwnerClaimed = (io: CliIo, options: ClaimOptions): Promise<number> =>
  withShell(
    io,
    async (shell) => {
      const plan = await ownerClaimPlan(shell.deps);
      if (plan.kind === 'skip') {
        io.out(CLI_MESSAGES.alreadyClaimed(plan.username));
        return EXIT_OK;
      }

      const credentials = await withPromptIo(io, options, (promptIo) => collectNewCredentials(promptIo, options));
      if (credentials.isErr()) return exitCodeOfPrompt(io, credentials.error);

      const claimed = await shell.run(() => claimOwnerLocally(shell.deps, credentials.value));
      if (claimed.isOk()) {
        io.out(CLI_MESSAGES.ownerClaimed(claimed.value.username));
        return EXIT_OK;
      }
      const winner = await claimRaceWinnerOf(shell.deps, claimed.error);
      if (winner) {
        io.out(CLI_MESSAGES.alreadyClaimed(winner.username));
        return EXIT_OK;
      }
      return refused(io, claimed.error);
    },
    EXIT_FAILURE,
  );

const reportReset = (io: CliIo, reset: PasswordReset): void => {
  io.out(CLI_MESSAGES.passwordReset(reset));
  io.out(CLI_MESSAGES.sessionsEnded(reset.sessionsEnded));
  io.out(CLI_MESSAGES.tokensRevoked(reset.tokensRevoked));
};

const resetUserPassword = (io: CliIo, options: ResetOptions): Promise<number> =>
  withShell(
    io,
    async (shell) => {
      const target = await findResetTarget(shell.deps, options.user);
      if (target.isErr()) return refused(io, target.error);

      const password = await withPromptIo(io, options, (promptIo) => {
        promptIo.terminal?.tell(CLI_MESSAGES.resetting(target.value.username));
        return collectNewPassword(promptIo, options);
      });
      if (password.isErr()) return exitCodeOfPrompt(io, password.error);

      const reset = await shell.run(() =>
        resetPassword(shell.deps, { userId: target.value.id, password: password.value }),
      );
      if (reset.isErr()) return refused(io, reset.error);
      reportReset(io, reset.value);
      return EXIT_OK;
    },
    EXIT_FAILURE,
  );

const CLAIM_FLAGS = { [PASSWORD_STDIN_FLAG]: { type: 'boolean' }, [USERNAME_FLAG]: { type: 'string' } } as const;
const RESET_FLAGS = { [PASSWORD_STDIN_FLAG]: { type: 'boolean' }, user: { type: 'string' } } as const;

const LOOKS_LIKE_FLAG = /^--(?!.*@)/;
const isMissingValue = (args: readonly string[], flag: string): boolean =>
  args.some((arg, index) => arg === `--${flag}` && LOOKS_LIKE_FLAG.test(args[index + 1] ?? '--'));

export const parseClaimFlags = <T>(
  args: readonly string[],
  flags: ParseArgsConfig['options'],
  schema: ZodType<T, unknown>,
  maxPositionals: number,
): ParsedFlags<T> =>
  isMissingValue(args, USERNAME_FLAG)
    ? { error: EMAIL_REQUIRED_MESSAGES.flag }
    : parseFlags(args, flags, schema, maxPositionals);

export const parseClaimArgs = (args: readonly string[], maxPositionals: number) =>
  parseClaimFlags(args, CLAIM_FLAGS, ClaimOptionsSchema, maxPositionals);

const setupFromArgs = async (args: readonly string[], io: CliIo): Promise<number> => {
  const parsed = parseClaimArgs(args, AUTH_POSITIONALS);
  if ('error' in parsed) return exitCodeOf(fail(io, parsed.error));
  return ensureOwnerClaimed(io, parsed.options);
};

const resetFromArgs = async (args: readonly string[], io: CliIo): Promise<number> => {
  const parsed = parseFlags(args, RESET_FLAGS, ResetOptionsSchema, AUTH_POSITIONALS);
  if ('error' in parsed) return exitCodeOf(fail(io, parsed.error));
  return resetUserPassword(io, parsed.options);
};

export const runAuthCommand = async (args: readonly string[], io: CliIo): Promise<number> => {
  const [name, ...rest] = args;
  if (name === undefined) {
    io.out(AUTH_HELP);
    return EXIT_OK;
  }
  const subcommand = AuthSubcommand.safeParse(name);
  if (!subcommand.success) {
    io.err(CLI_MESSAGES.failure(`unknown auth command "${name}"`));
    io.err(AUTH_HELP);
    return EXIT_FAILURE;
  }

  return subcommand.data === AuthSubcommand.enum.setup ? setupFromArgs(rest, io) : resetFromArgs(rest, io);
};
