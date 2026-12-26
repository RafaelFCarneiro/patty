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

export const findFirstMatches = <T>(entities: readonly T[], rules: readonly ((entity: T) => boolean)[]): T[] =>
  R.pipe(
    rules,
    R.map((rule) => entities.filter(rule)),
    R.find((matches) => matches.length > 0),
  ) ?? [];

export const overlaps = (a: string, b: string): boolean => a.includes(b) || b.includes(a);

export const isNamed =
  (folded: string) =>
  (entity: Pick<Named, 'name'>): boolean =>
    fold(entity.name) === folded;

const isUuidShaped = (query: string): boolean => UuidShape.safeParse(query.trim()).success;

export const buildLookupRules = <T extends Named>(
  query: string,
  nameRules: readonly ((entity: T) => boolean)[],
): ((entity: T) => boolean)[] => {
  const hasId = (entity: T): boolean => entity.id === query.trim();
  return isUuidShaped(query) ? [hasId] : [hasId, ...nameRules];
};

export const resolveByName = <T extends Named>(entities: readonly T[], query: string): Resolution<T> => {
  const q = fold(query);
  const rules = buildLookupRules<T>(query, [isNamed(q), (e) => overlaps(fold(e.name), q)]);
  return toResolution(findFirstMatches(entities, rules), query, entities);
};

export const resolveByNames = <T extends Named>(
  entities: readonly T[],
  query: string,
  synonyms: (entity: T) => string[],
): Resolution<T> => {
  const primary = resolveByName(entities, query);
  if (primary.kind !== 'none' || isUuidShaped(query)) return primary;

  const q = fold(query);
  const withFolded = R.map(entities, (e) => ({ entity: e, folded: R.map(synonyms(e), fold) }));
  const matches = findFirstMatches(withFolded, [
    ({ folded }) => folded.includes(q),
    ({ folded }) => folded.some((fs) => overlaps(fs, q)),
  ]).map(({ entity }) => entity);
  return toResolution(matches, query, entities);
};
