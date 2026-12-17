import { NPX_COMMAND, LOG_PREFIX } from '../../models/package.js';
import { KEY_FILE_FLAG, LINGER_FLAG, NO_LINGER_FLAG, PROXY_PORT_FLAG } from '../../wire/in/cli.js';
import { UI_ROOT_PATH } from '../../models/auth/origin.js';
import {
  SERVICE_COMMAND,
  SERVICE_INSTALL_COMMAND,
  SERVICE_REINSTALL_STEP,
  ServiceErrorCode,
  type ServiceError,
} from '../../models/service.js';

export const SERVICE_UPDATE_COMMAND = `${SERVICE_COMMAND} update`;
const KEY_EXPORT_COMMAND = `${NPX_COMMAND} key export --to <file>`;

type Messages = { [C in ServiceError['code']]: (error: Extract<ServiceError, { code: C }>) => string };

const MESSAGES: Messages = {
  [ServiceErrorCode.enum.owner_missing]: () =>
    `no owner login exists yet, so the proxy listener would stay closed. Create it first on this computer ` +
    `(${UI_ROOT_PATH} on the main port, or \`${NPX_COMMAND} setup <client>\`), then run install again.`,
  [ServiceErrorCode.enum.not_installed]: () =>
    `no background service is installed. Run \`${SERVICE_INSTALL_COMMAND}\`.`,
  [ServiceErrorCode.enum.already_installed]: ({ version }) =>
    `the background service (${version}) is already installed. \`${SERVICE_UPDATE_COMMAND}\` moves it to the ` +
    `latest version; \`${SERVICE_COMMAND} remove\` takes it away.`,
  [ServiceErrorCode.enum.key_choice_needed]: () =>
    'the service would not find the database key in the keychain when it starts (none is unlocked then, or this ' +
    'shell takes its key from PATTY_DB_KEY or PATTY_DB_KEY_FILE, which the service does not inherit). ' +
    `It can read it from a key file instead: write one with \`${KEY_EXPORT_COMMAND}\`, outside the database's ` +
    'folder and readable only by you, and pass it with ' +
    `--${KEY_FILE_FLAG} <file> to say yes. Anyone who can read that file can open the database.`,
  [ServiceErrorCode.enum.linger_choice_needed]: () =>
    'a systemd user service runs only while you are logged in, unless lingering is on (`loginctl enable-linger`), ' +
    `which keeps it running after you log out and starts it at boot. Choose with --${LINGER_FLAG} or ` +
    `--${NO_LINGER_FLAG}. At boot no keychain is unlocked, so --${LINGER_FLAG} also needs --${KEY_FILE_FLAG}.`,
  [ServiceErrorCode.enum.key_file_refused]: ({ reason }) => `the key file was not used: ${reason}`,
  [ServiceErrorCode.enum.proxy_port_is_main_port]: ({ port }) =>
    `port ${port} is the main port, which the service owns: pass another --${PROXY_PORT_FLAG} for the proxy listener.`,
  [ServiceErrorCode.enum.main_port_invalid]: ({ port }) =>
    `the main port is ${port}, which the service cannot own: set PORT to a port from 1 to 65535, or leave it unset.`,
  [ServiceErrorCode.enum.manifest_unreadable]: ({ reason }) =>
    `the background service's manifest cannot be read (${reason}): ${SERVICE_REINSTALL_STEP}.`,
  [ServiceErrorCode.enum.latest_is_older]: ({ installed, latest }) =>
    `the service runs ${installed}, but npm's latest is ${latest}, which is older. Nothing was changed: it stays on ${installed}.`,
  [ServiceErrorCode.enum.platform_unsupported]: ({ platform }) =>
    `there is no background service on this system (${platform}): macOS, Linux and Windows only.`,
  [ServiceErrorCode.enum.database_in_service_folder]: ({ dbPath }) =>
    `the database (${dbPath}) is inside PATTY's service folder, which install, update and remove replace or delete. ` +
    'Nothing was changed: move the database elsewhere and point DB_PATH at it first.',
  [ServiceErrorCode.enum.service_failed]: ({ reason }) => reason,
};

export const serviceErrorMessage = (error: ServiceError): string =>
  (MESSAGES[error.code] as (error: ServiceError) => string)(error);

/** The one line a service older than its database logs before it exits, instead of restarting. */
export const serviceOutdatedMessage = (version: string): string =>
  `${LOG_PREFIX} this background service (${version}) is older than its database, which a newer ${NPX_COMMAND} ` +
  `migrated. It stops here instead of retrying: run \`${SERVICE_UPDATE_COMMAND}\`.`;

/** The one line a stdio start logs when it could not bring the service up to its own version; it carries on. */
export const serviceFollowFailedMessage = (reason: string): string =>
  `${LOG_PREFIX} could not move the background service to this version (${reason}). This session carries on; ` +
  `run \`${SERVICE_UPDATE_COMMAND}\`.`;

/** Why a key file was refused before it was tried: others could read it. */
export const keyFileSharedReason = (path: string): string =>
  `${path} is readable by other users: make it readable only by you (chmod 600)`;

/** Why a key file was refused before it was tried: the service's own files are deleted on update and remove. */
export const keyFileInServiceReason = (directory: string): string =>
  `${directory} is inside PATTY's service folder, which update and remove delete; keep the key file elsewhere`;

export const serviceLockTimeoutMessage = (lockPath: string): string =>
  `${LOG_PREFIX} another process is updating the background service (lock ${lockPath}).`;
