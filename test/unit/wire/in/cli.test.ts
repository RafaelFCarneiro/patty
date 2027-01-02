import { describe, expect, it } from 'vitest';
import {
  ClaimOptionsSchema,
  CliCommand,
  EMAIL_NOT_VALID_MESSAGE,
  EMAIL_REQUIRED_MESSAGES,
  FlagEmailSchema,
  InviteEmailSchema,
  InviteOptionsSchema,
  PromptEmailSchema,
  ResetOptionsSchema,
  TargetUsernameSchema,
  USERS_POSITIONALS,
  UsersSubcommand,
} from '../../../../src/wire/in/cli.js';
import { EMAIL_CHARACTERS_MESSAGE, EMAIL_TOO_LONG_MESSAGE } from '../../../../src/models/auth/password.js';

describe('ClaimOptionsSchema', () => {
  it('defaults to asking for the password, with no username', () => {
    expect(ClaimOptionsSchema.parse({})).toEqual({ passwordStdin: false, username: undefined });
  });

  it('reads --password-stdin and normalizes --username like the setup form does', () => {
    expect(ClaimOptionsSchema.parse({ 'password-stdin': true, username: '  Ana@Example.com ' })).toEqual({
      passwordStdin: true,
      username: 'ana@example.com',
    });
  });

  it('takes a name that is not an e-mail: a setup run again must not fail on it', () => {
    expect(ClaimOptionsSchema.parse({ username: ' Ana ' }).username).toBe('ana');
  });

  it.each(['', '   '])('says an e-mail is required for an empty username %j', (username) => {
    const parsed = ClaimOptionsSchema.safeParse({ username });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([EMAIL_REQUIRED_MESSAGES.flag]);
  });
});

describe('the e-mail of a login being created', () => {
  const places = [
    { place: 'the prompt', schema: PromptEmailSchema, required: EMAIL_REQUIRED_MESSAGES.prompt },
    { place: '--username', schema: FlagEmailSchema, required: EMAIL_REQUIRED_MESSAGES.flag },
    { place: 'users invite', schema: InviteEmailSchema, required: EMAIL_REQUIRED_MESSAGES.invite },
  ];

  it.each(places)('$place: nothing given is required, with an example', ({ schema, required }) => {
    const messages = [undefined, '', '  '].map((given) => schema.safeParse(given).error?.issues[0]?.message);
    expect(messages).toEqual([required, required, required]);
    expect(required).toMatch(/^an e-mail is required, for example: .*name@example\.com$/);
  });

  it.each(places)('$place: a wrong e-mail is not valid, with the format and not what was typed', ({ schema }) => {
    const typed = ['ana', 'ana@example'];
    const messages = typed.map((given) => schema.safeParse(given).error?.issues.map((issue) => issue.message));
    expect(messages).toEqual(typed.map(() => [EMAIL_NOT_VALID_MESSAGE]));
    expect(EMAIL_NOT_VALID_MESSAGE).toBe('that is not a valid e-mail address; use the format name@example.com');
  });

  it.each(places)('$place: an address too long says so', ({ schema }) => {
    const parsed = schema.safeParse(`${'a'.repeat(300)}@example.com`);
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([EMAIL_TOO_LONG_MESSAGE]);
  });

  it.each(places)('$place: an accent, or the form a browser gives it, is named as not accepted yet', ({ schema }) => {
    const typed = ['aná@example.com', 'ana@exámple.com', 'ana@xn--exmple-cua.com'];
    const messages = typed.map((given) => schema.safeParse(given).error?.issues.map((issue) => issue.message));
    expect(messages).toEqual(typed.map(() => [EMAIL_CHARACTERS_MESSAGE]));
  });
});

describe('ResetOptionsSchema', () => {
  it('defaults to the owner and normalizes --user', () => {
    expect(ResetOptionsSchema.parse({})).toEqual({ passwordStdin: false, user: undefined });
    expect(ResetOptionsSchema.parse({ user: ' Ana ', 'password-stdin': true })).toEqual({
      passwordStdin: true,
      user: 'ana',
    });
  });

  it('does not police the shape of --user: an unknown name is a clear "no such user", not a validation error', () => {
    expect(ResetOptionsSchema.parse({ user: 'a' }).user).toBe('a');
  });

  it.each(['', '   ', '\t\n'])('rejects an empty or whitespace-only --user (%j)', (user) => {
    expect(ResetOptionsSchema.safeParse({ user }).success).toBe(false);
  });
});

describe('the users command grammar', () => {
  it('is a command of the CLI with six subcommands', () => {
    expect(CliCommand.options).toContain('users');
    expect(UsersSubcommand.options).toEqual(['list', 'invite', 'reissue', 'disable', 'enable', 'role']);
  });

  it('says how many positionals each subcommand takes: every subcommand is covered', () => {
    expect(Object.keys(USERS_POSITIONALS).sort()).toEqual([...UsersSubcommand.options].sort());
    expect(USERS_POSITIONALS).toEqual({ list: 0, invite: 1, reissue: 1, disable: 1, enable: 1, role: 2 });
  });

  it('invites members unless --admin', () => {
    expect(InviteOptionsSchema.parse({})).toEqual({ role: 'member' });
    expect(InviteOptionsSchema.parse({ admin: true })).toEqual({ role: 'admin' });
  });

  it('only normalizes a username named on the command line', () => {
    expect(TargetUsernameSchema.parse('  ANA ')).toBe('ana');
    expect(TargetUsernameSchema.safeParse('   ').success).toBe(false);
    expect(TargetUsernameSchema.safeParse(undefined).success).toBe(false);
  });
});
