import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { LoginDuration } from '../../models/auth/grant.js';
import { UserRole } from '../../models/auth/owner.js';
import { EMAIL_EXAMPLE, EMAIL_INVALID_MESSAGE, EmailSchema, normalizeUsername } from '../../models/auth/password.js';
import { DEFAULT_PROFILE, ProfileSchema } from '../../models/auth/sign-in.js';
import { TokenAccess } from '../../models/auth/token.js';
import { DemoCountry } from '../../models/demo/core.js';
import { NPX_COMMAND } from '../../models/package.js';
import { isHttpsPublicOrigin, TcpPort } from '../../models/proxy-listener.js';
import { DEFAULT_SERVICE_PROXY_PORT, PUBLIC_URL_FLAG } from '../../models/service.js';

/** The CLI's argv grammar: the commands, their subcommands, their flags and how many positionals each takes. */
export const PASSWORD_STDIN_FLAG = 'password-stdin';
export const DURATION_FLAG = 'duration';
export const SCOPE_FLAG = 'scope';

/** How many positional arguments each command takes: `setup` names one client, the `auth` subcommands none. */
export const SETUP_POSITIONALS = 1;
export const AUTH_POSITIONALS = 0;
/** `login` and `logout` take flags only. */
export const SIGN_IN_POSITIONALS = 0;

export const CliCommand = z.enum(['setup', 'auth', 'login', 'logout', 'users', 'key', 'db', 'demo', 'service']);
export type CliCommand = z.infer<typeof CliCommand>;

export const AuthSubcommand = z.enum(['setup', 'reset-password']);
export type AuthSubcommand = z.infer<typeof AuthSubcommand>;

const OPTION_MAX_LENGTH = 256;
const PATH_MAX_LENGTH = 4096;

export const USERNAME_FLAG = 'username';

const emailRequired = (example: string): string => `an e-mail is required, for example: ${example}`;

export const EMAIL_REQUIRED_MESSAGES = {
  prompt: emailRequired(EMAIL_EXAMPLE),
  flag: emailRequired(`--${USERNAME_FLAG} ${EMAIL_EXAMPLE}`),
  invite: emailRequired(`${NPX_COMMAND} users invite ${EMAIL_EXAMPLE}`),
} as const;

export const EMAIL_NOT_VALID_MESSAGE = `that is not a valid e-mail address; use the format ${EMAIL_EXAMPLE}`;

const terminalWords = (message: string): string =>
  message === EMAIL_INVALID_MESSAGE ? EMAIL_NOT_VALID_MESSAGE : message;

const newEmailSchema = (required: string) =>
  z
    .string({ error: required })
    .transform(normalizeUsername)
    .pipe(z.string().min(1, required))
    .pipe(
      z.string().superRefine((name, context) => {
        const [issue] = EmailSchema.safeParse(name).error?.issues ?? [];
        if (issue) context.addIssue({ code: 'custom', message: terminalWords(issue.message) });
      }),
    );

export const PromptEmailSchema = newEmailSchema(EMAIL_REQUIRED_MESSAGES.prompt);
export const FlagEmailSchema = newEmailSchema(EMAIL_REQUIRED_MESSAGES.flag);
export const InviteEmailSchema = newEmailSchema(EMAIL_REQUIRED_MESSAGES.invite);

const loginNameSchema = (empty?: { error: string }) =>
  z.string().transform(normalizeUsername).pipe(z.string().min(1, empty).max(OPTION_MAX_LENGTH));

const flagNameSchema = (flag: string) => loginNameSchema({ error: `--${flag} must not be empty` });

/** Whether it is an e-mail is checked only when a login is created: on a claimed owner, setup ignores it. */
const ClaimNameSchema = z
  .string()
  .transform(normalizeUsername)
  .pipe(z.string().min(1, EMAIL_REQUIRED_MESSAGES.flag))
  .optional();

export const ClaimOptionsSchema = z
  .object({
    [PASSWORD_STDIN_FLAG]: z.boolean().default(false),
    [USERNAME_FLAG]: ClaimNameSchema,
  })
  .transform((flags) => ({ passwordStdin: flags[PASSWORD_STDIN_FLAG], username: flags.username }));
export type ClaimOptions = z.infer<typeof ClaimOptionsSchema>;

/** `--user` is only normalized: an unknown name is a clear "no such user", not a validation failure. */
export const ResetOptionsSchema = z
  .object({
    [PASSWORD_STDIN_FLAG]: z.boolean().default(false),
    user: flagNameSchema('user').optional(),
  })
  .transform((flags) => ({ passwordStdin: flags[PASSWORD_STDIN_FLAG], user: flags.user }));
export type ResetOptions = z.infer<typeof ResetOptionsSchema>;

