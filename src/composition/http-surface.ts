import type { FastifyRequest } from 'fastify';
import type { ChangeBus } from '@rfc0/effect-runner';
import type { Tenancy } from '../controllers/deps.js';
import type { HttpContext } from '../diplomat/http/context.js';
import { withoutQueryParameters, redactSecretQuery } from '../logic/auth/redact.js';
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

// A cause chain that loops back on itself must still end.
const MAX_LOGGED_CAUSES = 5;

const chainOf = (error: unknown, depth = 0): Error[] =>
  error instanceof Error && depth < MAX_LOGGED_CAUSES ? [error, ...chainOf(error.cause, depth + 1)] : [];

// Only these members: a database error also carries the statement's bound values as a property of its own.
const errorForLog = (error: unknown) => {
  const chain = chainOf(error);
  return {
    type: chain[0]?.constructor.name ?? typeof error,
    message: chain.map((link) => withoutQueryParameters(link.message)).join(': '),
    stack: chain.map((link) => withoutQueryParameters(link.stack ?? '')).join('\ncaused by: '),
    code: (error as { code?: unknown } | null)?.code,
  };
};

const scrubbed = (argument: unknown): unknown =>
  typeof argument === 'string' ? withoutQueryParameters(argument) : argument;

// The logger takes a line's message from the error itself when none is given, past every serializer.
const messageOf = (first: unknown): string | undefined => {
  const error = first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
  return error instanceof Error ? withoutQueryParameters(error.message) : undefined;
};

function logScrubbed(this: unknown, args: unknown[], method: (...values: unknown[]) => void): void {
  const [first, message = messageOf(first), ...rest] = args;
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
