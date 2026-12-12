import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { err, ok, Result } from 'neverthrow';
import * as R from 'remeda';
import { parse as parseTomlText } from 'smol-toml';
import type { ClientConfig, ClientConfigs, ClientPlugin, ClientSetupReport } from '../../controllers/deps.js';
import { DEFAULT_PROFILE, PROFILE_ENV_VAR } from '../../models/auth/sign-in.js';
import {
  clientConfigFailures,
  INVALID_ROOT_MESSAGE,
  LEFT_UNCHANGED,
  FindingState,
  leftover,
  ClaudeScope,
  ConfigRoute,
  LeftoverKind,
  RemovalState,
  SERVER_NAME,
  serverEntryLines,
  SETUP_ERROR_PREFIX,
  type ClientConfigFailure,
  type Leftover,
  type LeftoverFinding,
  type LeftoverRemoval,
  type RemovalFailure,
  type PluginInstall,
} from '../../models/client-config.js';
import { DEMO_SERVER_NAME } from '../../models/demo/core.js';
import { PACKAGE_SPEC } from '../../models/package.js';
import { EnvKey, ServersKey } from '../../wire/out/client-config.js';
import { readText, writeText } from './fs.js';
import { CLAUDE_CLI, CLAUDE_CODE_PLUGIN, CODEX_PLUGIN, COPILOT_PLUGIN, VSCODE_PLUGIN } from './plugin.js';
import { findOwnSkills, installSkills, removeSkills } from './skills.js';
import {
  detectLayout,
  layoutRefusal,
  UNUSABLE_JSONC_MESSAGE,
  DUPLICATE_KEY_MESSAGE,
  parseDocument,
  withoutPathText,
  withoutServerText,
  withFinalNewline,
  withServerText,
  type JsoncDocument,
} from './jsonc.js';
import {
  isPattyOwnEntry,
  mergeMcpServersKey,
  mergeServersKey,
  OPENCODE_ENTRY,
  resolveConfigObject,
  STDIO_ENTRY,
  COPILOT_ENTRY,
  VSCODE_ENTRY,
  withDemo,
  withoutServer,
  withProfile,
} from './merge.js';

// ---------------------------------------------------------------------------
// FS helpers
// ---------------------------------------------------------------------------

const invalidConfigWarning = (path: string): string =>
  `${SETUP_ERROR_PREFIX} ${path} ${INVALID_ROOT_MESSAGE} — replacing it during setup.`;

const parseJson = Result.fromThrowable((text: string): unknown => JSON.parse(text), R.identity());

type ConfigRead = { config: Record<string, unknown>; warnings: string[] };

type WhenUnusable = (path: string) => Result<ConfigRead, ClientConfigFailure>;

const replaceUnusable: WhenUnusable = (path) => ok({ config: {}, warnings: [invalidConfigWarning(path)] });

const refuseUnusable: WhenUnusable = (path) =>
  err(clientConfigFailures.readFailed(path, `${INVALID_ROOT_MESSAGE}, or is not plain JSON${LEFT_UNCHANGED}`));

/** The demo entry refuses an unusable file instead of replacing it. */
export const readJsonOrEmpty = (
  path: string,
  whenUnusable: WhenUnusable = replaceUnusable,
): Result<ConfigRead, ClientConfigFailure> => {
  if (!existsSync(path)) return ok({ config: {}, warnings: [] });
  return readText(path)
    .mapErr((cause) => clientConfigFailures.readFailed(path, cause))
    .andThen((content): Result<ConfigRead, ClientConfigFailure> => {
      const trimmed = content.trim();
      if (!trimmed) return ok({ config: {}, warnings: [] });
      const config = parseJson(trimmed).map(resolveConfigObject).unwrapOr(null);
      return config ? ok({ config, warnings: [] }) : whenUnusable(path);
    });
};

const writeJson = (path: string, data: unknown): Result<void, ClientConfigFailure> =>
  writeText(path, JSON.stringify(data, null, 2) + '\n').mapErr((cause) =>
    clientConfigFailures.writeFailed(path, cause),
  );

/** A JSON or JSONC file to edit in place; one that cannot be edited without damage is refused, never replaced. */
const readEditableDocument = (path: string): Result<JsoncDocument, ClientConfigFailure> =>
  (existsSync(path) ? readText(path) : ok(''))
    .mapErr((cause) => clientConfigFailures.readFailed(path, cause))
    .andThen((text) => {
      const document = parseDocument(text);
      return document === null ? err(clientConfigFailures.readFailed(path, UNUSABLE_JSONC_MESSAGE)) : ok(document);
    });

