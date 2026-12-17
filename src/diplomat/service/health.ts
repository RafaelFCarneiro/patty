import { z } from 'zod';
import { httpOrigin, LOOPBACK_HOST } from '../../common/net.js';
import { HEALTH_PATH } from '../http/auth-paths.js';
import { ServiceVersion } from '../../models/service.js';

/** A health probe on this computer answers at once; one that does not is a service that is not serving yet. */
const HEALTH_TIMEOUT_MS = 2000;

const ReportedVersion = z.object({ version: ServiceVersion });

/** The version the process listening on this loopback port reports, or undefined when it does not answer. */
export const reportedVersion = async (port: number): Promise<string | undefined> => {
  try {
    const res = await fetch(`${httpOrigin(LOOPBACK_HOST, port)}${HEALTH_PATH}`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    const decoded = ReportedVersion.safeParse(res.ok ? await res.json() : null);
    return decoded.success ? decoded.data.version : undefined;
  } catch {
    // Nothing listening, or too slow to answer: the version is not known.
    return undefined;
  }
};
