import { PluginInstallKind, type PluginInstall } from '../../models/client-config.js';

/** Where PATTY's plugin is published (Feature Design 026): the marketplace repository, its name, and the plugin. */
export const MARKETPLACE_REPOSITORY = 'RafaelFCarneiro/patty-marketplace';
export const MARKETPLACE_NAME = 'patty';
export const PLUGIN_NAME = 'patty';
export const PLUGIN_ID = `${PLUGIN_NAME}@${MARKETPLACE_NAME}`;

/** A client CLI's two steps: add the marketplace, then install the plugin with the client's own install verb. */
const terminalCommands = (cli: string, installVerb: string): PluginInstall => ({
  kind: PluginInstallKind.enum.commands,
  steps: [`${cli} plugin marketplace add ${MARKETPLACE_REPOSITORY}`, `${cli} plugin ${installVerb} ${PLUGIN_ID}`],
});

export const CLAUDE_CODE_PLUGIN = terminalCommands('claude', 'install');
export const COPILOT_PLUGIN = terminalCommands('copilot', 'install');
export const CODEX_PLUGIN = terminalCommands('codex', 'add');

/** VS Code has no command line for plugins: its link adds the marketplace and installs the plugin, after asking. */
export const VSCODE_PLUGIN: PluginInstall = {
  kind: PluginInstallKind.enum.link,
  steps: [`vscode://chat-plugin/install?source=${encodeURIComponent(MARKETPLACE_REPOSITORY)}&plugin=${PLUGIN_NAME}`],
};
