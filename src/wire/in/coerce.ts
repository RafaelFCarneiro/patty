import { z } from 'zod';

// A list given once in a query string arrives as a plain string.
export const coerceToArray = (v: unknown) => (typeof v === 'string' ? [v] : v);
export const coerceToNumber = (v: unknown) => (typeof v === 'string' ? Number(v) : v);

// Bare regex (no custom message) — matches the inline checks previously duplicated across
// diplomat/http/routes.ts query/body validators, now a single named schema both the runtime
// validation and the route's OpenAPI documentation (routes.ts) derive from.
export const IsoDateQuerySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