export const DEMO_FLAG = 'demo';
export const REMOVE_DEMO_FLAG = 'remove-demo';
export const REMOVE_SKILLS_FLAG = 'remove-skills';
export const CONFIG_FLAG = 'config';
export const REMOVE_CONFIG_FLAG = 'remove-config';

export const DemoEntryChange = z.enum(['add', 'remove']);
export type DemoEntryChange = z.infer<typeof DemoEntryChange>;

const DEMO_EXCLUSIVE_MESSAGE = `--${DEMO_FLAG} and --${REMOVE_DEMO_FLAG} only edit the client's demo entry: use them alone`;

const REMOVE_SKILLS_EXCLUSIVE_MESSAGE = `--${REMOVE_SKILLS_FLAG} only takes out the skills setup installed: use it alone`;

const REMOVE_CONFIG_EXCLUSIVE_MESSAGE = `--${REMOVE_CONFIG_FLAG} only takes out PATTY's own config entry and skills: use it alone`;

const isUsedAlone = (flags: Record<string, unknown>, flag: string): boolean =>
  !flags[flag] ||
  Object.entries(flags).every(([name, value]) => name === flag || value === undefined || value === false);

export const SetupOptionsSchema = z
  .object({
    [PASSWORD_STDIN_FLAG]: z.boolean().default(false),
    [USERNAME_FLAG]: ClaimNameSchema,
    profile: ProfileSchema.optional(),
    [DEMO_FLAG]: z.boolean().default(false),
    [REMOVE_DEMO_FLAG]: z.boolean().default(false),
    [REMOVE_SKILLS_FLAG]: z.boolean().default(false),
    [CONFIG_FLAG]: z.boolean().default(false),
    [REMOVE_CONFIG_FLAG]: z.boolean().default(false),
  })
  .refine(
    (flags) =>
      !(flags[DEMO_FLAG] || flags[REMOVE_DEMO_FLAG]) ||
      (flags[DEMO_FLAG] !== flags[REMOVE_DEMO_FLAG] &&
        !flags[PASSWORD_STDIN_FLAG] &&
        !flags[CONFIG_FLAG] &&
        flags.username === undefined &&
        flags.profile === undefined),
    { error: DEMO_EXCLUSIVE_MESSAGE },
  )
  .refine((flags) => isUsedAlone(flags, REMOVE_SKILLS_FLAG), { error: REMOVE_SKILLS_EXCLUSIVE_MESSAGE })
  .refine((flags) => isUsedAlone(flags, REMOVE_CONFIG_FLAG), { error: REMOVE_CONFIG_EXCLUSIVE_MESSAGE })
  .transform((flags) => ({
    passwordStdin: flags[PASSWORD_STDIN_FLAG],
    username: flags.username,
    profile: flags.profile ?? DEFAULT_PROFILE,
    demo: flags[DEMO_FLAG],
    removeDemo: flags[REMOVE_DEMO_FLAG],
    removeSkills: flags[REMOVE_SKILLS_FLAG],
    config: flags[CONFIG_FLAG],
    removeConfig: flags[REMOVE_CONFIG_FLAG],
  }));
export type SetupOptions = z.infer<typeof SetupOptionsSchema>;

export const DEMO_POSITIONALS = 0;
export const DemoOptionsSchema = z.object({
  country: z
    .string()
    .refine((value) => DemoCountry.safeParse(value).success, {
      error: `--country must be one of: ${DemoCountry.options.join(', ')}`,
    })
    .pipe(DemoCountry)
    .optional(),
  reset: z.boolean().default(false),
});
export type DemoOptions = z.infer<typeof DemoOptionsSchema>;

/** A flag given a value outside its choices says which flag, what it got and what is allowed. */
const flagValueError = (flag: string, choices: readonly string[]) => (issue: { input?: unknown }) =>
  issue.input === undefined ? undefined : `--${flag}: '${String(issue.input)}' is not one of ${choices.join(', ')}`;

/** `login`: `profile` falls back to `PATTY_PROFILE` (the shell decides); `duration`/`scope` only pre-select the
 *  consent page — the person approving still chooses. */
export const LoginOptionsSchema = z.object({
  profile: ProfileSchema.optional(),
  [DURATION_FLAG]: z
    .enum(LoginDuration.options, { error: flagValueError(DURATION_FLAG, LoginDuration.options) })
    .optional(),
  [SCOPE_FLAG]: z.enum(TokenAccess.options, { error: flagValueError(SCOPE_FLAG, TokenAccess.options) }).optional(),
});
export type LoginOptions = z.infer<typeof LoginOptionsSchema>;

export const LogoutOptionsSchema = z.object({ profile: ProfileSchema.optional() });
export type LogoutOptions = z.infer<typeof LogoutOptionsSchema>;

export const UsersSubcommand = z.enum(['list', 'invite', 'reissue', 'disable', 'enable', 'role']);
export type UsersSubcommand = z.infer<typeof UsersSubcommand>;

