import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientConfigs } from '../../../../../src/controllers/deps.js';
import { EXIT_FAILURE, EXIT_OK } from '../../../../../src/diplomat/cli/io.js';
import { runSetup as runSetupFor } from '../../../../../src/diplomat/cli/commands/setup.js';
import { clientConfigs } from '../../../../../src/diplomat/client-config/clients.js';
import { STDIO_ENTRY, VSCODE_ENTRY } from '../../../../../src/diplomat/client-config/merge.js';

/** The I/O `setup` prints through, captured. */
const captureIo = (clients: ClientConfigs) => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (line: string) => out.push(line), err: (line: string) => err.push(line), clients } };
};

const runSetup = (tool: string | undefined, profile?: string) => {
  const captured = captureIo(clientConfigs);
  return { exit: runSetupFor(captured.io, tool, profile), out: captured.out, err: captured.err };
};

/** The setup command bound to the real client config files — imported fresh, so a test that mocks `node:os` first
 *  gets its home directory. */
const importSetup = async () => {
  const { runSetup: run, runGuidedSetup: runGuided } =
    await import('../../../../../src/diplomat/cli/commands/setup.js');
  const { clientConfigs: clients } = await import('../../../../../src/diplomat/client-config/clients.js');
  const { io, out, err } = captureIo(clients);
  return {
    out,
    err,
    runSetup: (tool: string | undefined, profile?: string): number => run(io, tool, profile),
    runSetupWithConfig: (tool: string): number => run(io, tool, undefined, true),
    /** `setup <tool>`: a plugin client gets the plugin's commands. */
    runGuidedSetup: (
      tool: string | undefined,
      claimOwner: () => Promise<number>,
      signIn?: (profile: string) => Promise<number | undefined>,
      profile?: string,
    ) => runGuided(io, tool, claimOwner, signIn, profile),
    /** `setup <tool> --config`: every client writes its config file. */
    runGuidedConfigSetup: (
      tool: string | undefined,
      claimOwner: () => Promise<number>,
      signIn?: (profile: string) => Promise<number | undefined>,
      profile?: string,
    ) => runGuided(io, tool, claimOwner, signIn, profile, true),
  };
};

describe('runSetup', () => {
  let originalCwd = '';
  let homeDir = '';

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCwd) process.chdir(originalCwd);
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
    vi.doUnmock('node:os');
    vi.resetModules();
  });

  it('lists the plugin clients apart from the config-file clients in the help', () => {
    const { exit, out, err } = runSetup(undefined);

    expect(exit).toBe(0);
    const [help = ''] = out;
    const pluginClients = help.indexOf('Plugin clients');
    const configClients = help.indexOf('Config-file clients');
    expect(pluginClients).toBeGreaterThan(-1);
    expect(configClients).toBeGreaterThan(pluginClients);
    ['claude-code', 'copilot', 'vscode', 'codex'].forEach((tool) => {
      expect(help.indexOf(`  ${tool} `)).toBeGreaterThan(pluginClients);
      expect(help.indexOf(`  ${tool} `)).toBeLessThan(configClients);
    });
    ['claude-desktop', 'antigravity', 'opencode'].forEach((tool) =>
      expect(help.indexOf(`  ${tool} `)).toBeGreaterThan(configClients),
    );
    expect(help).toContain('--config');
    expect(help).toContain('--remove-config');
    expect(err).toEqual([]);
  });

  it('prints a platform-agnostic Claude Desktop restart instruction', async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-'));
    originalCwd = process.cwd();
    process.chdir(homeDir);

    vi.resetModules();
    vi.doMock('node:os', () => ({ homedir: () => homeDir }));

    const { runSetup: runSetupWithMockedHome, out } = await importSetup();

    expect(runSetupWithMockedHome('claude-desktop')).toBe(0);

    expect(out).toContain('  Fully quit and reopen Claude Desktop to apply.');
    expect(out.join('\n')).not.toContain('Cmd+Q');
  });
});

