import { errAsync, okAsync, type ResultAsync } from 'neverthrow';
import { describe, expect, it, vi } from 'vitest';
import {
  collectNewCredentials,
  collectNewPassword,
  MAX_PROMPT_ATTEMPTS,
  PROMPT_MESSAGES,
  type PromptIo,
} from '../../../../src/diplomat/cli/prompt.js';
import { invalidAnswer, promptEnded, type PromptEnded, type Terminal } from '../../../../src/diplomat/cli/terminal.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../../../src/models/auth/password.js';
import { EMAIL_NOT_VALID_MESSAGE, EMAIL_REQUIRED_MESSAGES } from '../../../../src/wire/in/cli.js';

const GOOD_PASSWORD = 'correct horse battery staple';

type Script = { visible?: string[]; secret?: string[] };

/** A terminal that answers from a script and records what it was asked and told. */
const scriptedTerminal = (script: Script) => {
  const visible = [...(script.visible ?? [])];
  const secret = [...(script.secret ?? [])];
  const asked: string[] = [];
  const told: string[] = [];
  const next = (queue: string[]): ResultAsync<string, PromptEnded> => {
    const answer = queue.shift();
    if (answer === undefined) throw new Error('the script ran out of answers — the code asked more than allowed');
    return okAsync(answer);
  };
  const terminal: Terminal = {
    ask: (question) => (asked.push(question), next(visible)),
    askSecret: (question) => (asked.push(question), next(secret)),
    tell: (message) => told.push(message),
    close: () => undefined,
  };
  return { terminal, asked, told };
};

const ioFor = (
  terminal: Terminal | null,
  piped = '',
): PromptIo & { readPasswordFromStdin: ReturnType<typeof vi.fn> } => ({
  terminal,
  readPasswordFromStdin: vi.fn(async () => piped),
});

describe('collectNewCredentials at a terminal', () => {
  it('asks for the e-mail once and the password twice, normalizing the e-mail', async () => {
    const { terminal, asked } = scriptedTerminal({
      visible: ['  Ana@Example.com '],
      secret: [GOOD_PASSWORD, GOOD_PASSWORD],
    });
    const result = await collectNewCredentials(ioFor(terminal), { passwordStdin: false });

    expect(result._unsafeUnwrap()).toEqual({ username: 'ana@example.com', password: GOOD_PASSWORD });
    expect(asked).toEqual([PROMPT_MESSAGES.email, PROMPT_MESSAGES.password, PROMPT_MESSAGES.confirmation]);
  });

  it('never echoes: the password is asked only through askSecret', async () => {
    const { terminal } = scriptedTerminal({ visible: ['ana@example.com'], secret: [GOOD_PASSWORD, GOOD_PASSWORD] });
    const ask = vi.spyOn(terminal, 'ask');
    await collectNewCredentials(ioFor(terminal), { passwordStdin: false });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith(PROMPT_MESSAGES.email);
  });

  it('skips the e-mail question when --username was given', async () => {
    const { terminal, asked } = scriptedTerminal({ secret: [GOOD_PASSWORD, GOOD_PASSWORD] });
    const result = await collectNewCredentials(ioFor(terminal), { passwordStdin: false, username: 'ana@example.com' });
    expect(result._unsafeUnwrap().username).toBe('ana@example.com');
    expect(asked).not.toContain(PROMPT_MESSAGES.email);
  });

  it('tells an empty answer from a wrong one and asks again, then accepts a valid one', async () => {
    const { terminal, told } = scriptedTerminal({
      visible: ['', 'ana@example', 'ana@example.com'],
      secret: [GOOD_PASSWORD, GOOD_PASSWORD],
    });
    const result = await collectNewCredentials(ioFor(terminal), { passwordStdin: false });
    expect(result._unsafeUnwrap().username).toBe('ana@example.com');
    expect(told).toEqual([EMAIL_REQUIRED_MESSAGES.prompt, EMAIL_NOT_VALID_MESSAGE]);
  });

  it('gives up after the allowed number of bad e-mails, telling the person each time but the last', async () => {
    const bad = Array.from({ length: MAX_PROMPT_ATTEMPTS }, () => 'x');
    const { terminal, told } = scriptedTerminal({ visible: bad });
    const result = await collectNewCredentials(ioFor(terminal), { passwordStdin: false });
    expect(result._unsafeUnwrapErr()).toEqual(invalidAnswer(EMAIL_NOT_VALID_MESSAGE));
    expect(told).toHaveLength(MAX_PROMPT_ATTEMPTS - 1);
  });

  it('rejects a short password before asking for the confirmation, then accepts a good pair', async () => {
    const { terminal, told, asked } = scriptedTerminal({
      visible: ['ana@example.com'],
      secret: ['short', GOOD_PASSWORD, GOOD_PASSWORD],
    });
    const result = await collectNewCredentials(ioFor(terminal), { passwordStdin: false });
    expect(result._unsafeUnwrap().password).toBe(GOOD_PASSWORD);
    expect(told).toEqual([`password must be at least ${PASSWORD_MIN_LENGTH} characters`]);
    expect(asked.filter((question) => question === PROMPT_MESSAGES.confirmation)).toHaveLength(1);
  });

  it('asks again when the two passwords differ, and gives up after the allowed tries', async () => {
    const pairs = Array.from({ length: MAX_PROMPT_ATTEMPTS }, () => [GOOD_PASSWORD, `${GOOD_PASSWORD}!`]).flat();
    const { terminal, told } = scriptedTerminal({ visible: ['ana@example.com'], secret: pairs });
    const result = await collectNewCredentials(ioFor(terminal), { passwordStdin: false });
    expect(result._unsafeUnwrapErr()).toEqual(invalidAnswer(PROMPT_MESSAGES.passwordsDiffer));
    expect(told).toEqual(Array.from({ length: MAX_PROMPT_ATTEMPTS - 1 }, () => PROMPT_MESSAGES.passwordsDiffer));
  });
});

