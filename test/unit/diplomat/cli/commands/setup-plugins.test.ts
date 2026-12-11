import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXIT_FAILURE, EXIT_OK, type CliIo } from '../../../../../src/diplomat/cli/io.js';
import { STDIO_ENTRY, VSCODE_ENTRY } from '../../../../../src/diplomat/client-config/merge.js';
import { leftUnchangedNotOwn, SKILL_POINTER_MARKER } from '../../../../../src/models/client-config.js';
import { SetupOptionsSchema } from '../../../../../src/wire/in/cli.js';

let homeDir = '';
let workDir = '';
let originalCwd = '';

afterEach(() => {
  vi.restoreAllMocks();
  if (originalCwd) process.chdir(originalCwd);
  [homeDir, workDir].filter(Boolean).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  vi.doUnmock('node:os');
  vi.resetModules();
});

/** `setup` bound to a fresh home and working directory, with a claim that always succeeds. */
const loadSetup = async () => {
  homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-plugins-home-'));
  workDir = mkdtempSync(join(tmpdir(), 'patty-setup-plugins-work-'));
  originalCwd = process.cwd();
  process.chdir(workDir);
  vi.resetModules();
  vi.doMock('node:os', () => ({ homedir: () => homeDir }));
  const setup = await import('../../../../../src/diplomat/cli/commands/setup.js');
  const { clientConfigs } = await import('../../../../../src/diplomat/client-config/clients.js');
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line), clients: clientConfigs };
  const claim = vi.fn(async () => EXIT_OK);
  const signIn = vi.fn(async () => undefined);
  return {
    out,
    err,
    claim,
    signIn,
    install: (tool: string, profile?: string) => setup.runGuidedSetup(io, tool, claim, signIn, profile),
    installWithConfig: (tool: string, profile?: string) => setup.runGuidedSetup(io, tool, claim, signIn, profile, true),
    command: (...args: string[]) => setup.runSetupCommand(args, io as unknown as CliIo),
  };
};

const claudeConfig = () => join(homeDir, '.claude', 'mcp.json');
const vscodeConfig = () => join(workDir, '.vscode', 'mcp.json');
const codexConfig = () => join(homeDir, '.codex', 'config.toml');
const skillFile = (directory: string) => join(homeDir, '.claude', 'skills', directory, 'SKILL.md');
const readConfig = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

const writeFile = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
};
const writeConfig = (path: string, config: unknown) => writeFile(path, JSON.stringify(config));

const configInstead = (tool: string) =>
  `  Plugins turned off? \`npx @rfc0/patty@latest setup ${tool} --config\` writes the config file instead.`;

describe('setup <plugin client> prints the plugin commands and writes nothing', () => {
  it.each([
    [
      'claude-code',
      'Claude Code (CLI)',
      [
        '  Run these two commands in your terminal:',
        '    claude plugin marketplace add RafaelFCarneiro/patty-marketplace',
        '    claude plugin install patty@patty',
      ],
    ],
    [
      'copilot',
      'GitHub Copilot CLI',
      [
        '  Run these two commands in your terminal:',
        '    copilot plugin marketplace add RafaelFCarneiro/patty-marketplace',
        '    copilot plugin install patty@patty',
      ],
    ],
    [
      'vscode',
      'VS Code',
      [
        '  Open this link; VS Code asks you to confirm:',
        '    vscode://chat-plugin/install?source=RafaelFCarneiro%2Fpatty-marketplace&plugin=patty',
      ],
    ],
    [
      'codex',
      'OpenAI Codex',
      [
        '  Run these two commands in your terminal:',
        '    codex plugin marketplace add RafaelFCarneiro/patty-marketplace',
        '    codex plugin add patty@patty',
      ],
    ],
  ])('%s', async (tool, label, steps) => {
    const { install, out, err, claim, signIn } = await loadSetup();

    expect(await install(tool)).toBe(EXIT_OK);

    expect(out).toEqual([`Installing PATTY in ${label} as a plugin...`, ...steps, configInstead(tool), 'Done.']);
    expect(err).toEqual([]);
    expect(readdirSync(homeDir)).toEqual([]);
    expect(readdirSync(workDir)).toEqual([]);
    expect(claim).toHaveBeenCalledOnce();
    expect(signIn).toHaveBeenCalledWith('default');
  });
});

