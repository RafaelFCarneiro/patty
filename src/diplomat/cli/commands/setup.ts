import { ok } from 'neverthrow';
import type { ClientConfig, ClientPlugin, ClientSetupReport, ClientSetupResult } from '../../../controllers/deps.js';
import {
  ClientConfigFailureCode,
  ConfigRoute,
  FindingState,
  LeftoverKind,
  leftUnchangedNotOwn,
  PluginInstallKind,
  RemovalState,
  SERVER_NAME,
  serverEntryLines,
  SETUP_ERROR_PREFIX,
  type ClientConfigFailure,
  type ClientLookup,
  type LeftoverFinding,
  type LeftoverRemoval,
  type PluginInstall,
  type RemovalResult,
} from '../../../models/client-config.js';
import { DEFAULT_PROFILE, PROFILE_ENV_VAR } from '../../../models/auth/sign-in.js';
import { DEMO_SERVER_NAME } from '../../../models/demo/core.js';
import { MARKETPLACE_REPOSITORY, NPX_COMMAND, PLUGIN_ID, PLUGIN_NAME, PRODUCT_NAME } from '../../../models/package.js';
import {
  CONFIG_FLAG,
  DEMO_FLAG,
  DemoEntryChange,
  PASSWORD_STDIN_FLAG,
  REMOVE_CONFIG_FLAG,
  REMOVE_DEMO_FLAG,
  REMOVE_SKILLS_FLAG,
  SETUP_POSITIONALS,
  SetupOptionsSchema,
  USERNAME_FLAG,
  type SetupOptions,
} from '../../../wire/in/cli.js';
import { EXIT_FAILURE, EXIT_OK, exitCodeOf, fail, type CliIo } from '../io.js';
import { ensureOwnerClaimed, parseClaimFlags } from './auth.js';
import { offerSignIn } from './login.js';

const SETUP_FLAGS = {
  [PASSWORD_STDIN_FLAG]: { type: 'boolean' },
  [USERNAME_FLAG]: { type: 'string' },
  profile: { type: 'string' },
  [DEMO_FLAG]: { type: 'boolean' },
  [REMOVE_DEMO_FLAG]: { type: 'boolean' },
  [REMOVE_SKILLS_FLAG]: { type: 'boolean' },
  [CONFIG_FLAG]: { type: 'boolean' },
  [REMOVE_CONFIG_FLAG]: { type: 'boolean' },
} as const;

const CONFIG_FAILURE_VERB: Readonly<Record<ClientConfigFailureCode, string>> = {
  [ClientConfigFailureCode.enum.read_failed]: 'read',
  [ClientConfigFailureCode.enum.write_failed]: 'write',
};

const VSCODE_INSTALL_LINK = `vscode://chat-plugin/install?source=${encodeURIComponent(MARKETPLACE_REPOSITORY)}&plugin=${PLUGIN_NAME}`;

const MENU_SEPARATOR = ' → ';

const step = (line: string): string => `    ${line}`;

const marketplaceAdd = (cli: string): string => step(`${cli} plugin marketplace add ${MARKETPLACE_REPOSITORY}`);

const pluginLines = (install: PluginInstall): readonly string[] => {
  if (install.kind === PluginInstallKind.enum.link)
    return ['  Open this link; VS Code asks you to confirm:', step(VSCODE_INSTALL_LINK)];
  if (install.kind === PluginInstallKind.enum.in_client)
    return [
      '  Run this command in your terminal:',
      marketplaceAdd(install.cli),
      `  Then, in ${install.app}: ${install.menu.join(MENU_SEPARATOR)}`,
    ];
  return [
    '  Run these commands in your terminal:',
    marketplaceAdd(install.cli),
    step(`${install.cli} plugin install ${PLUGIN_ID}`),
  ];
};

const CONFIG_ROUTE_ACTION = {
  [ConfigRoute.enum.written]: 'writes the config file',
  [ConfigRoute.enum.printed]: 'prints the config entry to paste',
} as const satisfies Record<ConfigRoute, string>;

const LEFTOVER_NOUN = {
  [LeftoverKind.enum.server_entry]: `${SERVER_NAME} entry`,
  [LeftoverKind.enum.skill_pointer]: 'skill',
} as const satisfies Record<LeftoverKind, string>;

