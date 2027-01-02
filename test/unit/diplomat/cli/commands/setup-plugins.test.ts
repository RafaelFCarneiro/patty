import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXIT_FAILURE, EXIT_OK, type CliIo } from '../../../../../src/diplomat/cli/io.js';
import {
  COPILOT_ENTRY,
  OPENCODE_ENTRY,
  STDIO_ENTRY,
  VSCODE_ENTRY,
} from '../../../../../src/diplomat/client-config/merge.js';
import { leftUnchangedNotOwn, SKILL_POINTER_MARKER } from '../../../../../src/models/client-config.js';
import { SetupOptionsSchema } from '../../../../../src/wire/in/cli.js';

let homeDir = '';
let workDir = '';
let originalCwd = '';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (originalCwd) process.chdir(originalCwd);
  [homeDir, workDir].filter(Boolean).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  vi.doUnmock('node:os');
  vi.doUnmock('../../../../../src/diplomat/cli/commands/auth.js');
  vi.doUnmock('../../../../../src/diplomat/cli/commands/login.js');
  vi.resetModules();
});

/** `setup` bound to a fresh home and working directory. The owner claim and the sign-in offer are stubbed: `install`
 *  takes them as arguments, and `command` (the parsed argv) gets them from mocked modules. */
const loadSetup = async () => {
  homeDir = mkdtempSync(join(tmpdir(), 'patty-setup-ph-'));
  workDir = mkdtempSync(join(tmpdir(), 'patty-setup-pw-'));
  originalCwd = process.cwd();
  process.chdir(workDir);
  vi.stubEnv('CODEX_HOME', undefined);
  vi.stubEnv('COPILOT_HOME', undefined);
  vi.stubEnv('XDG_CONFIG_HOME', undefined);
  vi.resetModules();
  vi.doMock('node:os', () => ({ homedir: () => homeDir }));
  const claim = vi.fn(async () => EXIT_OK);
  const signIn = vi.fn(async () => undefined);
  vi.doMock('../../../../../src/diplomat/cli/commands/auth.js', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    ensureOwnerClaimed: claim,
  }));
  vi.doMock('../../../../../src/diplomat/cli/commands/login.js', () => ({ offerSignIn: signIn }));
  const setup = await import('../../../../../src/diplomat/cli/commands/setup.js');
  const { clientConfigs } = await import('../../../../../src/diplomat/client-config/clients.js');
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line), clients: clientConfigs };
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
const copilotConfig = () => join(homeDir, '.copilot', 'mcp-config.json');
const claudeJson = () => join(homeDir, '.claude.json');
const skillFile = (directory: string) => join(homeDir, '.claude', 'skills', directory, 'SKILL.md');
const readConfig = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

const writeFile = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
};
const writeConfig = (path: string, config: unknown) => writeFile(path, JSON.stringify(config));

/** Codex's `--config` prints the entry to paste; every other plugin client's writes its file. */
const configInstead = (tool: string) =>
  `  Plugins turned off? \`npx @rfc0/patty@latest setup ${tool} --config\` ` +
  `${tool === 'codex' ? 'prints the config entry to paste' : 'writes the config file'} instead.`;
const twice = (label: string) => `  Otherwise ${label} runs PATTY twice and shows every tool twice.`;
const takeOut = (tool: string) =>
  `  Take PATTY's own out with \`npx @rfc0/patty@latest setup ${tool} --remove-config\`.`;
const notWritten = (path: string) => `  A patty entry that setup did not write is at ${path}: remove it yourself.`;
const claudeMcpAdded = (where: string, scope: string) =>
  `  A patty entry that setup did not write is at ${where}: remove it with \`claude mcp remove patty --scope ${scope}\`.`;

