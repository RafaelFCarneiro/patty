import type { ListChanges } from '../history.js';
import { INVITE_CODE_PARAM, NEXT_PARAM } from './origin.js';

// A caller's name can be an e-mail.
const CALLER_PARAM = 'who' satisfies keyof ListChanges;

export const REDACTED_QUERY_PARAMS: readonly string[] = [INVITE_CODE_PARAM, CALLER_PARAM];

export const NESTED_URL_PARAMS: readonly string[] = [NEXT_PARAM];

// Each level costs a decode and an encode of the rest, and the URL is the caller's to choose.
export const MAX_NESTED_URLS = 5;

export const REDACTED = '[Redacted]';

export const NAME_VALUE_SEPARATOR = '=';

// A cause chain that loops back on itself must still end.
export const MAX_LOGGED_CAUSES = 5;
