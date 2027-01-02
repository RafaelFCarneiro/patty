import { sql } from 'drizzle-orm';
import { okAsync } from 'neverthrow';
import { describe, expect, it } from 'vitest';
import { bindAuthRunEffects } from '../../../src/composition/auth.js';
import { runCli } from '../../../src/diplomat/cli/commands.js';
import { EXIT_FAILURE, EXIT_OK, type CliIo } from '../../../src/diplomat/cli/io.js';
import { runUsersCommand, USERS_HELP } from '../../../src/diplomat/cli/commands/users.js';
import { CLI_MESSAGES } from '../../../src/diplomat/cli/messages.js';
import { INVITE_PATH } from '../../../src/models/auth/origin.js';
import { DEFAULT_PROFILE } from '../../../src/models/auth/sign-in.js';
import { NPX_COMMAND } from '../../../src/models/package.js';
import { EMAIL_CHARACTERS_MESSAGE } from '../../../src/models/auth/password.js';
import { EMAIL_NOT_VALID_MESSAGE, EMAIL_REQUIRED_MESSAGES } from '../../../src/wire/in/cli.js';
import type { AppContext } from '../app-builder.js';
import { authDepsOf, bearer, claimOwner, LOOPBACK_ORIGIN, sessionCookieOf, useAuthApp } from './helpers.js';
import {
  addUser,
  claim,
  countRows,
  get,
  inviteRows,
  liveTokenCount,
  loginAs,
  mintFor,
  userRow,
  userRows,
  USERS_URL,
  saveEmail,
  useOldUsername,
} from './user-helpers.js';
import { unusedExporter, unusedImporter } from '../../unit/fixtures/exporter.js';
import { unusedDemo } from '../../unit/fixtures/demo.js';
import { unusedService } from '../../unit/fixtures/service.js';

const createApp = useAuthApp();

type Harness = { out: string[]; err: string[]; run: (...args: string[]) => Promise<number>; io: CliIo };

/** The CLI against the test app's own database — what `main.ts` wires with `openShell`, minus the process. It has no
 *  password to give: the terminal is the trusted operator, so reading one is a test failure. */
const harness = (ctx: AppContext, inviteOrigin: string | null = LOOPBACK_ORIGIN): Harness => {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    openShell: () =>
      okAsync({
        deps: authDepsOf(ctx),
        run: bindAuthRunEffects(ctx.authRunEffects),
        close: () => undefined,
        authRequired: true,
        defaultProfile: DEFAULT_PROFILE,
        inviteOrigin,
        signIn: () => {
          throw new Error('users commands never sign anything in');
        },
      }),
    openTerminal: () => null,
    readPasswordFromStdin: async () => {
      throw new Error('the terminal operator is never asked for a password');
    },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    version: '0.0.0-test',
    wait: async () => undefined,
    interruptSignal: () => new AbortController().signal,
    clients: { find: () => undefined },
    exporter: unusedExporter,
    importer: unusedImporter,
    demo: unusedDemo,
    service: unusedService,
  };
  return { out, err, io, run: (...args) => runUsersCommand(args, io) };
};

const CODE = /Code: ([0-9A-Z]{4}(?:-[0-9A-Z]{4}){4})/;
const LINK = /Link: (\S+)/;

describe('patty users — routed through the command line', () => {
  it('is a command of the CLI, listed in the usage', async () => {
    const ctx = await createApp();
    const cli = harness(ctx);
    expect(await runCli(['users'], cli.io)).toBe(EXIT_OK);
    expect(cli.out.join('\n')).toContain(`Usage: ${NPX_COMMAND} users <command>`);
    const help = harness(ctx);
    await runCli(['--help'], help.io);
    expect(help.out.join('\n')).toContain('users <command>');
  });

  it('prints its own help with no subcommand, and fails on an unknown one', async () => {
    const ctx = await createApp();
    const none = harness(ctx);
    expect(await none.run()).toBe(EXIT_OK);
    expect(none.out).toEqual([USERS_HELP]);

    const unknown = harness(ctx);
    expect(await unknown.run('delete', 'ana@example.com')).toBe(EXIT_FAILURE);
    expect(unknown.err.join('\n')).toContain('unknown users command "delete"');
    expect(unknown.out).toEqual([]);
  });
});

describe('users list', () => {
  it('shows everyone with role, status and last login', async () => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    await addUser(ctx, owner, 'ana@example.com');
    const cli = harness(ctx);
    await cli.run('invite', 'bob@example.com');
    cli.out.length = 0;

    expect(await cli.run('list')).toBe(EXIT_OK);

    const lines = cli.out.join('\n').split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^owner@example\.com\s+admin\s+active\s+last login: 20/);
    expect(lines[1]).toMatch(/^ana@example\.com\s+member\s+active/);
    expect(lines[2]).toMatch(/^bob@example\.com\s+member\s+invited\s+last login: never/);
  });

  it('refuses extra arguments', async () => {
    const cli = harness(await createApp());
    expect(await cli.run('list', 'ana@example.com')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain('unexpected argument "ana@example.com"');
  });
});