const removeHow = (removeCommand: string | undefined): string =>
  removeCommand ? `remove it with \`${removeCommand}\`` : 'remove it yourself';

const FINDING_LINES = {
  [FindingState.enum.own]: (noun: string, path: string) => `  ${PRODUCT_NAME}'s own ${noun} is still at ${path}`,
  [FindingState.enum.not_own]: (noun: string, path: string, removeCommand?: string) =>
    `  A ${noun} that setup did not write is at ${path}: ${removeHow(removeCommand)}.`,
} as const satisfies Record<FindingState, (noun: string, path: string, removeCommand?: string) => string>;

type RemovalLine = (path: string) => string;

const REMOVAL_LINES = {
  [LeftoverKind.enum.server_entry]: {
    [RemovalState.enum.removed]: (path) => serverEntryLines.removed(SERVER_NAME, path),
    [RemovalState.enum.absent]: (path) => serverEntryLines.absent(SERVER_NAME, path),
    [RemovalState.enum.not_own]: leftUnchangedNotOwn,
  },
  [LeftoverKind.enum.skill_pointer]: {
    [RemovalState.enum.removed]: (path) => `  Removed skill: ${path}`,
    [RemovalState.enum.absent]: (path) => `  No skill to remove: ${path} does not exist`,
    [RemovalState.enum.not_own]: leftUnchangedNotOwn,
  },
} as const satisfies Record<LeftoverKind, Record<RemovalState, RemovalLine>>;

const isOwn = (finding: LeftoverFinding): boolean => finding.state === FindingState.enum.own;

const isServerEntry = (finding: LeftoverFinding): boolean => finding.kind === LeftoverKind.enum.server_entry;

/** What the leftovers would double: a server entry runs a second server; skill pointers alone, the skills. */
const duplicateLines = (label: string, findings: readonly LeftoverFinding[]): readonly string[] => {
  if (findings.some(isServerEntry))
    return [`  Otherwise ${label} runs ${PRODUCT_NAME} twice and shows every tool twice.`];
  return findings.length > 0 ? [`  Otherwise ${label} lists each ${PRODUCT_NAME} skill twice.`] : [];
};

const setupCommand = (tool: string, flag: string): string => `${NPX_COMMAND} setup ${tool} --${flag}`;

