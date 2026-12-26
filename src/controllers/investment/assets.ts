import { ok, ResultAsync, safeTry } from 'neverthrow';
import * as R from 'remeda';
import type { FlowOutcome, Persistable } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { guard, okOr } from '../../common/result.js';
import { DeleteTarget } from '../../models/deletion.js';
import { notFound } from '../../models/error.js';
import { previewOrDelete } from '../deletion.js';
import * as persistence from '../../logic/persistence.js';
import {
  ASSET_ENTITY_TAG,
  ASSET_PRICE_ENTITY_TAG,
  type AssetEntity,
  type AssetPriceEntity,
  type AssetPriceView,
  type AssetView,
  type PricePlan,
  type RegisterPlan,
  type ListAssetsInput,
  type RegisterAsset,
  type RegisterAssetResult,
  type SetAssetPriceInput,
  assetErrors,
  type Asset,
  type AssetDeletion,
  type AssetPriceDeletion,
  type DeleteAssetInput,
  type DeleteAssetPriceInput,
  type UpdateAsset,
} from '../../models/investment/asset.js';
import type { Deps } from '../deps.js';
import { resolveAssetRef } from '../resolve.js';
import * as assetRules from '../../logic/investment/asset.js';
import * as timestamp from '../../logic/timestamp.js';

const registrationWrites = (plan: RegisterPlan, existing: AssetEntity | null): Persistable[] => {
  if (plan.created) return [persistence.insert({ entity: ASSET_ENTITY_TAG, model: plan.asset })];
  return existing && plan.renamed
    ? [persistence.update({ entity: ASSET_ENTITY_TAG, model: { ...existing, name: plan.asset.name } })]
    : [];
};

export const registerAsset = (
  deps: Deps,
  input: RegisterAsset,
): ResultAsync<FlowOutcome<RegisterAssetResult>, AppError> => {
  const registration = assetRules.normalizeRegistration(input);
  return ResultAsync.fromSafePromise(deps.assets.findByKey(registration.symbol, registration.exchange)).map(
    (existing) => {
      const plan = assetRules.planRegister(deps.newId(), registration, existing && assetRules.fromEntity(existing));
      return { persist: registrationWrites(plan, existing), response: assetRules.registerResult(plan) };
    },
  );
};

const priceWrite = (plan: PricePlan, existing: AssetPriceEntity | null): Persistable =>
  existing
    ? persistence.update({ entity: ASSET_PRICE_ENTITY_TAG, model: { ...plan.price, version: existing.version } })
    : persistence.insert({ entity: ASSET_PRICE_ENTITY_TAG, model: plan.price });

export const setAssetPrice = (
  deps: Deps,
  input: SetAssetPriceInput,
): ResultAsync<FlowOutcome<AssetPriceView>, AppError> =>
  safeTry(async function* () {
    const asset = yield* resolveAssetRef(deps, input.asset);
    const existing = await deps.assetPrices.findAt(asset.id, timestamp.canonical(input.asOf));
    const plan = assetRules.planPrice(deps.newId(), asset, input, existing);
    return ok({ persist: [priceWrite(plan, existing)], response: plan.view });
  });

export const listAssets = async (deps: Deps, filter: ListAssetsInput): Promise<AssetView[]> => {
  const [assets, prices] = await Promise.all([deps.assets.list(), deps.assetPrices.latest()]);
  return R.pipe(
    assets,
    R.map(assetRules.fromEntity),
    R.map(assetRules.withLatestPrice(prices, deps.clock(), deps.priceStaleness)),
    R.filter(assetRules.matchesListFilter(filter)),
  );
};

export const updateRegistered = (deps: Deps, input: UpdateAsset): ResultAsync<FlowOutcome<Asset>, AppError> =>
  safeTry(async function* () {
    yield* guard(input.currency === undefined, assetErrors.currencyImmutable);
    const { id } = yield* resolveAssetRef(deps, input.asset);
    const existing = yield* okOr(await deps.assets.findById(id), notFound('asset', input.asset, []));
    const edited = assetRules.mergeEdit(existing, input);
    const response = assetRules.fromEntity(edited);
    if (R.isDeepEqual(edited, existing)) return ok({ persist: [], response });

    const holder = await deps.assets.findByKey(edited.symbol, edited.exchange);
    yield* guard(assetRules.isKeyFree(holder, edited), assetErrors.keyTaken(assetRules.label(edited)));
    return ok({ persist: [persistence.update({ entity: ASSET_ENTITY_TAG, model: edited })], response });
  });

export const deleteWithPrices = (
  deps: Deps,
  input: DeleteAssetInput,
): ResultAsync<FlowOutcome<AssetDeletion>, AppError> =>
  safeTry(async function* () {
    const { id } = yield* resolveAssetRef(deps, input.asset);
    const asset = yield* okOr(await deps.assets.findById(id), notFound('asset', input.asset, []));
    const [prices, investmentEvents, dividends] = await Promise.all([
      deps.assetPrices.ofAsset(asset.id),
      deps.investments.countByAsset(asset.id),
      deps.transactions.countByAsset(asset.id),
    ]);
    const references = { investmentEvents, dividends };
    yield* guard(assetRules.isUnused(references), assetErrors.inUse(assetRules.label(asset), references));
    return previewOrDelete(deps, {
      subject: { target: DeleteTarget.enum.asset, id: asset.id, version: asset.version },
      entity: ASSET_ENTITY_TAG,
      confirmation: input.confirmation,
      wouldDelete: assetRules.deletionPreview(asset, prices),
      boundUnshown: assetRules.priceInstants(prices),
      removal: assetRules.removal(asset, prices),
    });
  });

export const deletePrice = (
  deps: Deps,
  input: DeleteAssetPriceInput,
): ResultAsync<FlowOutcome<AssetPriceDeletion>, AppError> =>
  safeTry(async function* () {
    const asset = yield* resolveAssetRef(deps, input.asset);
    const price = await deps.assetPrices.findAt(asset.id, timestamp.canonical(input.asOf));
    if (price === null) return ok({ persist: [], response: { deleted: false } });

    const prices = await deps.assetPrices.ofAsset(asset.id);
    return previewOrDelete(deps, {
      subject: { target: DeleteTarget.enum.asset_price, id: price.id, version: price.version },
      entity: ASSET_PRICE_ENTITY_TAG,
      confirmation: input.confirmation,
      wouldDelete: assetRules.priceDeletionPreview(asset, price, prices),
      removal: assetRules.singlePriceRemoval(price, prices),
    });
  });