describe('runGuidedSetup --config (claim the owner, then write the config)', () => {
  let originalCwd = '';
  let homeDir = '';

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCwd) process.chdir(originalCwd);
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
    vi.doUnmock('node:os');
    vi.resetModules();
  });

  const loadWithHome = async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-'));
    originalCwd = process.cwd();
    process.chdir(homeDir);
    vi.resetModules();
    vi.doMock('node:os', () => ({ homedir: () => homeDir }));
    return importSetup();
  };

  const claudeCodeConfig = () => join(homeDir, '.claude', 'mcp.json');

  it('claims first and then writes the client config', async () => {
    const { runGuidedConfigSetup } = await loadWithHome();
    const order: string[] = [];
    const claim = vi.fn(async () => {
      order.push(existsSync(claudeCodeConfig()) ? 'config-first' : 'claim');
      return EXIT_OK;
    });

    expect(await runGuidedConfigSetup('claude-code', claim)).toBe(0);

    expect(order).toEqual(['claim']);
    expect(JSON.parse(readFileSync(claudeCodeConfig(), 'utf8'))).toEqual({ mcpServers: { patty: STDIO_ENTRY } });
  });

  it('writes no config at all when the claim fails (no terminal, bad input…)', async () => {
    const { runGuidedConfigSetup } = await loadWithHome();
    expect(await runGuidedConfigSetup('claude-code', async () => EXIT_FAILURE)).toBe(1);
    expect(existsSync(claudeCodeConfig())).toBe(false);
  });

  it('is safe to re-run: the claim step may skip, and the config merges idempotently', async () => {
    const { runGuidedConfigSetup } = await loadWithHome();
    mkdirSync(join(homeDir, '.claude'), { recursive: true });
    writeFileSync(claudeCodeConfig(), JSON.stringify({ mcpServers: { other: { command: 'x' } }, theme: 'dark' }));

    await runGuidedConfigSetup('claude-code', async () => EXIT_OK);
    const once = readFileSync(claudeCodeConfig(), 'utf8');
    await runGuidedConfigSetup('claude-code', async () => EXIT_OK);

    expect(readFileSync(claudeCodeConfig(), 'utf8')).toBe(once);
    expect(JSON.parse(once)).toEqual({
      mcpServers: { other: { command: 'x' }, patty: STDIO_ENTRY },
      theme: 'dark',
    });
  });

  it.each([
    [undefined, 0],
    ['no-such-tool', 1],
  ] as const)('never claims for help or an unknown tool (%s)', async (tool, exitCode) => {
    const { runGuidedConfigSetup, err } = await loadWithHome();
    const claim = vi.fn(async () => EXIT_OK);

    expect(await runGuidedConfigSetup(tool, claim)).toBe(exitCode);
    expect(claim).not.toHaveBeenCalled();
    expect(existsSync(claudeCodeConfig())).toBe(false);
    expect(err.length > 0).toBe(exitCode === 1);
  });

  it('documents the owner login and the scripted flags in the help', async () => {
    const { runSetup, out } = await loadWithHome();
    expect(runSetup(undefined)).toBe(0);
    expect(out.join('\n')).toContain('--password-stdin');
    expect(out.join('\n')).toContain('--username');
  });
});