const readJsoncDocument = (path: string): Result<JsoncDocument, ClientConfigFailure> =>
  readEditableDocument(path).andThen((document) => {
    const refusal = layoutRefusal(detectLayout(document.root));
    return refusal === null ? ok(document) : err(clientConfigFailures.readFailed(path, refusal));
  });

const writeJsonc = (path: string, text: string): Result<void, ClientConfigFailure> =>
  writeText(path, withFinalNewline(text)).mapErr((cause) => clientConfigFailures.writeFailed(path, cause));

// ---------------------------------------------------------------------------
// Platform-aware config path helpers
// ---------------------------------------------------------------------------

const home = homedir();

const claudeDesktopConfigPath = (): string => {
  if (process.platform === 'win32') {
    const appData = process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming');
    return join(appData, 'Claude', 'claude_desktop_config.json');
  }
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  return join(home, '.config', 'Claude', 'claude_desktop_config.json');
};

// ---------------------------------------------------------------------------
// Per-client setup handlers
// ---------------------------------------------------------------------------

type ConfigReport = Result<ClientSetupReport, ClientConfigFailure>;

/** Reads the client's file, merges the PATTY entry in, writes it back, and reports. */
const writeEntry = (
  configPath: string,
  merge: (existing: Record<string, unknown>, entry: Record<string, unknown>) => Record<string, unknown>,
  entry: Record<string, unknown>,
  next: string,
  whenUnusable: WhenUnusable = replaceUnusable,
): ConfigReport =>
  readJsonOrEmpty(configPath, whenUnusable).andThen(({ config, warnings }) =>
    writeJson(configPath, merge(config, entry))
      .map((): ClientSetupReport => ({ warnings, lines: [`  Updated: ${configPath}`, next] }))
      // What was raised while reading is still owed to the person, ahead of the failure.
      .mapErr((failure) => ({ ...failure, warnings })),
  );

const nothingToRemove = (reason: string): ConfigReport => ok({ warnings: [], lines: [`  ${reason}`] });

const demoRemoval = {
  noFile: (configPath: string): ConfigReport =>
    nothingToRemove(`No demo entry to remove: ${configPath} does not exist`),
  noEntry: (configPath: string): ConfigReport =>
    ok({ warnings: [], lines: [serverEntryLines.absent(DEMO_SERVER_NAME, configPath)] }),
  removed: (configPath: string, next: string): ClientSetupReport => ({
    warnings: [],
    lines: [serverEntryLines.removed(DEMO_SERVER_NAME, configPath), next],
  }),
};

const removeDemoEntry = (configPath: string, key: ServersKey, next: string): ConfigReport => {
  if (!existsSync(configPath)) return demoRemoval.noFile(configPath);
  return readJsonOrEmpty(configPath, refuseUnusable).andThen(({ config, warnings }) => {
    const without = withoutServer(config, key, DEMO_SERVER_NAME);
    if (without === null) return demoRemoval.noEntry(configPath);
    return writeJson(configPath, without)
      .map((): ClientSetupReport => ({ ...demoRemoval.removed(configPath, next), warnings }))
      .mapErr((failure) => ({ ...failure, warnings }));
  });
};

/** A client as each builder makes it; the registry adds the name `setup` reads it by. */
type UnnamedClient = Omit<ClientConfig, 'name'>;

const serverEntry = <State extends FindingState | RemovalState>(
  path: string,
  state: State,
  removeCommand?: string,
): Leftover<State> => leftover(LeftoverKind.enum.server_entry, path, state, removeCommand);

type OwnEntry = { path: string; key: ServersKey; entry: Record<string, unknown> };

/** `null` when the file holds no PATTY entry. */
const entryState = (config: Record<string, unknown>, { key, entry }: OwnEntry): FindingState | null => {
  const servers = resolveConfigObject(config[key]);
  if (servers === null || !(SERVER_NAME in servers)) return null;
  return isPattyOwnEntry(servers[SERVER_NAME], entry, EnvKey.enum.env)
    ? FindingState.enum.own
    : FindingState.enum.not_own;
};

/** Read as JSONC: VS Code's file may hold comments and trailing commas. */
const findEntry = (own: OwnEntry): readonly LeftoverFinding[] => {
  const state = readEditableDocument(own.path)
    .map(({ root }) => entryState(root, own))
    .unwrapOr(null);
  return state === null ? [] : [serverEntry(own.path, state)];
};

