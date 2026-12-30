import { SECRET_QUERY_PARAMS, REDACTED, NAME_VALUE_SEPARATOR, MAX_LOGGED_CAUSES } from '../../models/auth/redact.js';

// A failed statement's message lists its bound values after this line, and the stack repeats it up to its first frame.
const QUERY_PARAMETERS = /(\nparams: )[\s\S]*?(?=\n {4}at |$)/g;

export const withoutQueryParameters = (text: string): string => text.replace(QUERY_PARAMETERS, `$1${REDACTED}`);

const chainOf = (error: unknown, depth = 0): Error[] =>
  error instanceof Error && depth < MAX_LOGGED_CAUSES ? [error, ...chainOf(error.cause, depth + 1)] : [];

// Only these members: a database error also carries the statement's bound values as a property of its own.
export const errorForLog = (error: unknown) => {
  const chain = chainOf(error);
  return {
    type: chain[0]?.constructor.name ?? typeof error,
    message: chain.map((link) => withoutQueryParameters(link.message)).join(': '),
    stack: chain.map((link) => withoutQueryParameters(link.stack ?? '')).join('\ncaused by: '),
    code: (error as { code?: unknown } | null)?.code,
  };
};

/** The message a logger would take from the error itself, without the bound values. */
export const loggedMessageOf = (first: unknown): string | undefined => {
  const error = first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
  return error instanceof Error ? withoutQueryParameters(error.message) : undefined;
};

const nameOf = (pair: string): string => {
  const raw = pair.split(NAME_VALUE_SEPARATOR)[0] ?? '';
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
};

const isSecretPair = (pair: string): boolean =>
  pair.includes(NAME_VALUE_SEPARATOR) && SECRET_QUERY_PARAMS.includes(nameOf(pair));

const redactedPair = (pair: string): string =>
  `${pair.slice(0, pair.indexOf(NAME_VALUE_SEPARATOR))}${NAME_VALUE_SEPARATOR}${REDACTED}`;

export const redactSecretQuery = (url: string): string => {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  const fragmentStart = url.indexOf('#', queryStart);
  const queryEnd = fragmentStart === -1 ? url.length : fragmentStart;
  const query = url
    .slice(queryStart + 1, queryEnd)
    .split('&')
    .map((pair) => (isSecretPair(pair) ? redactedPair(pair) : pair))
    .join('&');
  return `${url.slice(0, queryStart + 1)}${query}${url.slice(queryEnd)}`;
};