describe('users invite', () => {
  it('creates the user and prints a link and a code that claim it — shown once, with no password asked', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx);

    expect(await cli.run('invite', 'Ana@example.com')).toBe(EXIT_OK);

    const text = cli.out.join('\n');
    const code = CODE.exec(text)![1]!;
    expect(LINK.exec(text)![1]).toBe(`${LOOPBACK_ORIGIN}/ui/access/invite?code=${code}`);
    expect(text).toContain('"ana@example.com" (member)');
    expect(text).toContain('you never see it');
    expect(await userRow(ctx, 'ana@example.com')).toMatchObject({ role: 'member', password_hash: null });
    // Issued by the terminal, so attributed to no user.
    expect(await ctx.db.all(sql`SELECT created_by FROM invites`)).toEqual([{ created_by: null }]);

    const claimed = await claim(ctx, code);
    expect(claimed.statusCode).toBe(303);
    expect(sessionCookieOf(claimed)).toBeDefined();
  });

  it('prints only the code and the page path, never a link, when no public origin is configured', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx, null);

    expect(await cli.run('invite', 'Ana@example.com')).toBe(EXIT_OK);
    expect(await cli.run('reissue', 'ana@example.com')).toBe(EXIT_OK);

    const text = cli.out.join('\n');
    expect(text).not.toMatch(/Link:|https?:\/\//);
    expect(text).not.toContain('?code=');
    expect(text).toContain(`Page: ${INVITE_PATH}`);
    expect(CODE.exec(text)).not.toBeNull();
  });

  it('invites an administrator with --admin, in either order', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx);
    expect(await cli.run('invite', '--admin', 'boss@example.com')).toBe(EXIT_OK);
    expect(await cli.run('invite', 'chief@example.com', '--admin')).toBe(EXIT_OK);
    expect(await userRow(ctx, 'boss@example.com')).toMatchObject({ role: 'admin' });
    expect(await userRow(ctx, 'chief@example.com')).toMatchObject({ role: 'admin' });
  });

  it('refuses a taken or invalid username and creates nobody', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx);

    expect(await cli.run('invite', 'OWNER@EXAMPLE.COM')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain('username_taken');
    expect(cli.err.at(-1)).toContain('only administrator: invite another e-mail');
    expect(cli.err.at(-1)).toContain('auth reset-password --user="owner@example.com"');
    expect(cli.err.at(-1)).not.toContain('users reissue');
    expect(await cli.run('invite', 'aná@example.com')).toBe(EXIT_FAILURE);
    expect(cli.err.at(-1)).toContain(EMAIL_CHARACTERS_MESSAGE);
    expect(await cli.run('invite', 'ana@example')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain(EMAIL_NOT_VALID_MESSAGE);
    expect(cli.err.join('\n')).not.toContain('ana@example');
    expect(await cli.run('invite')).toBe(EXIT_FAILURE);
    expect(cli.err.at(-1)).toContain(EMAIL_REQUIRED_MESSAGES.invite);
    expect(await cli.run('invite', 'ana@example.com', 'bob@example.com')).toBe(EXIT_FAILURE);
    expect(await userRows(ctx)).toHaveLength(1);
    expect(await inviteRows(ctx)).toEqual([]);
  });
});

describe('users invite with an e-mail someone has', () => {
  const ANA = 'ana@example.com';
  const command = (name: string) => `${NPX_COMMAND} users ${name} "${ANA}"`;

  it.each([
    ['invited', [command('reissue')]],
    ['active', [command('reissue'), 'clear their password']],
    ['disabled', [command('enable'), command('reissue')]],
  ])('names the commands that help when that person is %s', async (status, steps) => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    const cli = harness(ctx);
    if (status === 'invited') await cli.run('invite', ANA);
    else await addUser(ctx, owner, ANA);
    if (status === 'disabled') await cli.run('disable', ANA);

    expect(await cli.run('invite', ANA)).toBe(EXIT_FAILURE);

    for (const step of [...steps, 'or invite another e-mail']) expect(cli.err.at(-1)).toContain(step);
  });
});