/** What `setup` says. The help text is also printed for `patty setup` with no tool. */
export const SETUP_MESSAGES = {
  help: `
Usage: ${NPX_COMMAND} setup <tool> [--${USERNAME_FLAG} <e-mail>] [--${PASSWORD_STDIN_FLAG}] [--profile <name>]
       ${NPX_COMMAND} setup <tool> --${DEMO_FLAG} | --${REMOVE_DEMO_FLAG}
       ${NPX_COMMAND} setup <tool> --${REMOVE_SKILLS_FLAG} | --${REMOVE_CONFIG_FLAG}

Plugin clients (setup prints the commands that install ${PRODUCT_NAME}'s plugin, and writes nothing):
  claude-code      Claude Code CLI      (--${CONFIG_FLAG}: ~/.claude/mcp.json, and the skills in ~/.claude/skills)
  copilot          GitHub Copilot CLI   (--${CONFIG_FLAG}: ~/.copilot/mcp-config.json; honours COPILOT_HOME)
  vscode           VS Code              (--${CONFIG_FLAG}: .vscode/mcp.json in current directory)
  codex            OpenAI Codex         (--${CONFIG_FLAG}: prints the config snippet to paste)

Config-file clients (setup writes the client's config file):
  claude-desktop   Claude Desktop       (OS-specific config path)
  antigravity      Google Antigravity   (~/.gemini/config/mcp_config.json)
  opencode         OpenCode             (~/.config/opencode/opencode.jsonc or opencode.json; honours XDG_CONFIG_HOME)

${PRODUCT_NAME} requires a login. The first time, setup asks you for the owner's e-mail and a password
(typed twice, never echoed), installs or configures the client, then offers to sign that client in. Re-running it is
safe: an owner that already has a login is left alone.

Options:
  --${USERNAME_FLAG} <e-mail>
                     the owner's e-mail (required with --${PASSWORD_STDIN_FLAG})
  --${PASSWORD_STDIN_FLAG}   read the password from stdin instead of asking — for scripted installs
  --profile <name>   sign this client in as a separate profile (adds ${PROFILE_ENV_VAR} to its config); default: ${DEFAULT_PROFILE}.
                     A plugin client needs --${CONFIG_FLAG} for it
  --${CONFIG_FLAG}           a plugin client: write its config file instead, where plugins are turned off
  --${DEMO_FLAG}           add a second MCP entry, ${DEMO_SERVER_NAME}, that runs on the demo database (see: ${NPX_COMMAND} demo);
                     the patty entry is never touched, and no login is needed
  --${REMOVE_DEMO_FLAG}    remove only the ${DEMO_SERVER_NAME} entry
  --${REMOVE_SKILLS_FLAG}  take out the skills setup installed (only PATTY's own files; the MCP entry stays)
  --${REMOVE_CONFIG_FLAG}  a plugin client: take out the entry and skills setup wrote (only PATTY's own), so the
                     plugin is the only copy

Examples:
  ${NPX_COMMAND} setup claude-code
  ${NPX_COMMAND} setup claude-code --${REMOVE_CONFIG_FLAG}
  ${NPX_COMMAND} setup copilot --${CONFIG_FLAG}
  ${NPX_COMMAND} setup vscode
  ${NPX_COMMAND} setup antigravity
  ${NPX_COMMAND} setup opencode
`.trimStart(),
  unknownTool: (tool: string) =>
    `${SETUP_ERROR_PREFIX} unknown tool "${tool}"\n\nRun without arguments to see available tools.`,
  settingUp: (label: string) => `Setting up ${PRODUCT_NAME} MCP for ${label}...`,
  settingUpDemo: (change: DemoEntryChange, label: string) =>
    `${change === DemoEntryChange.enum.add ? 'Adding' : 'Removing'} the ${DEMO_SERVER_NAME} MCP entry for ${label}...`,
  noSkills: (label: string) => `  ${label} has no skills folder PATTY installs into.`,
  removingSkills: (label: string) => `Taking the ${PRODUCT_NAME} skills out of ${label}...`,
  installingPlugin: (label: string) => `Installing ${PRODUCT_NAME} in ${label} as a plugin...`,
  pluginInstall: pluginLines,
  leftoversFound: (tool: string, label: string, findings: readonly LeftoverFinding[]): readonly string[] => [
    ...findings.map(({ kind, path, state, removeCommand }) =>
      FINDING_LINES[state](LEFTOVER_NOUN[kind], path, removeCommand),
    ),
    ...(findings.some(isOwn)
      ? [`  Take ${PRODUCT_NAME}'s own out with \`${setupCommand(tool, REMOVE_CONFIG_FLAG)}\`.`]
      : []),
    ...duplicateLines(label, findings),
  ],
  configInstead: (tool: string, route: ConfigRoute) =>
    `  Plugins turned off? \`${setupCommand(tool, CONFIG_FLAG)}\` ${CONFIG_ROUTE_ACTION[route]} instead.`,
  profileNeedsConfig: (tool: string) =>
    `${SETUP_ERROR_PREFIX} --profile is written into the config file, and the plugin has none: run \`${setupCommand(tool, CONFIG_FLAG)} --profile <name>\``,
  removingConfig: (label: string) => `Taking ${PRODUCT_NAME}'s own config entry and skills out of ${label}...`,
  noPlugin: (label: string) =>
    `  ${label} runs ${PRODUCT_NAME} from its config file, with no plugin to replace it: nothing was removed.`,
  removal: ({ kind, path, state, removeCommand }: LeftoverRemoval): readonly string[] => [
    REMOVAL_LINES[kind][state](path),
    ...(removeCommand ? [`  You can ${removeHow(removeCommand)}.`] : []),
  ],
  demoNotCreated: `  Run \`${NPX_COMMAND} demo\` once to create the demo data.`,
  done: 'Done.',
  /** Said when a client's configuration file could not be used: the same words whichever file it was. */
  configFailure: (failure: ClientConfigFailure) =>
    `${SETUP_ERROR_PREFIX} failed to ${CONFIG_FAILURE_VERB[failure.code]} ${failure.path}: ${failure.reason}`,
} as const;

/** What `setup` needs of the I/O: where to print, and the client config files. */
type SetupIo = Pick<CliIo, 'out' | 'err' | 'clients'>;

type DemoSetupIo = SetupIo & { demo: Pick<CliIo['demo'], 'databasePath' | 'hasDatabase'> };