/** The text without PATTY's entry; refused when the edit would take out anything else, as a repeated key makes the
 *  editor reach another entry than the one read. */
const withoutOwnEntryText = ({ text, root }: JsoncDocument, own: OwnEntry): Result<string, ClientConfigFailure> => {
  const edited = withoutPathText(text, [own.key, SERVER_NAME]);
  return R.isDeepEqual(parseDocument(edited)?.root, withoutServer(root, own.key, SERVER_NAME))
    ? ok(edited)
    : err(clientConfigFailures.readFailed(own.path, DUPLICATE_KEY_MESSAGE));
};

/** Edited in place, so the person's comments and formatting stay. */
const removeEntry = (own: OwnEntry): Result<LeftoverRemoval, ClientConfigFailure> => {
  if (!existsSync(own.path)) return ok(serverEntry(own.path, RemovalState.enum.absent));
  return readEditableDocument(own.path).andThen((document) => {
    const state = entryState(document.root, own);
    if (state === null) return ok(serverEntry(own.path, RemovalState.enum.absent));
    if (state === FindingState.enum.not_own) return ok(serverEntry(own.path, RemovalState.enum.not_own));
    return withoutOwnEntryText(document, own)
      .andThen((edited) => writeJsonc(own.path, edited))
      .map(() => serverEntry(own.path, RemovalState.enum.removed));
  });
};

/** Where else the client keeps a `patty` entry setup never wrote: reported, and left for the person. */
type ForeignEntries = () => readonly LeftoverFinding[];

const keptForeign = (foreign: ForeignEntries): readonly LeftoverRemoval[] =>
  foreign().map(({ path, removeCommand }) => serverEntry(path, RemovalState.enum.not_own, removeCommand));

const filePlugin = (
  install: PluginInstall,
  own: () => OwnEntry,
  { skillsRoot, foreign = () => [] }: { skillsRoot?: () => string; foreign?: ForeignEntries },
): ClientPlugin => ({
  install,
  configRoute: ConfigRoute.enum.written,
  findLeftovers: () => [...findEntry(own()), ...foreign(), ...(skillsRoot ? findOwnSkills(skillsRoot()) : [])],
  removeLeftovers: () =>
    removeEntry(own())
      .mapErr((failure): RemovalFailure => ({ ...failure, done: [] }))
      .andThen((entry) => {
        const before = [entry, ...keptForeign(foreign)];
        return (skillsRoot ? removeSkills(skillsRoot()) : ok<readonly LeftoverRemoval[]>([]))
          .map((skills) => [...before, ...skills])
          .mapErr((failure) => ({ ...failure, done: [...before, ...failure.done] }));
      }),
});

type FileClient = {
  label: string;
  path: () => string;
  key: ServersKey;
  entry: Record<string, unknown>;
  next: string;
  skillsRoot?: () => string;
  plugin?: PluginInstall;
  foreign?: ForeignEntries;
};

const MERGE_BY_KEY = {
  [ServersKey.enum.mcpServers]: mergeMcpServersKey,
  [ServersKey.enum.servers]: mergeServersKey,
} as const satisfies Record<ServersKey, typeof mergeMcpServersKey>;

const fileClient = ({ label, path, key, entry, next, skillsRoot, plugin, foreign }: FileClient): UnnamedClient => ({
  label,
  run: (profile) => writeEntry(path(), MERGE_BY_KEY[key], withProfile(entry, profile, EnvKey.enum.env), next),
  addDemo: (databasePath) =>
    writeEntry(
      path(),
      (existing, demoEntry) => MERGE_BY_KEY[key](existing, demoEntry, DEMO_SERVER_NAME),
      withDemo(entry, databasePath, EnvKey.enum.env),
      next,
      refuseUnusable,
    ),
  removeDemo: () => removeDemoEntry(path(), key, next),
  ...(skillsRoot && {
    skills: { install: () => installSkills(skillsRoot()), remove: () => removeSkills(skillsRoot()) },
  }),
  ...(plugin && { plugin: filePlugin(plugin, () => ({ path: path(), key, entry }), { skillsRoot, foreign }) }),
});

type JsoncClient = {
  label: string;
  path: () => string;
  entry: Record<string, unknown>;
  next: string;
};