describe('users invite, when the holder of the e-mail is gone by the time it is explained', () => {
  it('still says what to do next', async () => {
    const ctx = await createApp();
    const cli = harness(ctx);
    await cli.run('invite', 'ana@example.com');
    const openShell: CliIo['openShell'] = (...args) =>
      cli.io.openShell(...args).map((shell) => ({
        ...shell,
        deps: { ...shell.deps, users: { ...shell.deps.users, listAll: async () => [] } },
      }));

    expect(await runUsersCommand(['invite', 'ana@example.com'], { ...cli.io, openShell })).toBe(EXIT_FAILURE);

    expect(cli.err.at(-1)).toContain('Try the same e-mail again, or invite another one.');
  });
});

describe('a login that starts with a dash', () => {
  it('is named in the suggested command so that the command works as printed', async () => {
    const ctx = await createApp();
    const cli = harness(ctx);
    await cli.run('invite', '--', '-ana@example.com');
    await cli.run('disable', '--', '-ana@example.com');
    expect(await cli.run('reissue', '--', '-ana@example.com')).toBe(EXIT_FAILURE);

    const suggested = /users (enable.*?)`/.exec(cli.err.at(-1) ?? '')?.[1] ?? '';

    expect(await cli.run(...suggested.replaceAll('"', '').split(' '))).toBe(EXIT_OK);
    expect(cli.out.at(-1)).toContain('Enabled "-ana@example.com"');
  });
});

describe('a command about a person, without saying who', () => {
  it.each([['reissue'], ['disable'], ['enable'], ['role']])('users %s says where to find the name', async (command) => {
    const ctx = await createApp();
    const cli = harness(ctx);

    expect(await cli.run(command)).toBe(EXIT_FAILURE);

    expect(cli.err.at(-1)).toContain('an e-mail (or username) is required');
    expect(cli.err.at(-1)).toContain(CLI_MESSAGES.findUser);
    expect(cli.err.at(-1)).toContain('auth setup');
  });

  it('users role with only a role says that the name comes first, and where to find it', async () => {
    const ctx = await createApp();
    const cli = harness(ctx);

    expect(await cli.run('role', 'admin')).toBe(EXIT_FAILURE);

    expect(cli.err.at(-1)).toContain('a role is required after the e-mail (or username)');
    expect(cli.err.at(-1)).toContain(CLI_MESSAGES.findUser);
  });

  it('users role with a role that does not exist says so and lists the ones that do', async () => {
    const ctx = await createApp();
    const cli = harness(ctx);

    expect(await cli.run('role', 'ana@example.com', 'owner')).toBe(EXIT_FAILURE);

    expect(cli.err).toEqual([CLI_MESSAGES.failure('that role does not exist: use admin or member')]);
  });

  it('a name of any length that nobody has is no such user', async () => {
    const ctx = await createApp();
    const cli = harness(ctx);

    expect(await cli.run('reissue', 'a'.repeat(300))).toBe(EXIT_FAILURE);

    expect(cli.err.at(-1)).toContain(CLI_MESSAGES.findUser);
  });
});

describe('users reissue', () => {
  it('prints a new invite, and for a claimed user ends everything they hold', async () => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    const ana = await addUser(ctx, owner, 'ana@example.com');
    const pat = await mintFor(ctx, ana.cookie);
    const cli = harness(ctx);

    expect(await cli.run('reissue', 'ana@example.com')).toBe(EXIT_OK);

    expect(CODE.test(cli.out.join('\n'))).toBe(true);
    expect(cli.out.join('\n')).toContain('Password cleared; sessions ended: 1, tokens and sign-ins revoked: 1');
    expect(await userRow(ctx, 'ana@example.com')).toMatchObject({ password_hash: null });
    expect((await get(ctx, ana.cookie, '/ui/access/tokens')).statusCode).toBe(303);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/status', headers: bearer(pat.token) })).statusCode).toBe(
      401,
    );
  });

  it('refuses the only admin, even from the terminal', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx);
    expect(await cli.run('reissue', 'owner@example.com')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain('last_admin');
    expect(cli.err.join('\n')).toContain('Make another user an administrator first');
  });

  it('points at the other command when the user is disabled, and says so for an unknown one', async () => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    await addUser(ctx, owner, 'ana@example.com');
    const cli = harness(ctx);
    await cli.run('disable', 'ana@example.com');

    expect(await cli.run('reissue', 'ana@example.com')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain(`${NPX_COMMAND} users enable "ana@example.com"`);
    expect(await cli.run('reissue', 'nobody')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain('unknown_user');
  });

  it('says where the new name is once an e-mail has replaced the username', async () => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    const ana = await addUser(ctx, owner, 'placeholder@example.com');
    await useOldUsername(ctx, 'placeholder@example.com', 'ana');
    await saveEmail(ctx, ana.cookie, { email: 'ana@example.com' });
    const cli = harness(ctx);

    expect(await cli.run('disable', 'ana')).toBe(EXIT_FAILURE);

    expect(cli.err.join('\n')).toContain('unknown_user');
    expect(cli.err.join('\n')).toContain(CLI_MESSAGES.findUser);
    expect(CLI_MESSAGES.findUser).toContain(`${NPX_COMMAND} users list`);
  });
});

describe('users disable and enable', () => {
  it('disables, reporting what it ended, and enables again without reviving anything', async () => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    const ana = await addUser(ctx, owner, 'ana@example.com');
    await mintFor(ctx, ana.cookie);
    const cli = harness(ctx);

    expect(await cli.run('disable', 'ANA@example.com')).toBe(EXIT_OK);
    expect(cli.out.join('\n')).toBe('Disabled "ana@example.com". sessions ended: 1, tokens and sign-ins revoked: 1.');
    expect(await countRows(ctx, 'sessions', ana.userId)).toBe(0);
    expect(await liveTokenCount(ctx, ana.userId)).toBe(0);
    expect((await loginAs(ctx, 'ana@example.com')).statusCode).toBe(401);

    cli.out.length = 0;
    expect(await cli.run('enable', 'ana@example.com')).toBe(EXIT_OK);
    expect(cli.out.join('\n')).toContain('stay revoked');
    expect((await loginAs(ctx, 'ana@example.com')).statusCode).toBe(303);
    expect(await liveTokenCount(ctx, ana.userId)).toBe(0);
  });

  it('refuses to disable the last active admin, and an unknown user, and needs a name', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx);

    expect(await cli.run('disable', 'owner@example.com')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain('last_admin');
    expect(await userRow(ctx, 'owner@example.com')).toMatchObject({ disabled_at: null });
    expect(await cli.run('disable', 'nobody')).toBe(EXIT_FAILURE);
    expect(await cli.run('enable')).toBe(EXIT_FAILURE);
  });

  it('disables the owner once another admin stands — the owner is the first admin, not special', async () => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    const boss = await addUser(ctx, owner, 'boss@example.com', 'admin');
    const cli = harness(ctx);

    expect(await cli.run('disable', 'owner@example.com')).toBe(EXIT_OK);

    expect(await userRow(ctx, 'owner@example.com')).toMatchObject({ disabled_at: expect.any(String) });
    expect((await get(ctx, boss.cookie, USERS_URL)).statusCode).toBe(200);
    expect((await get(ctx, owner, USERS_URL)).statusCode).toBe(303);
  });
});

describe('users role', () => {
  it('sets a role, and refuses a bad role, a missing one, or demoting the last admin', async () => {
    const ctx = await createApp();
    const owner = await claimOwner(ctx);
    await addUser(ctx, owner, 'ana@example.com');
    const cli = harness(ctx);

    expect(await cli.run('role', 'ana@example.com', 'admin')).toBe(EXIT_OK);
    expect(cli.out.join('\n')).toBe('"ana@example.com" is now admin.');
    expect(await userRow(ctx, 'ana@example.com')).toMatchObject({ role: 'admin' });

    expect(await cli.run('role', 'ana@example.com', 'owner')).toBe(EXIT_FAILURE);
    expect(await cli.run('role', 'ana@example.com')).toBe(EXIT_FAILURE);
    expect(await cli.run('role', 'ana@example.com', 'member')).toBe(EXIT_OK);

    expect(await cli.run('role', 'owner@example.com', 'member')).toBe(EXIT_FAILURE);
    expect(cli.err.join('\n')).toContain('last_admin');
    expect(await userRow(ctx, 'owner@example.com')).toMatchObject({ role: 'admin' });
  });
});

describe('a person who has not added an e-mail', () => {
  it('is still managed by their username', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx);
    expect(await cli.run('invite', 'ana@example.com')).toBe(EXIT_OK);
    await useOldUsername(ctx, 'ana@example.com', 'ana');

    for (const args of [['disable'], ['enable'], ['role', 'admin'], ['reissue']]) {
      const [command = '', ...rest] = args;
      expect(await cli.run(command, 'ana', ...rest), command).toBe(EXIT_OK);
    }
  });
});

describe('what the terminal does not need', () => {
  it('asks for no password anywhere — the operator holds the database key', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const cli = harness(ctx);
    // `readPasswordFromStdin` throws if any command reaches for it.
    for (const args of [
      ['invite', 'ana@example.com'],
      ['reissue', 'ana@example.com'],
      ['disable', 'ana@example.com'],
      ['enable', 'ana@example.com'],
      ['role', 'ana@example.com', 'admin'],
    ]) {
      expect(await cli.run(...args)).toBe(EXIT_OK);
    }
  });
});
