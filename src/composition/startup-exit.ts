import { EXIT_FAILURE } from '../diplomat/cli/io.js';
import { serviceOutdatedMessage } from '../diplomat/cli/service-messages.js';
import { DatabaseAheadCode } from '../models/database.js';
import { SERVICE_OUTDATED_EXIT_CODE, type ServicePlatform } from '../models/service.js';
import { startupRefusalMessage, type StartupRefusal } from '../models/startup.js';

export type StartupExit = { code: number; message: string };

/**
 * How a start that was refused ends. A background service older than its database stops with its platform's
 * no-restart code, so its unit does not start it again (ADR-040 §4); every other refusal is a plain failure.
 */
export const startupExitOf = (
  refusal: StartupRefusal,
  service: ServicePlatform | undefined,
  version: string,
): StartupExit =>
  service !== undefined && refusal.code === DatabaseAheadCode.enum.database_ahead
    ? { code: SERVICE_OUTDATED_EXIT_CODE[service], message: serviceOutdatedMessage(version) }
    : { code: EXIT_FAILURE, message: startupRefusalMessage(refusal) };
