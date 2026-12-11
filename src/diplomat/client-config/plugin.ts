import { PluginInstallKind, type PluginInstall } from '../../models/client-config.js';
import { PLUGIN_NAME, PRODUCT_NAME } from '../../models/package.js';

const terminal = (cli: string): PluginInstall => ({ kind: PluginInstallKind.enum.commands, cli });

export const CLAUDE_CLI = 'claude';

export const CLAUDE_CODE_PLUGIN = terminal(CLAUDE_CLI);
export const COPILOT_PLUGIN = terminal('copilot');

/** Codex's CLI adds the marketplace; the plugin itself is installed from Codex's own `/plugins` menu. */
export const CODEX_PLUGIN: PluginInstall = {
  kind: PluginInstallKind.enum.in_client,
  cli: 'codex',
  app: 'Codex',
  menu: ['/plugins', PRODUCT_NAME, PLUGIN_NAME, 'Install plugin'],
};

/** VS Code has no command line for plugins: its link adds the marketplace and installs the plugin, after asking. */
export const VSCODE_PLUGIN: PluginInstall = { kind: PluginInstallKind.enum.link };
