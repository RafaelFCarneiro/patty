import * as R from 'remeda';
import { localizeCategoryKind } from './localize.js';
import { firstMatches, fold, idThenNames, overlaps, toResolution } from './resolve.js';
import {
  CategoryKind,
  type Category,
  type CategoryReferences,
  type HasKind,
  type SubCategory,
  type WrittenParent,
} from '../models/category.js';
import type { Locale } from '../models/locale.js';
import type { Resolution } from '../models/resolution.js';
import type { MovementType } from '../models/transaction.js';

const _withKindLabel = <T extends HasKind>(item: T, locale: Locale): T => ({
  ...item,
  kindLabel: localizeCategoryKind(item.kind, locale),
});

export function withKindLabel<T extends HasKind>(item: T, locale: Locale): T;
export function withKindLabel(locale: Locale): <T extends HasKind>(item: T) => T;
export function withKindLabel(...args: readonly unknown[]) {
  return R.purry(_withKindLabel, args);
}

export const isKindAllowed = (txType: MovementType, categoryKind: CategoryKind): boolean =>
  categoryKind === CategoryKind.enum.both || categoryKind === txType;

export const resolveDisplayName = (cat: Category, locale: string): Category => ({
  ...cat,
  name: cat.names?.[locale] ?? cat.name,
});

export const localizeCategoryName = (
  name: string | null | undefined,
  names: Record<string, string> | null | undefined,
  locale: string,
): string | undefined => (name != null ? (names?.[locale] ?? name) : undefined);

export const allNames = (cat: Category): readonly string[] => [cat.name, ...Object.values(cat.names ?? {})];

export const hasNameCollision = (categories: readonly Category[], name: string): boolean => {
  const folded = fold(name);
  return categories.some((c) => allNames(c).some((n) => fold(n) === folded));
};

export const hasSubCategoryNameCollision = (siblings: readonly { name: string }[], name: string): boolean =>
  siblings.some((s) => s.name.toLowerCase() === name.toLowerCase());

export const assertCategoryNameAvailable = (categories: readonly Category[], name: string): boolean =>
  !hasNameCollision(categories, name);

export const assertSubCategoryNameAvailable = (siblings: readonly { name: string }[], name: string): boolean =>
  !hasSubCategoryNameCollision(siblings, name);

export const isSharedDefault = (row: { shared: boolean }): boolean => row.shared;

export const isCategoryUnreferenced = (refs: CategoryReferences): boolean =>
  refs.transactions === 0 && refs.recurring === 0 && refs.subCategories === 0 && refs.budgets === 0;

export const resolveAndSort = (categories: readonly Category[], locale: string): Category[] => {
  const resolved = categories.map((c) => resolveDisplayName(c, locale));
  const collator = new Intl.Collator(locale, { sensitivity: 'base' });
  return resolved.sort((a, b) => collator.compare(a.name, b.name));
};

export const buildSynonyms = (rawCategories: readonly Category[]): ((cat: Category) => string[]) => {
  const canonicalById = new Map(rawCategories.map((c) => [c.id, c.name]));
  return (cat) => [
    ...(canonicalById.has(cat.id) ? [canonicalById.get(cat.id)!] : []),
    ...Object.values(cat.names ?? {}),
  ];
};

// The parents a folded query writes in its closing parentheses, each with the name written before them. Compared by
// ending, so a parent whose own name has parentheses is still recognised.
const findWrittenParents = (categories: readonly Category[], query: string): WrittenParent[] => {
  const namesOf = buildSynonyms(categories);
  return R.flatMap(categories, (category) => {
    const ending = namesOf(category)
      .map((name) => `(${fold(name)})`)
      .find((written) => query.endsWith(written));
    return ending ? [{ parentId: category.id, name: query.slice(0, -ending.length).trim() }] : [];
  });
};

const underWrittenParent =
  (parents: readonly WrittenParent[], matches: (name: string, written: string) => boolean) =>
  (sub: SubCategory): boolean =>
    parents.some((parent) => parent.parentId === sub.parentId && matches(fold(sub.name), parent.name));

const subNameRules = (categories: readonly Category[], query: string): ((sub: SubCategory) => boolean)[] => {
  const isExact = (sub: SubCategory): boolean => fold(sub.name) === query;
  const parents = findWrittenParents(categories, query);
  if (parents.length > 0)
    return [
      isExact,
      underWrittenParent(parents, (name, written) => name === written),
      underWrittenParent(parents, (name, written) => written !== '' && overlaps(name, written)),
    ];
  // Parentheses that name no category are never dropped to reach a shorter name.
  const matchesPart = (name: string): boolean => (query.endsWith(')') ? name.includes(query) : overlaps(name, query));
  return [isExact, (sub) => matchesPart(fold(sub.name))];
};

export const resolveSub = (
  subCategories: readonly SubCategory[],
  categories: readonly Category[],
  query: string,
  locale: Locale,
): Resolution<SubCategory> => {
  const matches = firstMatches(subCategories, idThenNames(query, subNameRules(categories, fold(query))));
  // Every candidate names its parent, and is accepted back as written.
  return toResolution(matches, query, subCategories, (sub) => {
    const parent = categories.find((c) => c.id === sub.parentId);
    return `${sub.name} (${localizeCategoryName(sub.parentName, parent?.names, locale)})`;
  });
};
