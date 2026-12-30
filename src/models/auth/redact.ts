import { INVITE_CODE_PARAM } from './origin.js';

export const SECRET_QUERY_PARAMS: readonly string[] = [INVITE_CODE_PARAM];

export const REDACTED = '[Redacted]';

export const NAME_VALUE_SEPARATOR = '=';

// A cause chain that loops back on itself must still end.
export const MAX_LOGGED_CAUSES = 5;
