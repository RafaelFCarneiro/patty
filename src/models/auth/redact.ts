import { INVITE_CODE_PARAM, NEXT_PARAM } from './origin.js';

export const SECRET_QUERY_PARAMS: readonly string[] = [INVITE_CODE_PARAM];

export const NESTED_URL_PARAMS: readonly string[] = [NEXT_PARAM];

// Each level costs a decode and an encode of the rest, and the URL is the caller's to choose.
export const MAX_NESTED_URLS = 5;

export const REDACTED = '[Redacted]';

export const NAME_VALUE_SEPARATOR = '=';

// A cause chain that loops back on itself must still end.
export const MAX_LOGGED_CAUSES = 5;
