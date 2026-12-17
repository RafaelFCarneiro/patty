import { MCP_PATH } from '../../models/auth/bearer.js';
import { UI_ROOT_PATH } from '../../models/auth/origin.js';
import { httpOrigin, LOOPBACK_HOST } from '../../common/net.js';
import {
  ServicePlatform,
  ServiceState,
  UpdateStep,
  type ServiceManifest,
  type ServiceStatus,
  type ServiceUpdate,
} from '../../models/service.js';
import { PUBLIC_URL_FLAG } from '../../wire/in/cli.js';
import { SERVICE_COMMAND, SERVICE_REINSTALL_STEP, SERVICE_UPDATE_COMMAND } from './service-messages.js';

const portsLine = (manifest: ServiceManifest): string =>
  `Main port ${manifest.port} (this computer: ${httpOrigin(LOOPBACK_HOST, manifest.port)}${UI_ROOT_PATH}) · ` +
  `proxy listener ${manifest.proxyPort}, published as ${manifest.publicUrl}${MCP_PATH}`;

export const WINDOWS_EXPERIMENTAL =
  'The Windows service is experimental: it has not been tried on every Windows setup. Check it with ' +
  `\`${SERVICE_COMMAND} status\`, and tell us what you find.`;

export const SERVICE_OUTPUT = {
  installed: (manifest: ServiceManifest): string =>
    [
      `The background service is installed and started: ${manifest.unitName}, version ${manifest.version}.`,
      portsLine(manifest),
      `Point your proxy at port ${manifest.proxyPort}, never at the main port.`,
      ...(manifest.platform === ServicePlatform.enum.task ? [WINDOWS_EXPERIMENTAL] : []),
    ].join('\n'),
  updated: ({ from, to, step }: ServiceUpdate): string =>
    step === UpdateStep.enum.restart
      ? `The background service is already on the latest version (${from}); it was restarted.`
      : `The background service moved from ${from} to ${to.version} and started again.`,
  removed: (version: string | null): string =>
    `The background service${version === null ? '' : ` (${version})`} is stopped and removed. ` +
    'The database and its key are untouched.',
};

const FIXES = {
  [ServiceState.enum.not_installed]: `Install it with \`${SERVICE_COMMAND} install --${PUBLIC_URL_FLAG} <https://…>\`.`,
  [ServiceState.enum.manifest_unreadable]: `Its manifest cannot be read: ${SERVICE_REINSTALL_STEP}.`,
  [ServiceState.enum.current]: 'Nothing to fix.',
  [ServiceState.enum.older_than_database]:
    `It is older than the database (a newer version migrated it) and stays stopped: run \`${SERVICE_UPDATE_COMMAND}\`.`,
  [ServiceState.enum.not_running]:
    `It is installed but not running: run \`${SERVICE_UPDATE_COMMAND}\` to start it again.`,
} as const satisfies Record<ServiceState, string>;

const yesNo = (value: boolean): string => (value ? 'yes' : 'no');

export const statusLines = ({ observation, state, ownVersion }: ServiceStatus): string[] => {
  if (!observation.installed) return [`Installed: no (this version: ${ownVersion})`, FIXES[state]];
  if (observation.manifest === null)
    return [`Installed: yes, manifest unreadable (${observation.reason})`, FIXES[state]];
  const { manifest, running } = observation;
  const database = state === ServiceState.enum.older_than_database ? 'newer than the service' : 'in step';
  return [
    `Installed: yes (${manifest.platform}, ${manifest.unitName})`,
    `Running: ${yesNo(running)}`,
    `Versions: service ${manifest.version} · this ${ownVersion} · database ${database}`,
    portsLine(manifest),
    FIXES[state],
  ];
};
