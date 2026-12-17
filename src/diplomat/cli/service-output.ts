import { MCP_PATH } from '../../models/auth/bearer.js';
import { UI_ROOT_PATH } from '../../models/auth/origin.js';
import { httpOrigin, LOOPBACK_HOST } from '../../common/net.js';
import {
  SERVICE_INSTALL_COMMAND,
  SERVICE_COMMAND,
  SERVICE_REINSTALL_STEP,
  ServicePlatform,
  ServiceState,
  type ServiceManifest,
  type ServiceStatus,
} from '../../models/service.js';

const portsLine = (manifest: ServiceManifest): string =>
  `Main port ${manifest.port} (this computer: ${httpOrigin(LOOPBACK_HOST, manifest.port)}${UI_ROOT_PATH}) · ` +
  `proxy listener ${manifest.proxyPort}, published as ${manifest.publicUrl}${MCP_PATH}`;

export const WINDOWS_EXPERIMENTAL =
  'The Windows service is experimental: it has not been tried on every Windows setup. Check it with ' +
  `\`${SERVICE_COMMAND} status\`, and tell us what you find.`;

export const SERVICE_OUTPUT = {
  installed: (manifest: ServiceManifest): string =>
    [
      `The background service is installed and started: ${manifest.unitName}, on npm's latest version. It updates itself.`,
      portsLine(manifest),
      `Point your proxy at port ${manifest.proxyPort}, never at the main port.`,
      ...(manifest.platform === ServicePlatform.enum.task ? [WINDOWS_EXPERIMENTAL] : []),
    ].join('\n'),
  removed: 'The background service is stopped and removed. The database and its key are untouched.',
};

const FIXES = {
  [ServiceState.enum.not_installed]: `Install it with \`${SERVICE_INSTALL_COMMAND}\`.`,
  [ServiceState.enum.running]: 'Nothing to fix.',
  [ServiceState.enum.not_running]: `It is installed but not running: ${SERVICE_REINSTALL_STEP}.`,
} as const satisfies Record<ServiceState, string>;

/** Said when the running service did not answer on its proxy port, or is not running. */
export const VERSION_UNKNOWN = 'unknown';

const yesNo = (value: boolean): string => (value ? 'yes' : 'no');

export const statusLines = ({ observation, state, ownVersion }: ServiceStatus): string[] => {
  if (!observation.installed) return [`Installed: no (this version: ${ownVersion})`, FIXES[state]];
  const { manifest, running, version } = observation;
  return [
    manifest === null
      ? `Installed: yes, manifest unreadable (${SERVICE_REINSTALL_STEP})`
      : `Installed: yes (${manifest.platform}, ${manifest.unitName})`,
    `Running: ${yesNo(running)}`,
    `Versions: service ${version ?? VERSION_UNKNOWN} · this ${ownVersion}`,
    ...(manifest === null ? [] : [portsLine(manifest)]),
    FIXES[state],
  ];
};