const withSkills = (skills: ClientSetupResult | undefined, report: ClientSetupReport): ClientSetupResult =>
  (skills ?? ok({ warnings: [], lines: [] }))
    .map((installed): ClientSetupReport => ({
      warnings: [...report.warnings, ...installed.warnings],
      lines: [...report.lines, ...installed.lines],
    }))
    .mapErr((failure) => ({ ...failure, warnings: [...report.warnings, ...failure.warnings] }));

const lookupClient = (
  io: Pick<SetupIo, 'out' | 'err' | 'clients'>,
  tool: string | undefined,
): ClientLookup<ClientConfig> => {
  if (!tool) {
    io.out(SETUP_MESSAGES.help);
    return { exit: EXIT_OK };
  }
  const client = io.clients.find(tool);
  if (client) return { client };
  io.err(SETUP_MESSAGES.unknownTool(tool));
  return { exit: EXIT_FAILURE };
};

const pluginToInstall = (client: ClientConfig, writeConfig: boolean): ClientPlugin | undefined =>
  writeConfig ? undefined : client.plugin;

/** A profile lives in the config file's `env`: a plugin install cannot carry one. */
const refuseProfileForPlugin = (
  io: SetupIo,
  client: ClientConfig,
  profile: string,
  writeConfig: boolean,
): number | undefined => {
  if (!pluginToInstall(client, writeConfig) || profile === DEFAULT_PROFILE) return undefined;
  io.err(SETUP_MESSAGES.profileNeedsConfig(client.name));
  return EXIT_FAILURE;
};

const printPlugin = (io: SetupIo, client: ClientConfig, plugin: ClientPlugin): number => {
  io.out(SETUP_MESSAGES.installingPlugin(client.label));
  SETUP_MESSAGES.pluginInstall(plugin.install).forEach((line) => io.out(line));
  SETUP_MESSAGES.leftoversFound(client.name, client.label, plugin.findLeftovers()).forEach((line) => io.out(line));
  io.out(SETUP_MESSAGES.configInstead(client.name, plugin.configRoute));
  io.out(SETUP_MESSAGES.done);
  return EXIT_OK;
};

/** Installs PATTY in the client and answers the exit code: a plugin client gets the plugin's commands printed (its
 *  config file only with `writeConfig`), any other client its configuration written. Help is `EXIT_OK`; an unknown
 *  tool, or a configuration file that cannot be read or written, is reported on stderr and is `EXIT_FAILURE`. */
export const runSetup = (
  io: SetupIo,
  tool: string | undefined,
  profile: string = DEFAULT_PROFILE,
  writeConfig = false,
): number => {
  const found = lookupClient(io, tool);
  if (found.exit !== undefined) return found.exit;
  const { client } = found;
  const plugin = pluginToInstall(client, writeConfig);
  if (plugin) return refuseProfileForPlugin(io, client, profile, writeConfig) ?? printPlugin(io, client, plugin);
  return writeClientConfig(io, client, profile);
};

const writeClientConfig = (io: SetupIo, client: ClientConfig, profile: string): number => {
  io.out(SETUP_MESSAGES.settingUp(client.label));
  return client
    .run(profile)
    .andThen((report) => withSkills(client.skills?.install(), report))
    .match(
      (report) => {
        report.warnings.forEach((warning) => io.err(warning));
        report.lines.forEach((line) => io.out(line));
        io.out(SETUP_MESSAGES.done);
        return EXIT_OK;
      },
      (failure) => {
        failure.warnings.forEach((warning) => io.err(warning));
        io.err(SETUP_MESSAGES.configFailure(failure));
        return EXIT_FAILURE;
      },
    );
};

const endBeforeClaim = (
  io: SetupIo,
  tool: string | undefined,
  profile: string,
  writeConfig: boolean,
): number | undefined => {
  const client = tool ? io.clients.find(tool) : undefined;
  if (!tool || client === undefined) return runSetup(io, tool, profile);
  return refuseProfileForPlugin(io, client, profile, writeConfig);
};

/** Claims the owner first, installs PATTY in the client (`runSetup`) only if that succeeded, then offers to sign the
 *  client in (ADR-034 §5.3). Help, an unknown tool and a refused profile never claim. `claimOwner` and `signIn`
 *  answer the exit code to end with (`EXIT_OK` to go on). */
