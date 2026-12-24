import {
  MERCHANT_CATEGORY_ENTITY_TAG,
  MERCHANT_ENTITY_TAG,
  type MerchantCategoryEdge,
  NOISE_PREFIXES,
  MERCHANT_LEARNING_WEIGHT_DELTA,
  type SeedMerchantKeys,
} from '../models/merchant.js';
import * as R from 'remeda';
import type { Persistable } from '@rfc0/effect-runner';
import { ClassificationMethod, type MerchantMatch } from '../models/transaction.js';
import { insert } from './persistence.js';

export const normalizeMerchant = (description: string): string =>
  description
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(NOISE_PREFIXES, '')
    .replace(/[*_#-]/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const keyOf = (text: string): string | undefined => normalizeMerchant(text) || undefined;

export const nameOf = (
  description: string,
  matches: readonly Pick<MerchantMatch, 'merchantKey' | 'isBrand'>[],
): string | undefined =>
  R.pipe(
    matches,
    R.filter(({ isBrand }) => isBrand),
    R.firstBy([({ merchantKey }) => merchantKey.length, 'desc'], ({ merchantKey }) => merchantKey),
  )?.merchantKey ?? keyOf(description);

const containsWords = (normalizedDescription: string, normalizedKey: string): boolean =>
  ` ${normalizedDescription} `.includes(` ${normalizedKey} `);

const isAutoNamed = (key: string, description: string, builtInKeys: ReadonlySet<string>): boolean => {
  const normalized = normalizeMerchant(description);
  return key === normalized || (builtInKeys.has(key) && normalized.includes(key));
};

const brandsIn = (description: string, brandKeys: ReadonlySet<string>) => {
  const normalized = normalizeMerchant(description);
  return R.pipe(
    [...brandKeys],
    R.filter((key) => containsWords(normalized, key)),
    R.map((merchantKey) => ({ merchantKey, isBrand: true })),
  );
};

export const repairedName = (
  stored: string | null,
  description: string,
  { builtInKeys, brandKeys }: SeedMerchantKeys,
): string | undefined => {
  if (stored !== null && !isAutoNamed(stored, description, builtInKeys)) return undefined;
  const name = nameOf(description, brandsIn(description, brandKeys));
  return name === stored ? undefined : name;
};

export const resolveMerchantCorrection = (
  existing: { merchant?: string; categoryId?: string },
  newCategoryId: string | null | undefined,
): MerchantCategoryEdge | null => {
  if (!newCategoryId || newCategoryId === existing.categoryId || !existing.merchant) return null;
  return {
    merchantKey: existing.merchant,
    categoryId: newCategoryId,
    weightDelta: MERCHANT_LEARNING_WEIGHT_DELTA,
    origin: ClassificationMethod.enum.history,
  };
};

export const withMerchant = (persist: readonly Persistable[], merchantKey: string | undefined): Persistable[] =>
  merchantKey ? [insert({ entity: MERCHANT_ENTITY_TAG, model: { key: merchantKey } }), ...persist] : [...persist];

export const withMerchantLearning = (
  persist: readonly Persistable[],
  correction: MerchantCategoryEdge | null,
): Persistable[] =>
  correction
    ? [
        ...persist,
        insert({ entity: MERCHANT_ENTITY_TAG, model: { key: correction.merchantKey } }),
        insert({ entity: MERCHANT_CATEGORY_ENTITY_TAG, model: correction }),
      ]
    : [...persist];
