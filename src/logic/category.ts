import * as R from 'remeda';
import { localizeCategoryKind } from './localize.js';
import { buildLookupRules, findFirstMatches, fold, isNamed, overlaps, toResolution } from './resolve.js';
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

const formatParent = (name: string): string => `(${name.trim()})`;

const NAME_WITH_PARENTHESES = /^\s*\S[^(]*\(.*\)$/;

const isFullNameWithParent = (query: string): boolean => NAME_WITH_PARENTHESES.test(query);

const findWrittenParents = (categories: readonly Category[], query: string): WrittenParent[] => {
  const namesOf = buildSynonyms(categories);
  const written = R.flatMap(categories, (category) =>
    R.pipe(
      namesOf(category),
      R.map((name) => formatParent(fold(name))),
      R.filter((ending) => query.endsWith(ending)),
      R.map((ending) => ({ parentId: category.id, childName: query.slice(0, -ending.length).trim() })),
    ),
  );
  const longest = R.firstBy(written, (parent) => parent.childName.length);
  return written.filter((parent) => parent.childName.length === longest?.childName.length);
};

const matchUnderParent =
  (parents: readonly WrittenParent[], matches: (name: string, written: string) => boolean) =>
  (sub: SubCategory): boolean =>
    parents.some((parent) => parent.parentId === sub.parentId && matches(fold(sub.name), parent.childName));

const buildSubCategoryRules = (categories: readonly Category[], query: string): ((sub: SubCategory) => boolean)[] => {
  const isExact = isNamed(query);
  const parents = findWrittenParents(categories, query);
  if (parents.length > 0)
    return [
      isExact,
      matchUnderParent(parents, (name, written) => name === written),
      matchUnderParent(parents, (name, written) => written !== '' && overlaps(name, written)),
    ];
  if (isFullNameWithParent(query)) return [isExact];
  const matchesPart = (name: string): boolean => (query.endsWith(')') ? name.endsWith(query) : overlaps(name, query));
  return [isExact, (sub) => matchesPart(fold(sub.name))];
};

export const resolveSubCategory = (
  subCategories: readonly SubCategory[],
  categories: readonly Category[],
  query: string,
  locale: Locale,
): Resolution<SubCategory> => {
  const rules = buildLookupRules(query, buildSubCategoryRules(categories, fold(query)));
  return toResolution(findFirstMatches(subCategories, rules), query, subCategories, (sub) => {
    const parent = categories.find((c) => c.id === sub.parentId);
    const parentName = localizeCategoryName(sub.parentName, parent?.names, locale) ?? sub.parentName;
    return `${sub.name.trim()} ${formatParent(parentName)}`;
  });
};
