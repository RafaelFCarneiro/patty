import { posix, win32 } from 'node:path';
import * as R from 'remeda';
import { PACKAGE_SPEC, PRODUCT_NAME } from '../../models/package.js';
import { McpTransport } from '../../models/transport.js';
import { DEFAULT_PROXY_TRUST, PROXY_PORT_ENV_VAR } from '../../models/proxy-listener.js';
import { LOOPBACK_HOST } from '../../common/net.js';
import {
  SERVICE_ENV_VAR,
  SERVICE_UPDATE_CHECK_ENV_VAR,
  SERVICE_UNIT_NAME,
  ServicePlatform,
  type ServiceManifest,
  type ServiceRunner,
  type ServiceUnitFile,
  type ServiceUnitSpec,
  type UnitPlaces,
} from '../../models/service.js';

const DESCRIPTION = `${PRODUCT_NAME} background service`;
const SYSTEMD_RESTART_SECONDS = 5;
const TASK_RESTART_COUNT = 3;
const TASK_RESTART_INTERVAL = 'PT1M';
/** npx without a prompt for the package it fetches. */
const NPX_YES = '-y';
/** npm runs a package's bin through `/bin/sh`, whose `#!/usr/bin/env node` then needs this Node on PATH. */
const POSIX_SYSTEM_PATH = ['/usr/bin', '/bin'];
const PATH_VAR = 'PATH';

/** The environment the service starts with: HTTP mode, the proxy listener and its trust, whatever the service
 *  manager's own environment holds, and the key file only when agreed. */
export const environmentOf = (manifest: ServiceManifest): Record<string, string> => ({
  MCP_TRANSPORT: McpTransport.enum.http,
  HOST: LOOPBACK_HOST,
  PORT: String(manifest.port),
  [PROXY_PORT_ENV_VAR]: String(manifest.proxyPort),
  PUBLIC_URL: manifest.publicUrl,
  TRUST_PROXY: DEFAULT_PROXY_TRUST,
  DB_PATH: manifest.dbPath,
  [SERVICE_ENV_VAR]: manifest.platform,
  ...(manifest.keyFile === undefined ? {} : { PATTY_DB_KEY_FILE: manifest.keyFile }),
});

/** The folder this Node runs from, in the platform's own path syntax. */
const nodeFolderOf = (platform: ServicePlatform, nodePath: string): string =>
  platform === ServicePlatform.enum.task ? win32.dirname(nodePath) : posix.dirname(nodePath);

/** Only this Node and the system's shell tools; the Scheduled Task, whose `cmd` needs Windows' own, puts it first. */
const searchPathOf = (platform: ServicePlatform, nodePath: string): string => {
  const nodeFolder = nodeFolderOf(platform, nodePath);
  return platform === ServicePlatform.enum.task
    ? `${nodeFolder};%${PATH_VAR}%`
    : [nodeFolder, ...POSIX_SYSTEM_PATH].join(posix.delimiter);
};

export const specOf = (
  manifest: ServiceManifest,
  runner: ServiceRunner,
  places: UnitPlaces,
  logFile: string,
): ServiceUnitSpec => ({
  unitName: manifest.unitName,
  nodePath: runner.nodePath,
  npxCli: runner.npxCli,
  workingDirectory: places.serviceDirectory,
  logFile,
  environment: {
    ...environmentOf(manifest),
    [PATH_VAR]: searchPathOf(manifest.platform, runner.nodePath),
    [SERVICE_UPDATE_CHECK_ENV_VAR]: runner.updateCheck,
  },
});

/** What each unit runs: this Node, the npx that came with it, and npm's latest version of the package. */
const argumentsOf = (spec: ServiceUnitSpec): string[] => [spec.nodePath, spec.npxCli, NPX_YES, PACKAGE_SPEC];

const XML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};
const escapeXml = (value: string): string => value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);

const plistString = (value: string): string => `<string>${escapeXml(value)}</string>`;
const plistEntries = (environment: Readonly<Record<string, string>>): string[] =>
  R.pipe(
    R.entries(environment),
    R.flatMap(([name, value]) => [`      <key>${escapeXml(name)}</key>`, `      ${plistString(value)}`]),
  );

/** A LaunchAgent that restarts the service after a failed exit, the restart code included; a clean stop ends it. */
export const launchdPlist = (spec: ServiceUnitSpec): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  ${plistString(spec.unitName)}`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...argumentsOf(spec).map((argument) => `    ${plistString(argument)}`),
    '  </array>',
    '  <key>WorkingDirectory</key>',
    `  ${plistString(spec.workingDirectory)}`,
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    ...plistEntries(spec.environment),
    '  </dict>',
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <dict>',
    '    <key>SuccessfulExit</key>',
    '    <false/>',
    '  </dict>',
    '  <key>StandardOutPath</key>',
    `  ${plistString(spec.logFile)}`,
    '  <key>StandardErrorPath</key>',
    `  ${plistString(spec.logFile)}`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');

/** systemd expands `%` specifiers in every value, so a literal one is doubled. */
const systemdLiteral = (value: string): string => value.replace(/%/g, '%%');
const systemdQuote = (value: string): string =>
  `"${systemdLiteral(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** ExecStart also expands `$NAME`, so its arguments double a literal `$`. */