/** A client whose file is JSON with comments: edited in place, so what the person wrote survives. */
const jsoncClient = ({ label, path, entry, next }: JsoncClient): UnnamedClient => {
  const setEntry = (name: string, withEnv: Record<string, unknown>): ConfigReport => {
    const configPath = path();
    return readJsoncDocument(configPath).andThen(({ text }) =>
      writeJsonc(configPath, withServerText(text, name, withEnv)).map((): ClientSetupReport => ({
        warnings: [],
        lines: [`  Updated: ${configPath}`, next],
      })),
    );
  };
  return {
    label,
    run: (profile) => setEntry(SERVER_NAME, withProfile(entry, profile, EnvKey.enum.environment)),
    addDemo: (databasePath) => setEntry(DEMO_SERVER_NAME, withDemo(entry, databasePath, EnvKey.enum.environment)),
    removeDemo: () => {
      const configPath = path();
      // A missing file is "nothing to remove", never a file to create.
      if (!existsSync(configPath)) return demoRemoval.noFile(configPath);
      return readJsoncDocument(configPath).andThen((document) => {
        const without = withoutServerText(document, DEMO_SERVER_NAME);
        if (without === null) return demoRemoval.noEntry(configPath);
        return writeJsonc(configPath, without).map(() => demoRemoval.removed(configPath, next));
      });
    },
  };
};