describe('collectNewCredentials without a terminal', () => {
  it('fails with instructions, never reading stdin, with no terminal and no --password-stdin', async () => {
    const io = ioFor(null);
    const result = await collectNewCredentials(io, { passwordStdin: false });
    expect(result._unsafeUnwrapErr()).toEqual(invalidAnswer(PROMPT_MESSAGES.noTerminal));
    expect(PROMPT_MESSAGES.noTerminal).toContain('--password-stdin');
    // The same words serve `auth setup`, `setup <client>` and `auth reset-password`: no command is hard-coded.
    expect(PROMPT_MESSAGES.noTerminal).not.toContain('auth setup');
    expect(io.readPasswordFromStdin).not.toHaveBeenCalled();
  });

  it('reads the piped password with --password-stdin and --username, with no terminal at all', async () => {
    const io = ioFor(null, GOOD_PASSWORD);
    const result = await collectNewCredentials(io, { passwordStdin: true, username: 'Ana@example.com' });
    expect(result._unsafeUnwrap()).toEqual({ username: 'ana@example.com', password: GOOD_PASSWORD });
  });

  it('says an e-mail is required for an empty --username', async () => {
    const result = await collectNewCredentials(ioFor(null, GOOD_PASSWORD), { passwordStdin: true, username: '' });
    expect(result._unsafeUnwrapErr()).toEqual(invalidAnswer(EMAIL_REQUIRED_MESSAGES.flag));
  });

  it('needs --username with --password-stdin, because stdin carries only the password', async () => {
    const io = ioFor(null, GOOD_PASSWORD);
    const result = await collectNewCredentials(io, { passwordStdin: true });
    expect(result._unsafeUnwrapErr()).toEqual(invalidAnswer(PROMPT_MESSAGES.usernameRequiredWithStdin));
    expect(PROMPT_MESSAGES.usernameRequiredWithStdin).toContain(EMAIL_REQUIRED_MESSAGES.flag);
    expect(io.readPasswordFromStdin).not.toHaveBeenCalled();
  });

  it('validates a piped password like a typed one, without retrying (stdin cannot be re-read)', async () => {
    const io = ioFor(null, 'short');
    const result = await collectNewCredentials(io, { passwordStdin: true, username: 'ana@example.com' });
    expect(result._unsafeUnwrapErr()).toEqual(
      invalidAnswer(`password must be at least ${PASSWORD_MIN_LENGTH} characters`),
    );
    expect(io.readPasswordFromStdin).toHaveBeenCalledTimes(1);
  });

  it('says a piped password is too long and what to do', async () => {
    const io = ioFor(null, 'x'.repeat(PASSWORD_MAX_LENGTH + 1));
    const result = await collectNewCredentials(io, { passwordStdin: true, username: 'ana@example.com' });
    expect(result._unsafeUnwrapErr()).toEqual(
      invalidAnswer(`password must be at most ${PASSWORD_MAX_LENGTH} characters; choose a shorter one`),
    );
  });

  it('rejects a --username that is not an e-mail before reading anything, and says so', async () => {
    const io = ioFor(null, GOOD_PASSWORD);
    const result = await collectNewCredentials(io, { passwordStdin: true, username: 'ana' });
    expect(result._unsafeUnwrapErr()).toEqual(invalidAnswer(EMAIL_NOT_VALID_MESSAGE));
    expect(io.readPasswordFromStdin).not.toHaveBeenCalled();
  });
});

