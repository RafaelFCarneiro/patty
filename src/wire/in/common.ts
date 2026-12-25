import { z } from 'zod';

// Generic path-param / query shapes shared across many routes' `req.params`/`req.query` reads
// (diplomat/http/routes.ts) — not owned by any single domain, so they don't belong in one
// domain's wire/in file. routes.ts casts these directly rather than parsing them today
// (tracked as tech debt: github.com/RafaelFCarneiro/patty/issues/76), so these schemas
// back the OpenAPI documentation only, not runtime validation.
export const NameParamSchema = z.object({ name: z.string().min(1) });
export type NameParam = z.infer<typeof NameParamSchema>;

/** The path of a route that resolves what it names: an account, card, category or sub-category. */
export const NameOrIdParamSchema = z.object({ name: z.string().min(1).describe('Name or id') });
export const SubCategoryParamSchema = z.object({
  name: z.string().min(1).describe('Name, "Name (Parent)" when two share it, or id'),
});

export const IdParamSchema = z.object({ id: z.string().min(1) });
export type IdParam = z.infer<typeof IdParamSchema>;

// A query string never carries a real boolean — every boolean query flag parses as this literal
// "true"/"false" pair, converted by a `.transform()` on the schema that uses it (includeTotal,
// SearchTransactionsQuerySchema).
export const BooleanQuerySchema = z.enum(['true', 'false']);
