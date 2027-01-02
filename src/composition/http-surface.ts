import type { FastifyRequest } from 'fastify';
import type { ChangeBus } from '@rfc0/effect-runner';
import type { Tenancy } from '../controllers/deps.js';
import type { HttpContext } from '../diplomat/http/context.js';
import { errorForLog, loggedMessageOf, redactSecretQuery, withoutQueryParameters } from '../logic/auth/redact.js';
import type { ChangeEvent } from '../models/tenancy.js';

// Cookies and bearer credentials must never reach a log line (ADR-033 §2), whatever a serializer adds.
const REDACTED_LOG_PATHS = ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'];
const LOG_CENSOR = '[Redacted]';

// Fastify's own `req` serializer, except that a secret in the query string (an invite code in
// `/ui/access/invite?code=…`) is replaced: redaction paths cannot reach inside a URL.
const requestForLog = (req: FastifyRequest) => ({
  method: req.method,
  url: redactSecretQuery(req.url),
  version: String(req.headers['accept-version'] ?? '') || undefined,
  host: req.host,
  remoteAddress: req.ip,
  remotePort: req.socket?.remotePort,
});

const scrubbed = (argument: unknown): unknown =>
  typeof argument === 'string' ? withoutQueryParameters(argument) : argument;

// The logger takes a line's message from the error itself when none is given, past every serializer.
function logScrubbed(this: unknown, args: unknown[], method: (...values: unknown[]) => void): void {
  const [first, message = loggedMessageOf(first), ...rest] = args;
  const values = message === undefined ? [first] : [first, message, ...rest];
  method.apply(this, values.map(scrubbed));
}

export const httpLoggerOptions = (enabled: boolean) =>
  enabled
    ? {
        redact: { paths: REDACTED_LOG_PATHS, censor: LOG_CENSOR },
        serializers: { req: requestForLog, err: errorForLog },
        hooks: { logMethod: logScrubbed },
      }
    : false;

export type HttpSurface = Tenancy & {
  publicDeps: HttpContext['publicDeps'];
  changeBus: Pick<ChangeBus<ChangeEvent>, 'subscribe'>;
};