describe('setup <plugin client> --config writes the config file as before', () => {
  it('claude-code writes its entry and the skill pointers', async () => {
    const { installWithConfig, out } = await loadSetup();
    expect(await installWithConfig('claude-code')).toBe(EXIT_OK);
    expect(readConfig(claudeConfig())).toEqual({ mcpServers: { patty: STDIO_ENTRY } });
    expect(readFileSync(skillFile('patty-tour'), 'utf8')).toContain(SKILL_POINTER_MARKER);
    expect(out[0]).toBe('Setting up PATTY MCP for Claude Code (CLI)...');
  });

  it.each(['copilot', 'vscode'])('%s writes .vscode/mcp.json in the working directory', async (tool) => {
    const { installWithConfig } = await loadSetup();
    expect(await installWithConfig(tool)).toBe(EXIT_OK);
    expect(readConfig(vscodeConfig())).toEqual({ servers: { patty: VSCODE_ENTRY } });
  });

  it('codex prints the snippet to paste, and writes nothing', async () => {
    const { installWithConfig, out } = await loadSetup();
    expect(await installWithConfig('codex')).toBe(EXIT_OK);
    expect(out.join('\n')).toContain('"args": ["-y", "@rfc0/patty@latest"]');
    expect(readdirSync(homeDir)).toEqual([]);
  });

  it('takes a profile with --config, and refuses one without it before claiming', async () => {
    const { install, installWithConfig, err, claim } = await loadSetup();

    expect(await install('claude-code', 'work')).toBe(EXIT_FAILURE);
    expect(err).toEqual([
      'patty setup: --profile is written into the config file, and the plugin has none: run ' +
        '`npx @rfc0/patty@latest setup claude-code --config --profile <name>`',
    ]);
    expect(claim).not.toHaveBeenCalled();

    expect(await installWithConfig('claude-code', 'work')).toBe(EXIT_OK);
    expect(readConfig(claudeConfig())).toEqual({
      mcpServers: { patty: { ...STDIO_ENTRY, env: { PATTY_PROFILE: 'work' } } },
    });
  });
});

describe('setup <plugin client> reports what would run PATTY twice', () => {
  const twice = (label: string) => `, or ${label} runs PATTY twice and shows every tool twice.`;

  it('names PATTY’s own entry and skill pointers, and the command that takes them out', async () => {
    const { install, installWithConfig, out } = await loadSetup();
    await installWithConfig('claude-code');
    out.length = 0;

    await install('claude-code');

    expect(out.slice(4, -2)).toEqual([
      `  PATTY's own patty entry is still at ${claudeConfig()}`,
      `  PATTY's own skill is still at ${skillFile('patty-dashboard')}`,
      `  PATTY's own skill is still at ${skillFile('patty-tour')}`,
      `  Take them out with \`npx @rfc0/patty@latest setup claude-code --remove-config\`${twice('Claude Code (CLI)')}`,
    ]);
  });

  it('counts an entry with only the profile setup wrote as PATTY’s own', async () => {
    const { install, out } = await loadSetup();
    writeConfig(vscodeConfig(), { servers: { patty: { ...VSCODE_ENTRY, env: { PATTY_PROFILE: 'work' } } } });
    await install('vscode');
    expect(out).toContain(`  PATTY's own patty entry is still at ${vscodeConfig()}`);
  });

  it('asks the person to remove a patty entry setup did not write', async () => {
    const { install, out } = await loadSetup();
    writeConfig(vscodeConfig(), { servers: { patty: { type: 'http', url: 'http://127.0.0.1:3001/mcp' } } });
    await install('copilot');
    expect(out.slice(4, -2)).toEqual([
      `  A patty entry that setup did not write is at ${vscodeConfig()}: remove it yourself${twice('GitHub Copilot CLI')}`,
    ]);
  });

  it('finds a patty server in Codex’s config.toml, which is always the person’s', async () => {
    const { install, out } = await loadSetup();
    writeFile(codexConfig(), '[mcp_servers.other]\ncommand = "x"\n\n[mcp_servers.patty]\ncommand = "npx"\n');
    await install('codex');
    expect(out.slice(4, -2)).toEqual([
      `  A patty entry that setup did not write is at ${codexConfig()}: remove it yourself${twice('OpenAI Codex')}`,
    ]);
  });

  it('says nothing of a skill of the person’s own or of a file it cannot read', async () => {
    const { install, out } = await loadSetup();
    writeFile(skillFile('patty-tour'), 'my own tour');
    mkdirSync(claudeConfig(), { recursive: true });
    expect(await install('claude-code')).toBe(EXIT_OK);
    expect(out).toHaveLength(6);
  });
});

