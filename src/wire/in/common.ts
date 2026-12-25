import { z } from 'zod';
import { ASSET_REF_DESCRIPTION, PRICE_AS_OF_DESCRIPTION } from '../../models/investment/asset.js';

// Generic path-param / query shapes shared across many routes' `req.params`/`req.query` reads
// (diplomat/http/routes.ts) — not owned by any single domain, so they don't belong in one
// domain's wire/in file. routes.ts casts these directly rather than parsing them today
// (tracked as tech debt: github.com/RafaelFCarneiro/patty/issues/76), so these schemas
// back the OpenAPI documentation only, not runtime validation.
export const NameParamSchema = z.object({ name: z.string().min(1) });
export type NameParam = z.infer<typeof NameParamSchema>;

export const IdParamSchema = z.object({ id: z.string().min(1) });
export type IdParam = z.infer<typeof IdParamSchema>;

export const AssetParamSchema = z.object({ asset: z.string().min(1).describe(ASSET_REF_DESCRIPTION) });
export const AssetPriceParamSchema = AssetParamSchema.extend({
  asOf: z.string().min(1).describe(PRICE_AS_OF_DESCRIPTION),
});

// A query string never carries a real boolean — every boolean query flag parses as this literal
// "true"/"false" pair, converted by a `.transform()` on the schema that uses it (includeTotal,
// SearchTransactionsQuerySchema).
export const BooleanQuerySchema = z.enum(['true', 'false']);