describe('collectNewPassword', () => {
  it('asks twice at a terminal; with --password-stdin it ignores the terminal and reads the pipe', async () => {
    const { terminal, asked } = scriptedTerminal({ secret: [GOOD_PASSWORD, GOOD_PASSWORD] });
    expect((await collectNewPassword(ioFor(terminal), { passwordStdin: false }))._unsafeUnwrap()).toBe(GOOD_PASSWORD);
    expect(asked).toEqual([PROMPT_MESSAGES.password, PROMPT_MESSAGES.confirmation]);

    const piped = ioFor(null, GOOD_PASSWORD);
    expect((await collectNewPassword(piped, { passwordStdin: true }))._unsafeUnwrap()).toBe(GOOD_PASSWORD);
  });

  it('fails with instructions when it has nothing to ask', async () => {
    expect((await collectNewPassword(ioFor(null), { passwordStdin: false }))._unsafeUnwrapErr()).toEqual(
      invalidAnswer(PROMPT_MESSAGES.noTerminal),
    );
  });
});

describe('a prompt that ends (Ctrl-C, Ctrl-D)', () => {
  const endingTerminal = (how: 'interrupted' | 'cancelled', after: string[]): Terminal => {
    const answers = [...after];
    const next = (): ResultAsync<string, PromptEnded> => {
      const answer = answers.shift();
      return answer === undefined ? errAsync(promptEnded(how)) : okAsync(answer);
    };
    return { ask: next, askSecret: next, tell: () => undefined, close: () => undefined };
  };

  it.each(['interrupted', 'cancelled'] as const)('is %s: reported as the error, never retried', async (how) => {
    const result = await collectNewCredentials(ioFor(endingTerminal(how, [])), { passwordStdin: false });
    expect(result._unsafeUnwrapErr()).toEqual(promptEnded(how));
  });

  it('ends the password step the same way, after the e-mail was given', async () => {
    const result = await collectNewCredentials(ioFor(endingTerminal('interrupted', ['ana@example.com'])), {
      passwordStdin: false,
    });
    expect(result._unsafeUnwrapErr()).toEqual(promptEnded('interrupted'));
  });

  it('is not an invalid answer: nothing is told to the person', async () => {
    const told: string[] = [];
    const terminal = { ...endingTerminal('cancelled', []), tell: (message: string) => void told.push(message) };
    await collectNewPassword(ioFor(terminal), { passwordStdin: false });
    expect(told).toEqual([]);
  });
});
