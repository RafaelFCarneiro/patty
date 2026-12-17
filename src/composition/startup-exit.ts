import { serviceRestartMessage } from '../diplomat/cli/service-messages.js';
import { DatabaseAheadCode } from '../models/database.js';
import { SERVICE_RESTART_EXIT_CODE, ServiceRestartReason, type ServicePlatform } from '../models/service.js';
import { EXIT_FAILURE, startupRefusalMessage, type StartupExit, type StartupRefusal } from '../models/startup.js';

/**
 * How a start that was refused ends. A background service older than its database exits with the restart code, so
 * its unit starts it again and npx brings a newer version; every other refusal is a plain failure.
 */
export const startupExitOf = (
  refusal: StartupRefusal,
  service: ServicePlatform | undefined,
  version: string,
): StartupExit =>
  service !== undefined && refusal.code === DatabaseAheadCode.enum.database_ahead
    ? {
        code: SERVICE_RESTART_EXIT_CODE,
        message: serviceRestartMessage(ServiceRestartReason.enum.database_ahead, version),
      }
    : { code: EXIT_FAILURE, message: startupRefusalMessage(refusal) };