export const runGuidedSetup = async (
  io: SetupIo,
  tool: string | undefined,
  claimOwner: () => Promise<number>,
  signIn: (profile: string) => Promise<number | undefined> = async () => undefined,
  profile: string = DEFAULT_PROFILE,
  writeConfig = false,
): Promise<number> => {
  const ended = endBeforeClaim(io, tool, profile, writeConfig);
  if (ended !== undefined) return ended;
  const claimed = await claimOwner();
  if (claimed !== EXIT_OK) return claimed;
  const written = runSetup(io, tool, profile, writeConfig);
  if (written !== EXIT_OK) return written;
  return (await signIn(profile)) ?? EXIT_OK;
};

export const runDemoEntry = (io: DemoSetupIo, tool: string | undefined, change: DemoEntryChange): number => {
  const found = lookupClient(io, tool);
  if (found.exit !== undefined) return found.exit;
  const { client } = found;
  io.out(SETUP_MESSAGES.settingUpDemo(change, client.label));
  return (change === DemoEntryChange.enum.add ? client.addDemo(io.demo.databasePath) : client.removeDemo()).match(
    (report) => {
      report.warnings.forEach((warning) => io.err(warning));
      report.lines.forEach((line) => io.out(line));
      if (change === DemoEntryChange.enum.add && !io.demo.hasDatabase()) io.out(SETUP_MESSAGES.demoNotCreated);
      io.out(SETUP_MESSAGES.done);
      return EXIT_OK;
    },
    (failure) => {
      failure.warnings.forEach((warning) => io.err(warning));
      io.err(SETUP_MESSAGES.configFailure(failure));
      return EXIT_FAILURE;
    },
  );
};

export const runSkillsRemoval = (io: SetupIo, tool: string | undefined): number => {
  const found = lookupClient(io, tool);
  if (found.exit !== undefined) return found.exit;
  const { client } = found;
  if (!client.skills) {
    io.out(SETUP_MESSAGES.noSkills(client.label));
    return EXIT_OK;
  }
  io.out(SETUP_MESSAGES.removingSkills(client.label));
  return reportRemoval(io, client.skills.remove());
};

const printRemovals = (io: SetupIo, removals: readonly LeftoverRemoval[]): void =>
  removals.flatMap(SETUP_MESSAGES.removal).forEach((line) => io.out(line));

/** A removal that stopped part-way still says what it took out before the failure. */
const reportRemoval = (io: SetupIo, removal: RemovalResult): number =>
  removal.match(
    (removals) => {
      printRemovals(io, removals);
      io.out(SETUP_MESSAGES.done);
      return EXIT_OK;
    },
    (failure) => {
      printRemovals(io, failure.done);
      io.err(SETUP_MESSAGES.configFailure(failure));
      return EXIT_FAILURE;
    },
  );

export const runConfigRemoval = (io: SetupIo, tool: string | undefined): number => {
  const found = lookupClient(io, tool);
  if (found.exit !== undefined) return found.exit;
  const { client } = found;
  if (!client.plugin) {
    io.out(SETUP_MESSAGES.noPlugin(client.label));
    return EXIT_OK;
  }
  io.out(SETUP_MESSAGES.removingConfig(client.label));
  return reportRemoval(io, client.plugin.removeLeftovers());
};

const runPartialEdit = (io: CliIo, client: string | undefined, options: SetupOptions): number | undefined => {
  if (options.removeSkills) return runSkillsRemoval(io, client);
  if (options.removeConfig) return runConfigRemoval(io, client);
  if (options.demo) return runDemoEntry(io, client, DemoEntryChange.enum.add);
  if (options.removeDemo) return runDemoEntry(io, client, DemoEntryChange.enum.remove);
  return undefined;
};

export const runSetupCommand = async (args: readonly string[], io: CliIo): Promise<number> => {
  const parsed = parseClaimFlags(args, SETUP_FLAGS, SetupOptionsSchema, SETUP_POSITIONALS);
  if ('error' in parsed) return exitCodeOf(fail(io, parsed.error));
  const [client] = parsed.positionals;
  const edited = runPartialEdit(io, client, parsed.options);
  if (edited !== undefined) return edited;
  return runGuidedSetup(
    io,
    client,
    () => ensureOwnerClaimed(io, parsed.options),
    (profile) => offerSignIn(io, profile),
    parsed.options.profile,
    parsed.options.config,
  );
};