describe('runGuidedSetup --config — the sign-in step (ADR-034 §5.3)', () => {
  let originalCwd = '';
  let homeDir = '';

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCwd) process.chdir(originalCwd);
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
    vi.doUnmock('node:os');
    vi.resetModules();
  });

  const loadWithHome = async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-'));
    originalCwd = process.cwd();
    process.chdir(homeDir);
    vi.resetModules();
    vi.doMock('node:os', () => ({ homedir: () => homeDir }));
    return importSetup();
  };

  const claudeCodeConfig = () => join(homeDir, '.claude', 'mcp.json');

  it('offers to sign in after the claim and the config, with the client’s profile', async () => {
    const { runGuidedConfigSetup } = await loadWithHome();
    const order: string[] = [];
    const claim = async () => {
      order.push('claim');
      return EXIT_OK;
    };
    const signIn = vi.fn(async (profile: string) => {
      order.push(existsSync(claudeCodeConfig()) ? `sign-in:${profile}` : 'sign-in-before-config');
      return undefined;
    });

    expect(await runGuidedConfigSetup('claude-code', claim, signIn)).toBe(0);

    expect(order).toEqual(['claim', 'sign-in:default']);
  });

  it('writes PATTY_PROFILE into the entry and signs in as that profile when one is chosen', async () => {
    const { runGuidedConfigSetup } = await loadWithHome();
    const signIn = vi.fn(async () => undefined);

    await runGuidedConfigSetup('claude-code', async () => EXIT_OK, signIn, 'work');

    expect(JSON.parse(readFileSync(claudeCodeConfig(), 'utf8'))).toEqual({
      mcpServers: { patty: { ...STDIO_ENTRY, env: { PATTY_PROFILE: 'work' } } },
    });
    expect(signIn).toHaveBeenCalledWith('work');
  });

  it('puts the profile in the VS Code entry and in the Codex snippet too', async () => {
    const { runGuidedConfigSetup, out } = await loadWithHome();

    await runGuidedConfigSetup(
      'copilot',
      async () => EXIT_OK,
      async () => undefined,
      'work',
    );
    expect(JSON.parse(readFileSync(join(homeDir, '.vscode', 'mcp.json'), 'utf8'))).toEqual({
      servers: { patty: { ...VSCODE_ENTRY, env: { PATTY_PROFILE: 'work' } } },
    });

    await runGuidedConfigSetup(
      'codex',
      async () => EXIT_OK,
      async () => undefined,
      'work',
    );
    expect(out.join('\n')).toContain('"env": { "PATTY_PROFILE": "work" }');
  });

  it('writes no env at all for the default profile', async () => {
    const { runGuidedConfigSetup } = await loadWithHome();
    await runGuidedConfigSetup(
      'claude-code',
      async () => EXIT_OK,
      async () => undefined,
    );
    expect(JSON.parse(readFileSync(claudeCodeConfig(), 'utf8')).mcpServers.patty).not.toHaveProperty('env');
  });

  it('does not offer a sign-in when the claim failed', async () => {
    const { runGuidedConfigSetup } = await loadWithHome();
    const signIn = vi.fn(async () => undefined);
    expect(await runGuidedConfigSetup('claude-code', async () => EXIT_FAILURE, signIn)).toBe(1);
    expect(signIn).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 0],
    ['no-such-tool', 1],
  ] as const)('does not offer a sign-in for help or an unknown tool (%s)', async (tool, exitCode) => {
    const { runGuidedConfigSetup } = await loadWithHome();
    const signIn = vi.fn(async () => undefined);
    expect(await runGuidedConfigSetup(tool, async () => EXIT_OK, signIn)).toBe(exitCode);
    expect(signIn).not.toHaveBeenCalled();
  });

  it('documents --profile and the pinned command in the help', async () => {
    const { runSetup, out } = await loadWithHome();
    expect(runSetup(undefined)).toBe(0);
    expect(out.join('\n')).toContain('--profile <name>');
    expect(out.join('\n')).toContain('npx @rfc0/patty@latest setup');
  });
});

