import * as R from 'remeda';
import { UuidShape } from '../models/id.js';
import type { Named, Resolution } from '../models/resolution.js';

export const fold = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

export const toResolution = <T extends Named>(
  matches: readonly T[],
  query: string,
  allCandidates: readonly T[],
  label: (entity: T) => string = (entity) => entity.name,
): Resolution<T> => {
  const single = R.first(matches);
  if (single && matches.length === 1) return { kind: 'found', entity: single };
  if (matches.length > 1) return { kind: 'ambiguous', query, candidates: R.map(matches, label) };
  return { kind: 'none', query, candidates: R.map(allCandidates, label) };
};

/** What the first rule that matches anything finds. */
export const firstMatches = <T>(entities: readonly T[], rules: readonly ((entity: T) => boolean)[]): T[] =>
  R.pipe(
    rules,
    R.map((rule) => entities.filter(rule)),
    R.find((matches) => matches.length > 0),
  ) ?? [];

export const overlaps = (a: string, b: string): boolean => a.includes(b) || b.includes(a);

// A name can sit inside a UUID, so an id that no longer exists must never go on to name matching.
export const isIdShaped = (query: string): boolean => UuidShape.safeParse(query.trim()).success;

/** The id rule first, then the name rules, which an id-shaped query never reaches. */
export const idThenNames = <T extends Named>(
  query: string,
  nameRules: readonly ((entity: T) => boolean)[],
): ((entity: T) => boolean)[] => {
  const hasId = (entity: T): boolean => entity.id === query.trim();
  return isIdShaped(query) ? [hasId] : [hasId, ...nameRules];
};

export const resolveByName = <T extends Named>(entities: readonly T[], query: string): Resolution<T> => {
  const q = fold(query);
  const rules = idThenNames<T>(query, [(e) => fold(e.name) === q, (e) => overlaps(fold(e.name), q)]);
  return toResolution(firstMatches(entities, rules), query, entities);
};

export const resolveByNames = <T extends Named>(
  entities: readonly T[],
  query: string,
  synonyms: (entity: T) => string[],
): Resolution<T> => {
  const primary = resolveByName(entities, query);
  if (primary.kind !== 'none' || isIdShaped(query)) return primary;

  const q = fold(query);
  const withFolded = R.map(entities, (e) => ({ entity: e, folded: R.map(synonyms(e), fold) }));

  const exactMatches = withFolded.filter(({ folded }) => folded.some((fs) => fs === q)).map(({ entity }) => entity);
  const exactResult = toResolution(exactMatches, query, entities);
  if (exactResult.kind !== 'none') return exactResult;

  const partialMatches = withFolded
    .filter(({ folded }) => folded.some((fs) => overlaps(fs, q)))
    .map(({ entity }) => entity);
  const partialResult = toResolution(partialMatches, query, entities);
  if (partialResult.kind !== 'none') return partialResult;

  return primary;
};