/** What the client still holds of PATTY, as `setup` reports it. */
const findings = (out: readonly string[]) =>
  out.filter((line) => /^ {2}(PATTY's own|A patty entry|Take PATTY|Otherwise)/.test(line));

const PLUGIN_CLIENTS = [
  [
    'claude-code',
    'Claude Code (CLI)',
    [
      '  Run these commands in your terminal:',
      '    claude plugin marketplace add RafaelFCarneiro/patty-marketplace',
      '    claude plugin install patty@patty',
    ],
  ],
  [
    'copilot',
    'GitHub Copilot CLI',
    [
      '  Run these commands in your terminal:',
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
      '  Run this command in your terminal:',
      '    codex plugin marketplace add RafaelFCarneiro/patty-marketplace',
      '  Then, in Codex: /plugins → PATTY → patty → Install plugin',
    ],
  ],
] as const;

describe('setup <plugin client> prints the plugin commands and writes nothing', () => {
  it.each(PLUGIN_CLIENTS)('%s', async (tool, label, steps) => {
    const { command, out, err, claim, signIn } = await loadSetup();

    expect(await command(tool)).toBe(EXIT_OK);

    expect(out).toEqual([`Installing PATTY in ${label} as a plugin...`, ...steps, configInstead(tool), 'Done.']);
    expect(err).toEqual([]);
    expect(readdirSync(homeDir)).toEqual([]);
    expect(readdirSync(workDir)).toEqual([]);
    expect(claim).toHaveBeenCalledOnce();
    expect(signIn).toHaveBeenCalledWith(expect.anything(), 'default');
  });

  it('prints the client’s own name, however it was typed', async () => {
    const { install, out } = await loadSetup();
    await install(' Claude-Code ');
    expect(out).toContain(configInstead('claude-code'));
  });

  it('prints nothing more when the owner claim fails', async () => {
    const { install, out, claim } = await loadSetup();
    claim.mockResolvedValueOnce(EXIT_FAILURE);
    expect(await install('copilot')).toBe(EXIT_FAILURE);
    expect(out).toEqual([]);
  });
});

describe('setup <plugin client> --config writes the config file as before', () => {
  it('claude-code writes its entry and the skill pointers', async () => {
    const { command, out } = await loadSetup();
    expect(await command('claude-code', '--config')).toBe(EXIT_OK);
    expect(readConfig(claudeConfig())).toEqual({ mcpServers: { patty: STDIO_ENTRY } });
    expect(readFileSync(skillFile('patty-tour'), 'utf8')).toContain(SKILL_POINTER_MARKER);
    expect(out[0]).toBe('Setting up PATTY MCP for Claude Code (CLI)...');
    expect(out.join('\n')).not.toContain('plugin');
  });

  it('vscode writes .vscode/mcp.json in the working directory', async () => {
    const { command } = await loadSetup();
    expect(await command('vscode', '--config')).toBe(EXIT_OK);
    expect(readConfig(vscodeConfig())).toEqual({ servers: { patty: VSCODE_ENTRY } });
  });

  it('copilot writes Copilot CLI’s own servers file, keeping the other servers, and not the VS Code one', async () => {
    const { command } = await loadSetup();
    writeConfig(copilotConfig(), { mcpServers: { other: { command: 'x' } }, theme: 'dark' });
    expect(await command('copilot', '--config')).toBe(EXIT_OK);
    expect(readConfig(copilotConfig())).toEqual({
      mcpServers: { other: { command: 'x' }, patty: COPILOT_ENTRY },
      theme: 'dark',
    });
    expect(existsSync(vscodeConfig())).toBe(false);
  });

  it('copilot writes under COPILOT_HOME', async () => {
    const { installWithConfig } = await loadSetup();
    const copilotHome = join(homeDir, 'elsewhere');
    vi.stubEnv('COPILOT_HOME', copilotHome);
    expect(await installWithConfig('copilot', 'work')).toBe(EXIT_OK);
    expect(readConfig(join(copilotHome, 'mcp-config.json'))).toEqual({
      mcpServers: { patty: { ...COPILOT_ENTRY, env: { PATTY_PROFILE: 'work' } } },
    });
  });

  it('codex prints the snippet to paste, and writes nothing', async () => {
    const { command, out } = await loadSetup();
    expect(await command('codex', '--config')).toBe(EXIT_OK);
    expect(out.join('\n')).toContain('"args": ["-y", "@rfc0/patty@latest"]');
    expect(readdirSync(homeDir)).toEqual([]);
  });

  it.each(['claude-code', 'copilot', 'vscode', 'codex'])(
    '%s takes a profile only with --config, and refuses one without it before claiming',
    async (tool) => {
      const { install, installWithConfig, err, claim } = await loadSetup();

      expect(await install(tool, 'work')).toBe(EXIT_FAILURE);
      expect(err).toEqual([
        'patty setup: --profile is written into the config file, and the plugin has none: run ' +
          `\`npx @rfc0/patty@latest setup ${tool} --config --profile <name>\``,
      ]);
      expect(claim).not.toHaveBeenCalled();

      expect(await installWithConfig(tool, 'work')).toBe(EXIT_OK);
    },
  );
});

describe('setup <plugin client> reports what would run PATTY twice', () => {
  it('names PATTY’s own entry and skill pointers, and the command that takes them out', async () => {
    const { install, installWithConfig, out } = await loadSetup();
    await installWithConfig('claude-code');
    out.length = 0;

    await install('claude-code');

    expect(findings(out)).toEqual([
      `  PATTY's own patty entry is still at ${claudeConfig()}`,
      `  PATTY's own skill is still at ${skillFile('patty-dashboard')}`,
      `  PATTY's own skill is still at ${skillFile('patty-tour')}`,
      takeOut('claude-code'),
      twice('Claude Code (CLI)'),
    ]);
  });

  it('says the skills, not the server, are doubled when only PATTY’s skill pointers are left', async () => {
    const { install, installWithConfig, out } = await loadSetup();
    await installWithConfig('claude-code');
    rmSync(claudeConfig());
    out.length = 0;

    await install('claude-code');

    expect(findings(out)).toEqual([
      `  PATTY's own skill is still at ${skillFile('patty-dashboard')}`,
      `  PATTY's own skill is still at ${skillFile('patty-tour')}`,
      takeOut('claude-code'),
      '  Otherwise Claude Code (CLI) lists each PATTY skill twice.',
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
    await install('vscode');
    expect(findings(out)).toEqual([notWritten(vscodeConfig()), twice('VS Code')]);
  });

  it('reads Copilot CLI’s own servers file, not the VS Code one', async () => {
    const { install, out } = await loadSetup();
    writeConfig(vscodeConfig(), { servers: { patty: VSCODE_ENTRY } });
    writeConfig(copilotConfig(), { mcpServers: { patty: COPILOT_ENTRY } });
    await install('copilot');
    expect(findings(out)).toEqual([
      `  PATTY's own patty entry is still at ${copilotConfig()}`,
      takeOut('copilot'),
      twice('GitHub Copilot CLI'),
    ]);
  });

  it('reads Copilot CLI’s servers file under COPILOT_HOME', async () => {
    const { install, out } = await loadSetup();
    const copilotHome = join(homeDir, 'elsewhere');
    vi.stubEnv('COPILOT_HOME', copilotHome);
    writeConfig(join(copilotHome, 'mcp-config.json'), { mcpServers: { patty: { command: 'npx' } } });
    await install('copilot');
    expect(findings(out)).toEqual([notWritten(join(copilotHome, 'mcp-config.json')), twice('GitHub Copilot CLI')]);
  });

  it('reports a `claude mcp add` entry, user scope and this project’s, with the command that removes it', async () => {
    const { install, out } = await loadSetup();
    writeConfig(claudeJson(), {
      mcpServers: { patty: STDIO_ENTRY },
      projects: {
        [process.cwd()]: { mcpServers: { patty: STDIO_ENTRY } },
        '/elsewhere': { mcpServers: { patty: {} } },
      },
    });
    await install('claude-code');
    expect(findings(out)).toEqual([
      claudeMcpAdded(claudeJson(), 'user'),
      claudeMcpAdded(`${claudeJson()} (${process.cwd()})`, 'local'),
      twice('Claude Code (CLI)'),
    ]);
  });

  it('says nothing of a ~/.claude.json with no patty server', async () => {
    const { install, out } = await loadSetup();
    writeConfig(claudeJson(), { mcpServers: { other: {} }, projects: { [process.cwd()]: {} } });
    await install('claude-code');
    expect(findings(out)).toEqual([]);
  });

  it.each([
    ['the bare table', '[mcp_servers.patty]\ncommand = "npx"\n'],
    ['a table with a comment', '[mcp_servers.other]\ncommand = "x"\n\n[mcp_servers.patty] # mine\ncommand = "npx"\n'],
    ['a quoted name', '[mcp_servers."patty"]\ncommand = "npx"\n'],
    ['only a sub-table', '[mcp_servers.patty.env]\nPATTY_PROFILE = "work"\n'],
    ['a literal-string name', "[mcp_servers.'patty']\ncommand = 'npx'\n"],
    ['spaces around the dot', '[mcp_servers . patty]\ncommand = "npx"\n'],
    ['an inline table', '[mcp_servers]\npatty = { command = "npx" }\n'],
  ])('finds a patty server in Codex’s config.toml, always the person’s: %s', async (_case, toml) => {
    const { install, out } = await loadSetup();
    writeFile(codexConfig(), toml);
    await install('codex');
    expect(findings(out)).toEqual([notWritten(codexConfig()), twice('OpenAI Codex')]);
  });

  it('says nothing of a config.toml it cannot parse', async () => {
    const { install, out } = await loadSetup();
    writeFile(codexConfig(), '[mcp_servers.patty\n');
    await install('codex');
    expect(findings(out)).toEqual([]);
  });

  it('reads a VS Code file with comments and trailing commas', async () => {
    const { install, out } = await loadSetup();
    writeFile(vscodeConfig(), `{\n  // mine\n  "servers": { "patty": ${JSON.stringify(VSCODE_ENTRY)}, },\n}\n`);
    await install('vscode');
    expect(out).toContain(`  PATTY's own patty entry is still at ${vscodeConfig()}`);
  });

  it('does not take patty-demo, or a patty key elsewhere, for the patty server', async () => {
    const { install, out } = await loadSetup();
    writeFile(codexConfig(), '[mcp_servers.patty-demo]\ncommand = "npx"\n\n[profiles.patty]\nmodel = "x"\n');
    await install('codex');
    expect(findings(out)).toEqual([]);
  });

  it('reads Codex’s config under CODEX_HOME when it is set', async () => {
    const { install, out } = await loadSetup();
    const codexHome = join(homeDir, 'elsewhere');
    vi.stubEnv('CODEX_HOME', codexHome);
    writeFile(join(codexHome, 'config.toml'), '[mcp_servers.patty]\n');
    await install('codex');
    expect(findings(out)).toEqual([notWritten(join(codexHome, 'config.toml')), twice('OpenAI Codex')]);
  });

  it('says nothing of a skill of the person’s own or of a file it cannot read', async () => {
    const { install, out } = await loadSetup();
    writeFile(skillFile('patty-tour'), 'my own tour');
    mkdirSync(claudeConfig(), { recursive: true });
    expect(await install('claude-code')).toBe(EXIT_OK);
    expect(findings(out)).toEqual([]);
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

  it('removes only PATTY’s own entry from .vscode/mcp.json', async () => {
    const { command, out } = await loadSetup();
    writeConfig(vscodeConfig(), { servers: { patty: VSCODE_ENTRY, other: { command: 'x' } }, inputs: [] });
    expect(await command('vscode', '--remove-config')).toBe(EXIT_OK);
    expect(readConfig(vscodeConfig())).toEqual({ servers: { other: { command: 'x' } }, inputs: [] });
    expect(out[1]).toBe(`  Removed patty from ${vscodeConfig()}`);
  });

  it('removes the entry from a file with comments, keeping them', async () => {
    const { command } = await loadSetup();
    writeFile(
      vscodeConfig(),
      `{\n  // my servers\n  "servers": {\n    "patty": ${JSON.stringify(VSCODE_ENTRY)},\n    "other": { "command": "x" }, // mine\n  },\n}\n`,
    );
    expect(await command('vscode', '--remove-config')).toBe(EXIT_OK);
    const text = readFileSync(vscodeConfig(), 'utf8');
    expect(text).toContain('// my servers');
    expect(text).toContain('// mine');
    expect(parseJsonc(text)).toEqual({ servers: { other: { command: 'x' } } });
  });

  it('keeps the comment beside the entry before PATTY’s', async () => {
    const { command } = await loadSetup();
    writeFile(
      vscodeConfig(),
      `{\n  "servers": {\n    "other": { "command": "x" }, // mine\n    "patty": ${JSON.stringify(VSCODE_ENTRY)}\n  }\n}\n`,
    );
    expect(await command('vscode', '--remove-config')).toBe(EXIT_OK);
    expect(readFileSync(vscodeConfig(), 'utf8')).toBe(
      '{\n  "servers": {\n    "other": { "command": "x" } // mine\n  }\n}\n',
    );
  });

  it.each([
    ['before its comma', `"patty": ${JSON.stringify(VSCODE_ENTRY)} /* keep this note */,\n    "other": 1`],
    ['above a line it shares', `// mine\n    "patty": ${JSON.stringify(VSCODE_ENTRY)}, "other": 1`],
  ])('keeps a comment %s, and every other server', async (_case, servers) => {
    const { command } = await loadSetup();
    writeFile(vscodeConfig(), `{\n  "servers": {\n    ${servers}\n  }\n}\n`);
    expect(await command('vscode', '--remove-config')).toBe(EXIT_OK);
    const text = readFileSync(vscodeConfig(), 'utf8');
    expect(parseJsonc(text)).toEqual({ servers: { other: 1 } });
    expect(text).toMatch(/keep this note|mine/);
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

  it('removes only PATTY’s own entry from Copilot CLI’s servers file, never the VS Code connection', async () => {
    const { command, out } = await loadSetup();
    const vscodeText = JSON.stringify({ servers: { patty: VSCODE_ENTRY } });
    writeFile(vscodeConfig(), vscodeText);
    writeConfig(copilotConfig(), { mcpServers: { patty: COPILOT_ENTRY, other: { command: 'x' } } });
    expect(await command('copilot', '--remove-config')).toBe(EXIT_OK);
    expect(readFileSync(vscodeConfig(), 'utf8')).toBe(vscodeText);
    expect(readConfig(copilotConfig())).toEqual({ mcpServers: { other: { command: 'x' } } });
    expect(out[1]).toBe(`  Removed patty from ${copilotConfig()}`);
  });

  it('leaves a Copilot CLI entry setup did not write', async () => {
    const { command, out } = await loadSetup();
    const mine = { mcpServers: { patty: { ...COPILOT_ENTRY, tools: ['list_accounts'] } } };
    writeConfig(copilotConfig(), mine);
    expect(await command('copilot', '--remove-config')).toBe(EXIT_OK);
    expect(readConfig(copilotConfig())).toEqual(mine);
    expect(out[1]).toBe(leftUnchangedNotOwn(copilotConfig()));
  });

  it('leaves a `claude mcp add` entry in place and names the command that removes it', async () => {
    const { command, out } = await loadSetup();
    const claudeState = { mcpServers: { patty: STDIO_ENTRY }, numStartups: 3 };
    writeConfig(claudeJson(), claudeState);
    writeConfig(claudeConfig(), { mcpServers: { patty: STDIO_ENTRY } });
    expect(await command('claude-code', '--remove-config')).toBe(EXIT_OK);
    expect(readConfig(claudeJson())).toEqual(claudeState);
    expect(out.slice(1, 4)).toEqual([
      `  Removed patty from ${claudeConfig()}`,
      leftUnchangedNotOwn(claudeJson()),
      '  You can remove it with `claude mcp remove patty --scope user`.',
    ]);
  });

  it.each([
    ['copilot', copilotConfig],
    ['vscode', vscodeConfig],
  ])('says there is nothing to remove, and creates no file (%s)', async (tool, path) => {
    const { command, out } = await loadSetup();
    expect(await command(tool, '--remove-config')).toBe(EXIT_OK);
    expect(out[1]).toBe(`  No patty entry in ${path()}`);
    expect(existsSync(path())).toBe(false);
  });

  it.each([
    [
      'the entry',
      `{ "servers": { "patty": { "type": "http", "url": "http://127.0.0.1:3001/mcp" }, "patty": ${JSON.stringify(VSCODE_ENTRY)} } }`,
    ],
    [
      'the servers key',
      `{ "servers": { "patty": { "type": "http", "url": "http://127.0.0.1:3001/mcp" } }, "servers": { "patty": ${JSON.stringify(VSCODE_ENTRY)} } }`,
    ],
  ])('refuses a file that repeats %s, leaving it as it was', async (_case, text) => {
    const { command, err } = await loadSetup();
    writeFile(vscodeConfig(), text);
    expect(await command('vscode', '--remove-config')).toBe(EXIT_FAILURE);
    expect(err).toEqual([expect.stringMatching(/^patty setup: failed to read .*mcp\.json: repeats a key/)]);
    expect(readFileSync(vscodeConfig(), 'utf8')).toBe(text);
  });

  it('refuses a file that is not a JSON object, leaving it as it was', async () => {
    const { command, err } = await loadSetup();
    writeFile(claudeConfig(), '[]');
    expect(await command('claude-code', '--remove-config')).toBe(EXIT_FAILURE);
    expect(err).toEqual([expect.stringMatching(/^patty setup: failed to read .*mcp\.json: does not contain/)]);
    expect(readFileSync(claudeConfig(), 'utf8')).toBe('[]');
  });

  it('fails on a pointer it cannot read, and still says what it already took out', async () => {
    const { command, out, err } = await loadSetup();
    writeConfig(claudeConfig(), { mcpServers: { patty: STDIO_ENTRY } });
    mkdirSync(skillFile('patty-dashboard'), { recursive: true });
    expect(await command('claude-code', '--remove-config')).toBe(EXIT_FAILURE);
    expect(err).toEqual([expect.stringMatching(/^patty setup: failed to read .*SKILL\.md: EISDIR/)]);
    expect(readConfig(claudeConfig())).toEqual({ mcpServers: {} });
    expect(out.slice(1)).toEqual([
      `  Removed patty from ${claudeConfig()}`,
      `  No skill to remove: ${skillFile('patty-tour')} does not exist`,
    ]);
  });

  it.skipIf(process.getuid?.() === 0)('reports a file it cannot write, and leaves it', async () => {
    const { command, err } = await loadSetup();
    writeConfig(claudeConfig(), { mcpServers: { patty: STDIO_ENTRY } });
    chmodSync(claudeConfig(), 0o444);
    expect(await command('claude-code', '--remove-config')).toBe(EXIT_FAILURE);
    expect(err).toEqual([expect.stringMatching(/^patty setup: failed to write /)]);
    expect(readConfig(claudeConfig())).toEqual({ mcpServers: { patty: STDIO_ENTRY } });
  });

  it.each(['claude-desktop', 'antigravity', 'opencode'])(
    'removes nothing from %s, a config-file client',
    async (tool) => {
      const { command, out } = await loadSetup();
      expect(await command(tool, '--remove-config')).toBe(EXIT_OK);
      expect(out).toEqual([expect.stringContaining('runs PATTY from its config file, with no plugin to replace it')]);
    },
  );

  it('prints the help for no tool and fails for an unknown one', async () => {
    const { command, out, err } = await loadSetup();
    expect(await command('--remove-config')).toBe(EXIT_OK);
    expect(out[0]).toContain('--remove-config');
    expect(await command('nope', '--remove-config')).toBe(EXIT_FAILURE);
    expect(err[0]).toContain('unknown tool "nope"');
  });

  it('is a flag to use alone; --config does not go with the demo entry', () => {
    expect(SetupOptionsSchema.parse({ 'remove-config': true }).removeConfig).toBe(true);
    expect(SetupOptionsSchema.parse({ config: true, profile: 'work' })).toMatchObject({ config: true });
    expect(SetupOptionsSchema.safeParse({ 'remove-config': true, config: true }).success).toBe(false);
    expect(SetupOptionsSchema.safeParse({ 'remove-config': true, username: 'ana' }).success).toBe(false);
    expect(SetupOptionsSchema.safeParse({ demo: true, config: true }).success).toBe(false);
  });
});

describe('the config-file clients are unchanged', () => {
  const antigravityConfig = () => join(homeDir, '.gemini', 'config', 'mcp_config.json');
  const openCodeConfig = () => join(homeDir, '.config', 'opencode', 'opencode.json');
  const desktopConfig = () => join(homeDir, '.config', 'Claude', 'claude_desktop_config.json');

  const expectUnchanged = async (tool: string, label: string, path: () => string, expected: unknown) => {
    const { command, out } = await loadSetup();
    expect(await command(tool)).toBe(EXIT_OK);
    expect(out[0]).toBe(`Setting up PATTY MCP for ${label}...`);
    expect(out.join('\n')).not.toContain('plugin');
    const written = readFileSync(path(), 'utf8');
    expect(parseJsonc(written)).toEqual(expected);

    expect(await command(tool, '--config')).toBe(EXIT_OK);
    expect(readFileSync(path(), 'utf8')).toBe(written);
  };

  it.each([
    ['antigravity', 'Google Antigravity', antigravityConfig, { mcpServers: { patty: STDIO_ENTRY } }],
    ['opencode', 'OpenCode', openCodeConfig, { mcp: { servers: { patty: OPENCODE_ENTRY } } }],
  ] as const)('setup %s writes its config file, the same with --config', async (tool, label, path, expected) =>
    expectUnchanged(tool, label, path, expected),
  );

  // Claude Desktop's path is per platform: this checks the Linux one.
  it.skipIf(process.platform !== 'linux')('setup claude-desktop writes its config file, the same with --config', () =>
    expectUnchanged('claude-desktop', 'Claude Desktop', desktopConfig, { mcpServers: { patty: STDIO_ENTRY } }),
  );
});