/** How many positionals each `users` subcommand takes: none, one login name, or a login name and a role. */
export const USERS_POSITIONALS: Readonly<Record<UsersSubcommand, number>> = {
  list: 0,
  invite: 1,
  reissue: 1,
  disable: 1,
  enable: 1,
  role: 2,
};

/** `users invite <e-mail> [--admin]`: members unless `--admin`. */
export const InviteOptionsSchema = z
  .object({ admin: z.boolean().default(false) })
  .transform((flags) => ({ role: flags.admin ? UserRole.enum.admin : UserRole.enum.member }));
export type InviteOptions = z.infer<typeof InviteOptionsSchema>;

/** A person named on the command line is only normalized: an unknown name is a clear "no such user". */
export const TargetUsernameSchema = loginNameSchema();

export const KeySubcommand = z.enum(['export', 'import']);
export type KeySubcommand = z.infer<typeof KeySubcommand>;
export const DbSubcommand = z.enum(['export', 'import']);
export type DbSubcommand = z.infer<typeof DbSubcommand>;
export const EXPORT_POSITIONALS = 0;
export const IMPORT_POSITIONALS = 0;

const pathOption = (flag: string) =>
  z
    .string({ error: (issue) => (issue.input === undefined ? `the file is required: --${flag} <file>` : undefined) })
    .min(1)
    .max(PATH_MAX_LENGTH);

export const ExportOptionsSchema = z.object({ to: pathOption('to') });
export type ExportOptions = z.infer<typeof ExportOptionsSchema>;

export const ImportOptionsSchema = z.object({ from: pathOption('from') });
export type ImportOptions = z.infer<typeof ImportOptionsSchema>;

/** The flags both export subcommands take, in `parseArgs` form. */
export const EXPORT_FLAGS = { to: { type: 'string' } } as const;
export const IMPORT_FLAGS = { from: { type: 'string' } } as const;

export const ServiceSubcommand = z.enum(['install', 'remove', 'status']);
export type ServiceSubcommand = z.infer<typeof ServiceSubcommand>;
export const SERVICE_POSITIONALS = 0;
/** `remove` and `status` take no flags. */
export const NoServiceOptionsSchema = z.object({});

export const PROXY_PORT_FLAG = 'proxy-port';
export const KEY_FILE_FLAG = 'key-file';
export const LINGER_FLAG = 'linger';
export const NO_LINGER_FLAG = 'no-linger';

/** `--linger` and `--no-linger` are one choice: made, refused, or not made yet. */
const lingerChoice = (linger: boolean | undefined, noLinger: boolean | undefined): boolean | undefined => {
  if (linger === true) return true;
  return noLinger === true ? false : undefined;
};

export const SERVICE_INSTALL_FLAGS = {
  [PUBLIC_URL_FLAG]: { type: 'string' },
  [PROXY_PORT_FLAG]: { type: 'string' },
  [KEY_FILE_FLAG]: { type: 'string' },
  [LINGER_FLAG]: { type: 'boolean' },
  [NO_LINGER_FLAG]: { type: 'boolean' },
} as const;

/** `--public-url` is the https origin the proxy publishes; `--linger` and `--no-linger` are one choice, made or not. */
export const ServiceInstallOptionsSchema = z
  .object({
    [PUBLIC_URL_FLAG]: z
      .string({ error: `the address the proxy publishes is required: --${PUBLIC_URL_FLAG} https://<host>` })
      .refine(isHttpsPublicOrigin, {
        error: `--${PUBLIC_URL_FLAG} must be an https origin with no path, e.g. https://your-machine.your-tailnet.ts.net`,
      }),
    [PROXY_PORT_FLAG]: TcpPort.default(DEFAULT_SERVICE_PROXY_PORT),
    [KEY_FILE_FLAG]: z
      .string()
      .max(PATH_MAX_LENGTH)
      .refine(isAbsolute, { error: `--${KEY_FILE_FLAG} must be an absolute path` })
      .optional(),
    [LINGER_FLAG]: z.boolean().optional(),
    [NO_LINGER_FLAG]: z.boolean().optional(),
  })
  .refine((flags) => !(flags[LINGER_FLAG] && flags[NO_LINGER_FLAG]), {
    error: `--${LINGER_FLAG} and --${NO_LINGER_FLAG} are one choice: pass one of them`,
  })
  .transform((flags) => ({
    publicUrl: flags[PUBLIC_URL_FLAG],
    proxyPort: flags[PROXY_PORT_FLAG],
    keyFile: flags[KEY_FILE_FLAG],
    linger: lingerChoice(flags[LINGER_FLAG], flags[NO_LINGER_FLAG]),
  }));
export type ServiceInstallOptions = z.infer<typeof ServiceInstallOptionsSchema>;
