import { PluginInstallKind, type PluginInstall } from '../../models/client-config.js';

const INSTALL_VERB = 'install';
const CODEX_INSTALL_VERB = 'add';

const terminal = (cli: string, installVerb: string): PluginInstall => ({
  kind: PluginInstallKind.enum.commands,
  cli,
  installVerb,
});

export const CLAUDE_CODE_PLUGIN = terminal('claude', INSTALL_VERB);
export const COPILOT_PLUGIN = terminal('copilot', INSTALL_VERB);
export const CODEX_PLUGIN = terminal('codex', CODEX_INSTALL_VERB);

/** VS Code has no command line for plugins: its link adds the marketplace and installs the plugin, after asking. */
export const VSCODE_PLUGIN: PluginInstall = { kind: PluginInstallKind.enum.link };
