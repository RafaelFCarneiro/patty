import {
  MERCHANT_CATEGORY_ENTITY_TAG,
  MERCHANT_ENTITY_TAG,
  type MerchantCategoryEdge,
  IDENTITY_PREFIXES,
  INSTALLMENT_MARK,
  LEADING_BANK_WORDS,
  MERCHANT_LEARNING_WEIGHT_DELTA,
  type SeedMerchantKeys,
} from '../models/merchant.js';
import * as R from 'remeda';
import type { Persistable } from '@rfc0/effect-runner';
import { ClassificationMethod, type MerchantMatch } from '../models/transaction.js';
import { insert } from './persistence.js';

const foldCaseAndAccents = (description: string): string =>
  description
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const keepWords = (text: string): string =>
  text
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const identityTextOf = (description: string): string =>
  keepWords(foldCaseAndAccents(description).replace(IDENTITY_PREFIXES, ''));

export const normalizeMerchant = (description: string): string =>
  keepWords(foldCaseAndAccents(description).replace(INSTALLMENT_MARK, ' ')).replace(LEADING_BANK_WORDS, '');

export const keyOf = (text: string): string | undefined => normalizeMerchant(text) || undefined;

const pickName = (
  normalizedDescription: string,
  matches: readonly Pick<MerchantMatch, 'merchantKey' | 'isBrand'>[],
): string | undefined => {
  const brand = R.pipe(
    matches,
    R.filter(({ isBrand }) => isBrand),
    R.firstBy([({ merchantKey }) => merchantKey.length, 'desc'], ({ merchantKey }) => merchantKey),
  );
  return brand?.merchantKey ?? (normalizedDescription || undefined);
};

export const nameOf = (
  description: string,
  matches: readonly Pick<MerchantMatch, 'merchantKey' | 'isBrand'>[],
): string | undefined => pickName(normalizeMerchant(description), matches);

const containsWords = (normalizedDescription: string, normalizedKey: string): boolean =>
  ` ${normalizedDescription} `.includes(` ${normalizedKey} `);

const isAutoNamed = (key: string, texts: readonly string[], builtInKeys: ReadonlySet<string>): boolean =>
  texts.some((text) => key === text || (builtInKeys.has(key) && text.includes(key)));

const brandsIn = (normalizedDescription: string, brandKeys: ReadonlySet<string>) =>
  R.pipe(
    [...brandKeys],
    R.filter((key) => containsWords(normalizedDescription, key)),
    R.map((merchantKey) => ({ merchantKey, isBrand: true })),
  );

export const repairedName = (
  stored: string | null,
  description: string,
  { builtInKeys, brandKeys }: SeedMerchantKeys,
): string | undefined => {
  const normalized = normalizeMerchant(description);
  const texts = [normalized, identityTextOf(description)];
  if (stored !== null && !isAutoNamed(stored, texts, builtInKeys)) return undefined;
  const name = pickName(normalized, brandsIn(normalized, brandKeys));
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
