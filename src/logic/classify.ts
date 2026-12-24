import * as R from 'remeda';
import { ClassificationMethod, UNCLASSIFIED, type ClassifyOutcome, type MerchantMatch } from '../models/transaction.js';

export const weightToConfidence = (weight: number): number => Math.min(0.95, 0.5 + 0.1 * Math.max(0, weight));

export const userClassification = (category: { id: string; name: string }): ClassifyOutcome => ({
  method: 'user',
  confidence: 1,
  categoryId: category.id,
  categoryName: category.name,
});

const isLearned = ({ origin }: MerchantMatch): boolean => origin === ClassificationMethod.enum.history;

/** A learned one-word key applies only to the shop it names; a longer one also covers descriptions that hold it. */
const appliesTo =
  (merchantKey: string | undefined) =>
  (match: MerchantMatch): boolean =>
    !isLearned(match) || match.merchantKey === merchantKey || match.merchantKey.includes(' ');

export const pickClassification = (
  merchantKey: string | undefined,
  matches: readonly MerchantMatch[],
): ClassifyOutcome => {
  const best = R.firstBy(
    matches.filter(appliesTo(merchantKey)),
    [(m) => m.merchantKey.length, 'desc'],
    [isLearned, 'desc'],
    [(m) => m.weight, 'desc'],
  );
  if (!best) return UNCLASSIFIED;
  return {
    method: best.origin,
    confidence: weightToConfidence(best.weight),
    categoryId: best.categoryId,
    categoryName: best.categoryName,
    merchantKey,
  };
};
