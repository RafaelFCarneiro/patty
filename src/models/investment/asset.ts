import { z } from 'zod';
import { withPersistenceMeta } from '@rfc0/effect-runner';
import { ConfirmationValue, type Deletion } from '../deletion.js';
import {
  validation,
  type Ambiguous,
  type DuplicateName,
  type InUse,
  type NotFound,
  type ValidationError,
} from '../error.js';
import { Id } from '../id.js';
import { CurrencyCode } from '../money.js';
import { IsoTimestamp, UtcTimestamp } from '../timestamp.js';

export const ASSET_ENTITY_TAG = 'asset';
export const ASSET_PRICE_ENTITY_TAG = 'asset_price';

export const EXCHANGE_SEPARATOR = ':';

export const AssetClass = z.enum(['stock', 'etf', 'reit', 'bdr', 'fixed_income']);
export type AssetClass = z.infer<typeof AssetClass>;

export const AssetPricing = z.enum(['market', 'manual']);
export type AssetPricing = z.infer<typeof AssetPricing>;

export const AssetSchema = z.object({
  id: Id.describe('Unique asset identifier'),
  symbol: z.string().trim().min(1).describe('Ticker or product code, e.g. NU, KNCR11, TESOURO-SELIC-2031'),
  exchange: z
    .string()
    .trim()
    .min(1)
    .refine((exchange) => !exchange.includes(EXCHANGE_SEPARATOR), {
      message: `must not contain "${EXCHANGE_SEPARATOR}": it separates the exchange from the symbol in a reference`,
    })
    .describe('Where it is quoted, e.g. NYSE, B3; unique together with the symbol'),
  name: z.string().trim().min(1).describe('Display name, e.g. "Nu Holdings"'),
  assetClass: AssetClass.describe('stock | etf | reit (FII) | bdr | fixed_income'),
  currency: CurrencyCode.describe('Quote currency: the price of one unit is expressed in this currency'),
  pricing: AssetPricing.describe('market (a public quote exists) | manual (the agent posts the value)'),
});
export type Asset = z.infer<typeof AssetSchema>;

export const AssetEntitySchema = withPersistenceMeta(AssetSchema);
export type AssetEntity = z.infer<typeof AssetEntitySchema>;

export const RegisterAssetSchema = AssetSchema.omit({ id: true });
export type RegisterAsset = z.infer<typeof RegisterAssetSchema>;

export const ASSET_REF_DESCRIPTION = 'Asset symbol (e.g. "NU"), or "EXCHANGE:SYMBOL" (e.g. "NYSE:NU") when ambiguous';

export const UpdateAssetSchema = AssetSchema.pick({
  symbol: true,
  exchange: true,
  name: true,
  assetClass: true,
  pricing: true,
})
  .partial()
  .extend({
    asset: z.string().min(1).describe(ASSET_REF_DESCRIPTION),
    currency: z
      .unknown()
      .optional()
      .describe('Cannot be changed: any value is refused. An unused asset can be deleted and registered again'),
  });
export type UpdateAsset = z.infer<typeof UpdateAssetSchema>;