describe('runGuidedSetup --config — a client config that cannot be read or written', () => {
  let originalCwd = '';
  let homeDir = '';

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCwd) process.chdir(originalCwd);
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
    vi.doUnmock('node:os');
    vi.resetModules();
  });

  it('prints the message on stderr and answers exit code 1, with no sign-in offered and no process.exit', async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-'));
    originalCwd = process.cwd();
    process.chdir(homeDir);
    vi.resetModules();
    vi.doMock('node:os', () => ({ homedir: () => homeDir }));
    const exit = vi.spyOn(process, 'exit');
    const configPath = join(homeDir, '.claude', 'mcp.json');
    mkdirSync(configPath, { recursive: true }); // a directory where the file should be: reading it fails (EISDIR)
    const { runGuidedConfigSetup, out, err } = await importSetup();
    const signIn = vi.fn(async () => undefined);

    expect(await runGuidedConfigSetup('claude-code', async () => EXIT_OK, signIn)).toBe(1);

    expect(err).toHaveLength(1);
    expect(err[0]).toMatch(/^patty setup: failed to read .*mcp\.json: EISDIR:/);
    expect(out).toEqual(['Setting up PATTY MCP for Claude Code (CLI)...']);
    expect(signIn).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('runSetup — help and an unknown tool', () => {
  it('help prints on out and is EXIT_OK; it touches nothing and never ends the process', () => {
    const exit = vi.spyOn(process, 'exit');
    const { exit: code, out, err } = runSetup(undefined);
    expect(code).toBe(0);
    expect(out).toHaveLength(1);
    expect(err).toEqual([]);
    expect(exit).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('an unknown tool prints the message on err and is EXIT_FAILURE, without ending the process', () => {
    const exit = vi.spyOn(process, 'exit');
    const { exit: code, out, err } = runSetup('no-such-tool');
    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err).toEqual(['patty setup: unknown tool "no-such-tool"\n\nRun without arguments to see available tools.']);
    expect(exit).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('runGuidedSetup --config — everything a successful setup prints, in order', () => {
  let originalCwd = '';
  let homeDir = '';

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCwd) process.chdir(originalCwd);
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
    vi.doUnmock('node:os');
    vi.resetModules();
  });

  it('says Setting up…, Updated…, the next step, then Done. — all on out, nothing on err', async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-'));
    originalCwd = process.cwd();
    process.chdir(homeDir);
    vi.resetModules();
    vi.doMock('node:os', () => ({ homedir: () => homeDir }));
    const log = vi.spyOn(console, 'log');
    const { runGuidedConfigSetup, out, err } = await importSetup();

    expect(await runGuidedConfigSetup('claude-code', async () => EXIT_OK)).toBe(0);

    expect(out).toEqual([
      'Setting up PATTY MCP for Claude Code (CLI)...',
      `  Updated: ${join(homeDir, '.claude', 'mcp.json')}`,
      '  Verify with: claude mcp list',
      `  Installed skill: ${join(homeDir, '.claude', 'skills', 'patty-dashboard', 'SKILL.md')}`,
      `  Installed skill: ${join(homeDir, '.claude', 'skills', 'patty-tour', 'SKILL.md')}`,
      'Done.',
    ]);
    expect(err).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('puts a replaced-config warning on err, ahead of the lines on out', async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-'));
    originalCwd = process.cwd();
    process.chdir(homeDir);
    vi.resetModules();
    vi.doMock('node:os', () => ({ homedir: () => homeDir }));
    mkdirSync(join(homeDir, '.claude'), { recursive: true });
    writeFileSync(join(homeDir, '.claude', 'mcp.json'), '[]', 'utf8');
    const { runGuidedConfigSetup, out, err } = await importSetup();

    expect(await runGuidedConfigSetup('claude-code', async () => EXIT_OK)).toBe(0);

    expect(err).toEqual([expect.stringMatching(/mcp\.json does not contain a JSON object at the root/)]);
    expect(out).toHaveLength(6);
  });
  it('keeps the replaced-config warning when installing a skill then fails', async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-'));
    originalCwd = process.cwd();
    process.chdir(homeDir);
    vi.resetModules();
    vi.doMock('node:os', () => ({ homedir: () => homeDir }));
    mkdirSync(join(homeDir, '.claude'), { recursive: true });
    writeFileSync(join(homeDir, '.claude', 'mcp.json'), '[]', 'utf8');
    mkdirSync(join(homeDir, '.claude', 'skills', 'patty-dashboard', 'SKILL.md'), { recursive: true });
    const { runGuidedConfigSetup, out, err } = await importSetup();

    expect(await runGuidedConfigSetup('claude-code', async () => EXIT_OK)).toBe(EXIT_FAILURE);

    expect(err[0]).toMatch(/mcp\.json does not contain a JSON object at the root/);
    expect(err[1]).toMatch(/failed to read .*SKILL\.md/);
    expect(out).toEqual(['Setting up PATTY MCP for Claude Code (CLI)...']);
  });
});
