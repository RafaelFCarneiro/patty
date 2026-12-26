import { z } from 'zod';
import { ASSET_REF_DESCRIPTION, PRICE_AS_OF_DESCRIPTION, SetAssetPriceSchema } from '../../models/investment/asset.js';

const MAX_BULK_ASSET_PRICES = 100;

export const SetAssetPricesSchema = z.object({
  prices: z.array(SetAssetPriceSchema).min(1).max(MAX_BULK_ASSET_PRICES),
});
export type SetAssetPrices = z.infer<typeof SetAssetPricesSchema>;

export const AssetParamSchema = z.object({ asset: z.string().min(1).describe(ASSET_REF_DESCRIPTION) });
export const AssetPriceParamSchema = AssetParamSchema.extend({
  asOf: z.string().min(1).describe(PRICE_AS_OF_DESCRIPTION),
});
