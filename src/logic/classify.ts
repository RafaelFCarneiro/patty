import * as R from 'remeda';
import {
  ClassificationMethod,
  MovementType,
  UNCLASSIFIED,
  type ClassifyOutcome,
  type MerchantMatch,
} from '../models/transaction.js';
import { isKindAllowed } from './category.js';

export const weightToConfidence = (weight: number): number => Math.min(0.95, 0.5 + 0.1 * Math.max(0, weight));

export const userClassification = (category: { id: string; name: string }): ClassifyOutcome => ({
  method: 'user',
  confidence: 1,
  categoryId: category.id,
  categoryName: category.name,
});

const isLearned = ({ origin }: MerchantMatch): boolean => origin === ClassificationMethod.enum.history;

const hasSeveralWords = ({ merchantKey }: MerchantMatch): boolean => merchantKey.includes(' ');

const isLearnedNameOf =
  (merchantKey: string | undefined) =>
  (match: MerchantMatch): boolean =>
    isLearned(match) && match.merchantKey === merchantKey;

const appliesTo =
  (merchantKey: string | undefined) =>
  (match: MerchantMatch): boolean =>
    !isLearned(match) || match.merchantKey === merchantKey || hasSeveralWords(match);

const isIncomeOnlyOnExpense =
  (movementType: MovementType) =>
  ({ categoryKind }: MerchantMatch): boolean =>
    movementType === MovementType.enum.expense && !isKindAllowed(movementType, categoryKind);

export const pickClassification = (
  movementType: MovementType,
  merchantKey: string | undefined,
  matches: readonly MerchantMatch[],
): ClassifyOutcome => {
  const best = R.pipe(
    matches,
    R.filter(appliesTo(merchantKey)),
    R.firstBy(
      [isIncomeOnlyOnExpense(movementType), 'asc'],
      [isLearnedNameOf(merchantKey), 'desc'],
      [(m) => m.merchantKey.length, 'desc'],
      [isLearned, 'desc'],
      [(m) => m.weight, 'desc'],
      (m) => m.merchantKey,
    ),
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
