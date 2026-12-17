import { z } from 'zod';
import { ServiceVersion } from '../../models/service.js';

/** A health probe on this computer answers at once; one that does not is a service that is not serving yet. */
const HEALTH_TIMEOUT_MS = 2000;

const ReportedVersion = z.object({ version: ServiceVersion });

/** The version a health probe at this URL reports, or undefined when it does not answer with one. */
export const reportedVersion = async (healthUrl: string): Promise<string | undefined> => {
  try {
    const res = await fetch(healthUrl, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    const decoded = ReportedVersion.safeParse(res.ok ? await res.json() : null);
    return decoded.success ? decoded.data.version : undefined;
  } catch {
    return undefined;
  }
};