describe('setup <plugin client> --remove-config', () => {
  it('removes only PATTY’s own entry and pointers, leaving the person’s', async () => {
    const { command, out } = await loadSetup();
    const demo = { command: 'npx', args: ['-y', '@rfc0/patty@latest'], env: { PATTY_DEMO: '1' } };
    writeConfig(claudeConfig(), { mcpServers: { patty: STDIO_ENTRY, other: { command: 'x' }, 'patty-demo': demo } });
    writeFile(skillFile('patty-dashboard'), `${SKILL_POINTER_MARKER}\npointer`);
    writeFile(skillFile('patty-tour'), 'my own tour');

    expect(await command('claude-code', '--remove-config')).toBe(EXIT_OK);

    expect(readConfig(claudeConfig())).toEqual({ mcpServers: { other: { command: 'x' }, 'patty-demo': demo } });
    expect(existsSync(skillFile('patty-dashboard'))).toBe(false);
    expect(readFileSync(skillFile('patty-tour'), 'utf8')).toBe('my own tour');
    expect(out).toEqual([
      "Taking PATTY's own config entry and skills out of Claude Code (CLI)...",
      `  Removed patty from ${claudeConfig()}`,
      `  Removed skill: ${skillFile('patty-dashboard')}`,
      leftUnchangedNotOwn(skillFile('patty-tour')),
      'Done.',
    ]);
  });

  it('leaves a patty entry setup did not write', async () => {
    const { command, out } = await loadSetup();
    const mine = { servers: { patty: { type: 'http', url: 'http://127.0.0.1:3001/mcp' } } };
    writeConfig(vscodeConfig(), mine);
    expect(await command('vscode', '--remove-config')).toBe(EXIT_OK);
    expect(readConfig(vscodeConfig())).toEqual(mine);
    expect(out[1]).toBe(leftUnchangedNotOwn(vscodeConfig()));
  });

  it('never edits Codex’s config.toml', async () => {
    const { command, out } = await loadSetup();
    const toml = '[mcp_servers.patty]\ncommand = "npx"\n';
    writeFile(codexConfig(), toml);
    expect(await command('codex', '--remove-config')).toBe(EXIT_OK);
    expect(readFileSync(codexConfig(), 'utf8')).toBe(toml);
    expect(out[1]).toBe(leftUnchangedNotOwn(codexConfig()));
  });

  it('says there is nothing to remove, and creates no file', async () => {
    const { command, out } = await loadSetup();
    expect(await command('copilot', '--remove-config')).toBe(EXIT_OK);
    expect(out[1]).toBe(`  No patty entry in ${vscodeConfig()}`);
    expect(existsSync(vscodeConfig())).toBe(false);
  });

  it('refuses a file that is not a JSON object, leaving it as it was', async () => {
    const { command, err } = await loadSetup();
    writeFile(claudeConfig(), '[]');
    expect(await command('claude-code', '--remove-config')).toBe(EXIT_FAILURE);
    expect(err).toEqual([expect.stringMatching(/^patty setup: failed to read .*mcp\.json: does not contain/)]);
    expect(readFileSync(claudeConfig(), 'utf8')).toBe('[]');
  });

  it.each(['claude-desktop', 'antigravity', 'opencode'])(
    'removes nothing from %s, a config-file client',
    async (tool) => {
      const { command, out } = await loadSetup();
      expect(await command(tool, '--remove-config')).toBe(EXIT_OK);
      expect(out).toEqual([expect.stringContaining('runs PATTY from its config file, with no plugin to replace it')]);
    },
  );

  it('is a flag to use alone; --config does not go with the demo entry', () => {
    expect(SetupOptionsSchema.parse({ 'remove-config': true }).removeConfig).toBe(true);
    expect(SetupOptionsSchema.parse({ config: true, profile: 'work' })).toMatchObject({ config: true });
    expect(SetupOptionsSchema.safeParse({ 'remove-config': true, config: true }).success).toBe(false);
    expect(SetupOptionsSchema.safeParse({ 'remove-config': true, username: 'ana' }).success).toBe(false);
    expect(SetupOptionsSchema.safeParse({ demo: true, config: true }).success).toBe(false);
  });
});

describe('the config-file clients are unchanged', () => {
  it.each([
    ['claude-desktop', 'Claude Desktop'],
    ['antigravity', 'Google Antigravity'],
    ['opencode', 'OpenCode'],
  ])('setup %s writes its config file, with or without --config', async (tool, label) => {
    const { install, installWithConfig, out } = await loadSetup();
    expect(await install(tool)).toBe(EXIT_OK);
    expect(out[0]).toBe(`Setting up PATTY MCP for ${label}...`);
    expect(out[1]).toMatch(/^ {2}Updated: /);
    const written = readFileSync(out[1]!.replace('  Updated: ', ''), 'utf8');

    expect(await installWithConfig(tool)).toBe(EXIT_OK);
    expect(readFileSync(out[1]!.replace('  Updated: ', ''), 'utf8')).toBe(written);
  });
});