// Codex CLI MCP configuration path and format is not yet stable: describe the snippet and let the user place it.
/** JSON-escaped: a path may hold backslashes or quotes. */
const inlineObject = (env: Record<string, string>): string =>
  `{ ${Object.entries(env)
    .map(([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`)
    .join(', ')} }`;

const codexSnippet = (
  name: string,
  env: Record<string, string> | null,
): string => `  Codex CLI: add the following to your MCP config file:

  {
    "mcpServers": {
      "${name}": {
        "command": "npx",
        "args": ["-y", "${PACKAGE_SPEC}"]${env === null ? '' : `,\n        "env": ${inlineObject(env)}`}
      }
    }
  }

  Refer to the Codex CLI docs for the exact config file location.`;

const setupCodex = (profile: string): ConfigReport =>
  ok({
    warnings: [],
    lines: [codexSnippet(SERVER_NAME, profile === DEFAULT_PROFILE ? null : { [PROFILE_ENV_VAR]: profile })],
  });

/** Codex keeps its servers in TOML, which setup never writes. */
const CODEX_SERVERS_KEY = 'mcp_servers';

const codexConfigPath = (): string => join(process.env['CODEX_HOME'] ?? join(home, '.codex'), 'config.toml');

const parseToml = Result.fromThrowable((text: string): unknown => parseTomlText(text), R.identity());

const hasCodexServer = (text: string): boolean =>
  parseToml(text)
    .map(
      (document) =>
        resolveConfigObject(resolveConfigObject(document)?.[CODEX_SERVERS_KEY])?.[SERVER_NAME] !== undefined,
    )
    .unwrapOr(false);

/** A file setup never writes: a PATTY entry there is the person's, reported and never removed. */
const foreignPlugin = (install: PluginInstall, path: () => string, hasServer: (path: string) => boolean) => {
  const isPresent = (at: string): boolean => existsSync(at) && hasServer(at);
  return {
    install,
    configRoute: ConfigRoute.enum.printed,
    findLeftovers: () => (isPresent(path()) ? [serverEntry(path(), FindingState.enum.not_own)] : []),
    removeLeftovers: () =>
      ok([serverEntry(path(), isPresent(path()) ? RemovalState.enum.not_own : RemovalState.enum.absent)]),
  } satisfies ClientPlugin;
};

const codexPlugin = foreignPlugin(CODEX_PLUGIN, codexConfigPath, (path) =>
  readText(path).map(hasCodexServer).unwrapOr(false),
);

/** Copilot CLI reads its own servers file, never `.vscode/mcp.json`. */
const copilotConfigPath = (): string => join(process.env['COPILOT_HOME'] ?? join(home, '.copilot'), 'mcp-config.json');

const codex: UnnamedClient = {
  label: 'OpenAI Codex',
  plugin: codexPlugin,
  run: setupCodex,
  addDemo: (databasePath) =>
    ok({
      warnings: [],
      lines: [codexSnippet(DEMO_SERVER_NAME, withDemo(STDIO_ENTRY, databasePath, EnvKey.enum.env).env)],
    }),
  removeDemo: () =>
    ok({ warnings: [], lines: [`  Codex CLI: remove the "${DEMO_SERVER_NAME}" entry from your MCP config file.`] }),
};

// ---------------------------------------------------------------------------
// Client registry
// ---------------------------------------------------------------------------

/** Named per scope: with the entry in both, Claude Code refuses an unscoped removal. */
const claudeMcpRemove = (scope: ClaudeScope): string => `${CLAUDE_CLI} mcp remove ${SERVER_NAME} --scope ${scope}`;
const CLAUDE_SERVERS_KEY = ServersKey.enum.mcpServers;

const hasClaudeServer = (scope: Record<string, unknown> | null): boolean =>
  resolveConfigObject(scope?.[CLAUDE_SERVERS_KEY])?.[SERVER_NAME] !== undefined;

/** `claude mcp add` writes Claude Code's own `~/.claude.json`: the user scope at its top, the local scope under the
 *  project's path. */
const findClaudeMcpAddEntries = (): readonly LeftoverFinding[] => {
  const path = join(home, '.claude.json');
  const project = process.cwd();
  if (!existsSync(path)) return [];
  return readEditableDocument(path)
    .map(({ root }) =>
      R.pipe(
        [
          { where: path, name: ClaudeScope.enum.user, scope: root },
          {
            where: `${path} (${project})`,
            name: ClaudeScope.enum.local,
            scope: resolveConfigObject(resolveConfigObject(root['projects'])?.[project]),
          },
        ],
        R.filter(({ scope }) => hasClaudeServer(scope)),
        R.map(({ where, name }) => serverEntry(where, FindingState.enum.not_own, claudeMcpRemove(name))),
      ),
    )
    .unwrapOr([]);
};

const claudeCode = fileClient({
  label: 'Claude Code (CLI)',
  path: () => join(home, '.claude', 'mcp.json'),
  key: ServersKey.enum.mcpServers,
  entry: STDIO_ENTRY,
  next: '  Verify with: claude mcp list',
  skillsRoot: () => join(home, '.claude', 'skills'),
  plugin: CLAUDE_CODE_PLUGIN,
  foreign: findClaudeMcpAddEntries,
});
const claudeDesktop = fileClient({
  label: 'Claude Desktop',
  path: claudeDesktopConfigPath,
  key: ServersKey.enum.mcpServers,
  entry: STDIO_ENTRY,
  next: '  Fully quit and reopen Claude Desktop to apply.',
});

const copilot = fileClient({
  label: 'GitHub Copilot CLI',
  path: copilotConfigPath,
  key: ServersKey.enum.mcpServers,
  entry: COPILOT_ENTRY,
  next: '  Start a new Copilot CLI session to load it.',
  plugin: COPILOT_PLUGIN,
});
const vscode = fileClient({
  label: 'VS Code',
  path: () => join(process.cwd(), '.vscode', 'mcp.json'),
  key: ServersKey.enum.servers,
  entry: VSCODE_ENTRY,
  next: '  Reload VS Code window (Cmd/Ctrl+Shift+P → "Developer: Reload Window") to apply.',
  plugin: VSCODE_PLUGIN,
});
const antigravity = fileClient({
  label: 'Google Antigravity',
  path: () => join(home, '.gemini', 'config', 'mcp_config.json'),
  key: ServersKey.enum.mcpServers,
  entry: STDIO_ENTRY,
  next: '  Reopen Antigravity or type /mcp in the CLI to refresh.',
});

/** OpenCode's config root: `XDG_CONFIG_HOME` when it is an absolute path (the XDG rule), else `~/.config`. */
const xdgConfigHome = (): string => {
  const configured = process.env['XDG_CONFIG_HOME'];
  return configured !== undefined && isAbsolute(configured) ? configured : join(home, '.config');
};

/** `opencode.jsonc` when it exists, else `opencode.json` (created if neither does). */
const openCodeConfigPath = (): string => {
  const directory = join(xdgConfigHome(), 'opencode');
  const jsonc = join(directory, 'opencode.jsonc');
  return existsSync(jsonc) ? jsonc : join(directory, 'opencode.json');
};
const openCode = jsoncClient({
  label: 'OpenCode',
  path: openCodeConfigPath,
  entry: OPENCODE_ENTRY,
  next: '  Verify with: opencode mcp list   (or /mcps inside OpenCode)',
});

const TOOLS: Readonly<Record<string, ClientConfig>> = R.mapValues(
  {
    'claude-code': claudeCode,
    'claude-desktop': claudeDesktop,
    copilot,
    vscode,
    antigravity,
    codex,
    opencode: openCode,
  } satisfies Record<string, UnnamedClient>,
  (client, name): ClientConfig => ({ ...client, name }),
);

const findClient = (tool: string): ClientConfig | undefined => TOOLS[tool.trim().toLowerCase()];

export const clientConfigs: ClientConfigs = { find: findClient };