export const DeleteAssetSchema = z.object({
  asset: z.string().min(1).describe(ASSET_REF_DESCRIPTION),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteAssetInput = z.infer<typeof DeleteAssetSchema>;

export const PRICE_AS_OF_DESCRIPTION =
  'The `asOf` of the price, in any offset (`priceAsOf` of the asset list as it is)';

export const DeleteAssetPriceSchema = z.object({
  asset: z.string().min(1).describe(ASSET_REF_DESCRIPTION),
  asOf: IsoTimestamp.describe(PRICE_AS_OF_DESCRIPTION),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteAssetPriceInput = z.infer<typeof DeleteAssetPriceSchema>;

export const AssetPriceSchema = z.object({
  id: Id.describe('Unique asset price identifier'),
  assetId: Id.describe('The asset this price quotes'),
  price: z.number().positive().describe('Price of ONE unit in the asset currency, as of `asOf`'),
  asOf: UtcTimestamp.describe('UTC timestamp this price was observed/sourced'),
  source: z.string().min(1).nullable().describe('Free-text provenance (e.g. "B3 close"), or null if unspecified'),
});
export type AssetPrice = z.infer<typeof AssetPriceSchema>;

export const AssetPriceEntitySchema = withPersistenceMeta(AssetPriceSchema);
export type AssetPriceEntity = z.infer<typeof AssetPriceEntitySchema>;

export const SetAssetPriceSchema = z.object({
  asset: z.string().min(1).describe(ASSET_REF_DESCRIPTION),
  price: z.number().positive().describe('Price of ONE unit in the asset currency, as of `asOf`'),
  asOf: IsoTimestamp.describe('ISO 8601 timestamp this price was observed/sourced'),
  source: z.string().min(1).optional().describe('Free-text provenance, e.g. "B3 close", "yahoo"'),
});
export type SetAssetPriceInput = z.infer<typeof SetAssetPriceSchema>;

export const STALE_ONLY_DESCRIPTION = 'Only assets whose price is missing or stale — the ones that need a refresh';

export const ListAssetsSchema = z.object({
  assetClass: AssetClass.optional().describe('Only assets of this class'),
  staleOnly: z.boolean().optional().describe(STALE_ONLY_DESCRIPTION),
});
export type ListAssetsInput = z.infer<typeof ListAssetsSchema>;

export const AssetViewSchema = AssetSchema.extend({
  price: z.number().positive().nullable().describe('Latest price of one unit; null when none was ever posted'),
  priceAsOf: UtcTimestamp.nullable().describe('When the latest price was observed'),
  stale: z.boolean().describe('True when the latest price is older than its pricing class allows'),
  noPrice: z.boolean().describe('True when no price was ever posted'),
});
export type AssetView = z.infer<typeof AssetViewSchema>;

export const RegisterAssetResultSchema = z.object({
  asset: AssetSchema,
  created: z.boolean().describe('False when the symbol and exchange were already registered'),
  warnings: z.array(z.string()).optional().describe('Fields of the request that differ from what is registered'),
});
export type RegisterAssetResult = z.infer<typeof RegisterAssetResultSchema>;

export const AssetPriceViewSchema = z.object({
  asset: z.string().describe('EXCHANGE:SYMBOL of the priced asset'),
  price: z.number().positive(),
  asOf: UtcTimestamp,
  source: z.string().min(1).optional(),
});
export type AssetPriceView = z.infer<typeof AssetPriceViewSchema>;

export const AssetDeletionPreviewSchema = z.object({
  asset: AssetSchema,
  prices: z.number().int().describe('Saved prices that are deleted with the asset'),
  firstPriceAsOf: UtcTimestamp.nullable().describe('The oldest of those prices; null with none'),
  lastPriceAsOf: UtcTimestamp.nullable().describe('The newest of those prices; null with none'),
});
export type AssetDeletionPreview = z.infer<typeof AssetDeletionPreviewSchema>;

export const AssetPriceDeletionPreviewSchema = z.object({
  price: AssetPriceViewSchema,
  isCurrent: z.boolean().describe('True when this is the newest price of the asset'),
  becomesCurrent: AssetPriceViewSchema.nullable()
    .optional()
    .describe('Present when isCurrent: the price that becomes current, or null when the asset is left with none'),
});
export type AssetPriceDeletionPreview = z.infer<typeof AssetPriceDeletionPreviewSchema>;

export const AssetRemovalResultSchema = z.object({ deleted: z.boolean() });
export type AssetRemovalResult = z.infer<typeof AssetRemovalResultSchema>;
export type AssetDeletion = Deletion<AssetDeletionPreview, AssetRemovalResult>;
export type AssetPriceDeletion = Deletion<AssetPriceDeletionPreview, AssetRemovalResult>;

export type AssetPriceBulkItem<E = unknown> =
  { status: 'ok'; price: AssetPriceView } | { status: 'error'; asset: string; error: E };

export type AssetReferences = { investmentEvents: number; dividends: number };

export type AssetError =
  NotFound<'asset'> | Ambiguous<'asset'> | DuplicateName<'asset'> | InUse<'asset', AssetReferences> | ValidationError;

const CURRENCY_IMMUTABLE_MESSAGE =
  'currency cannot be changed: every price and cost already saved is in it. An unused asset can be deleted and ' +
  'registered again';

export const assetErrors = {
  currencyImmutable: validation([CURRENCY_IMMUTABLE_MESSAGE]) satisfies AssetError,
  keyTaken: (label: string): AssetError => ({ code: 'duplicate_name', entity: 'asset', name: label }),
  inUse: (label: string, references: AssetReferences): AssetError => ({
    code: 'in_use',
    entity: 'asset',
    name: label,
    references,
  }),
};

export type AssetRef = { symbol: string; exchange: string | null };

export const DEFAULT_PRICE_STALE_HOURS = 24;
export const DEFAULT_MANUAL_PRICE_STALE_DAYS = 31;

export type PriceStalenessThresholds = { marketHours: number; manualDays: number };

export type RegisterPlan = { asset: Asset; created: boolean; renamed: boolean; warnings: string[] };

export type PricePlan = { price: AssetPrice; view: AssetPriceView };