const ESCAPED_DOLLAR = '$$$$'; // a replacement pattern: `$$` in it writes one `$`
const systemdArgument = (value: string): string => systemdQuote(value).replace(/\$/g, ESCAPED_DOLLAR);

/** A user unit that restarts after a failure, the restart code included. */
export const systemdFile = (spec: ServiceUnitSpec): string =>
  [
    '[Unit]',
    `Description=${DESCRIPTION}`,
    '',
    '[Service]',
    'Type=simple',
    `ExecStart=${argumentsOf(spec).map(systemdArgument).join(' ')}`,
    `WorkingDirectory=${systemdLiteral(spec.workingDirectory)}`,
    ...R.entries(spec.environment).map(([name, value]) => `Environment=${systemdQuote(`${name}=${value}`)}`),
    'Restart=on-failure',
    `RestartSec=${SYSTEMD_RESTART_SECONDS}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');

const cmdQuote = (value: string): string => `"${value}"`;

/** A Scheduled Task carries no environment of its own, so its action sets it in `cmd` before starting Node. */
export const taskCommandLine = (spec: ServiceUnitSpec): string => {
  const assignments = R.entries(spec.environment).map(([name, value]) => `set "${name}=${value}"`);
  const start = `${argumentsOf(spec).map(cmdQuote).join(' ')} >> ${cmdQuote(spec.logFile)} 2>&1`;
  return `/d /s /c "${[...assignments, start].join(' && ')}"`;
};

/** A logon task for this user. The Task Scheduler restarts only a task that failed to start, so an exit with the
 *  restart code waits for the next logon there. */
export const scheduledTaskXml = (spec: ServiceUnitSpec, user: string): string =>
  [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    `  <RegistrationInfo><Description>${escapeXml(DESCRIPTION)}</Description></RegistrationInfo>`,
    `  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${escapeXml(user)}</UserId></LogonTrigger></Triggers>`,
    '  <Principals>',
    '    <Principal id="Author">',
    `      <UserId>${escapeXml(user)}</UserId>`,
    '      <LogonType>InteractiveToken</LogonType>',
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    `    <RestartOnFailure><Interval>${TASK_RESTART_INTERVAL}</Interval><Count>${TASK_RESTART_COUNT}</Count></RestartOnFailure>`,
    '    <Hidden>true</Hidden>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    '      <Command>cmd.exe</Command>',
    `      <Arguments>${escapeXml(taskCommandLine(spec))}</Arguments>`,
    `      <WorkingDirectory>${escapeXml(spec.workingDirectory)}</WorkingDirectory>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\n');

const UNIT_PATHS = {
  [ServicePlatform.enum.launchd]: ({ home }: UnitPlaces) =>
    posix.join(home, 'Library', 'LaunchAgents', `${SERVICE_UNIT_NAME[ServicePlatform.enum.launchd]}.plist`),
  [ServicePlatform.enum.systemd]: ({ home }: UnitPlaces) =>
    posix.join(home, '.config', 'systemd', 'user', SERVICE_UNIT_NAME[ServicePlatform.enum.systemd]),
  [ServicePlatform.enum.task]: ({ serviceDirectory }: UnitPlaces) =>
    win32.join(serviceDirectory, `${SERVICE_UNIT_NAME[ServicePlatform.enum.task]}.xml`),
} as const satisfies Record<ServicePlatform, (places: UnitPlaces) => string>;

const UNIT_CONTENTS = {
  [ServicePlatform.enum.launchd]: (spec: ServiceUnitSpec) => launchdPlist(spec),
  [ServicePlatform.enum.systemd]: (spec: ServiceUnitSpec) => systemdFile(spec),
  [ServicePlatform.enum.task]: (spec: ServiceUnitSpec, { user }: UnitPlaces) => scheduledTaskXml(spec, user),
} as const satisfies Record<ServicePlatform, (spec: ServiceUnitSpec, places: UnitPlaces) => string>;

/** Where each platform reads its unit: known from the platform alone, so a unit can go without its manifest. */
export const pathOf = (platform: ServicePlatform, places: UnitPlaces): string => UNIT_PATHS[platform](places);

export const fileFor = (platform: ServicePlatform, spec: ServiceUnitSpec, places: UnitPlaces): ServiceUnitFile => ({
  path: pathOf(platform, places),
  contents: UNIT_CONTENTS[platform](spec, places),
});
