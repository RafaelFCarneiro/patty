import {
  MAX_LOGGED_CAUSES,
  MAX_NESTED_URLS,
  NAME_VALUE_SEPARATOR,
  NESTED_URL_PARAMS,
  REDACTED,
  REDACTED_QUERY_PARAMS,
} from '../../models/auth/redact.js';

// A failed statement's message lists its bound values from this line to its end.
const QUERY_PARAMETERS = /(\nparams: )[\s\S]*$/;
const STACK_FRAMES = /^(\n {4}at |$)/;

export const withoutQueryParameters = (text: string): string => text.replace(QUERY_PARAMETERS, `$1${REDACTED}`);

// A bound value can hold a line that looks like a frame, so the frames start where the message itself ends.
const stackForLog = ({ message, stack = '' }: Error): string => {
  const frames = stack.slice(stack.indexOf(message) + message.length);
  const isIntact = stack.includes(message) && STACK_FRAMES.test(frames);
  return isIntact
    ? `${withoutQueryParameters(stack.slice(0, stack.length - frames.length))}${frames}`
    : withoutQueryParameters(stack);
};

const chainOf = (error: unknown, depth = 0): Error[] =>
  error instanceof Error && depth < MAX_LOGGED_CAUSES ? [error, ...chainOf(error.cause, depth + 1)] : [];

// Only these members: a database error also carries the statement's bound values as a property of its own.
export const errorForLog = (error: unknown) => {
  const chain = chainOf(error);
  return {
    type: chain[0]?.constructor.name ?? typeof error,
    message: chain.map((link) => withoutQueryParameters(link.message)).join(': '),
    stack: chain.map(stackForLog).join('\ncaused by: '),
    code: (error as { code?: unknown } | null)?.code,
  };
};

export const loggedMessageOf = (first: unknown): string | undefined => {
  const error = first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
  return error instanceof Error ? withoutQueryParameters(error.message) : undefined;
};

const decoded = (text: string): string | null => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

const nameOf = (pair: string): string => {
  const raw = pair.split(NAME_VALUE_SEPARATOR)[0] ?? '';
  return (decoded(raw) ?? raw).toLowerCase();
};

const withValue = (pair: string, value: string): string =>
  `${pair.slice(0, pair.indexOf(NAME_VALUE_SEPARATOR))}${NAME_VALUE_SEPARATOR}${value}`;

const redactedNestedUrl = (value: string, depth: number): string => {
  const url = decoded(value);
  if (url === null || depth === MAX_NESTED_URLS) return REDACTED;
  const clean = redactedUrl(url, depth + 1);
  return clean === url ? value : encodeURIComponent(clean).replaceAll(encodeURIComponent(REDACTED), REDACTED);
};

const redactedPair = (pair: string, depth: number): string => {
  if (!pair.includes(NAME_VALUE_SEPARATOR)) return pair;
  if (REDACTED_QUERY_PARAMS.includes(nameOf(pair))) return withValue(pair, REDACTED);
  if (!NESTED_URL_PARAMS.includes(nameOf(pair))) return pair;
  return withValue(pair, redactedNestedUrl(pair.slice(pair.indexOf(NAME_VALUE_SEPARATOR) + 1), depth));
};

const redactedUrl = (url: string, depth: number): string => {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  const fragmentStart = url.indexOf('#', queryStart);
  const queryEnd = fragmentStart === -1 ? url.length : fragmentStart;
  const query = url
    .slice(queryStart + 1, queryEnd)
    .split('&')
    .map((pair) => redactedPair(pair, depth))
    .join('&');
  return `${url.slice(0, queryStart + 1)}${query}${url.slice(queryEnd)}`;
};

export const redactSecretQuery = (url: string): string => redactedUrl(url, 0);
