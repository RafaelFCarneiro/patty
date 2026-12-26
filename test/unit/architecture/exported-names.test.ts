import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as R from 'remeda';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LAYERS = ['src/logic', 'src/controllers', 'src/adapters'];
const BASELINE_PATH = 'test/unit/architecture/exported-names.baseline.json';
const baseline = z.array(z.string()).parse(JSON.parse(readFileSync(join(ROOT, BASELINE_PATH), 'utf8')));

const INVESTMENT_ACCOUNT_TYPE = '"investment" names the account type a trade requires, not the investment module';

const SUB_CATEGORY_TERM = '"sub-category" is the domain term, not the category module repeated';

const ALLOWED_TERMS: Record<string, string> = {
  'src/logic/category.ts#resolveSubCategory': SUB_CATEGORY_TERM,
  'src/logic/investment/trades.ts#isNotInvestmentAccount': INVESTMENT_ACCOUNT_TYPE,
  'src/logic/investment/trades.ts#refuseNotInvestmentAccount': INVESTMENT_ACCOUNT_TYPE,
};

const inflections = (word: string): string[] => [
  word,
  `${word}s`,
  `${word}es`,
  ...(word.endsWith('ies') ? [`${word.slice(0, -3)}y`] : []),
  ...(word.endsWith('y') ? [`${word.slice(0, -1)}ies`] : []),
  ...(word.endsWith('es') ? [word.slice(0, -2)] : []),
  ...(word.endsWith('s') ? [word.slice(0, -1)] : []),
];

const isSameWord = (a: string, b: string): boolean => inflections(a).includes(b) || inflections(b).includes(a);

const splitWords = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

const sourceFilesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFilesUnder(path) : path.endsWith('.ts') ? [path] : [];
  });

const bindingNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : bindingNames(el.name)));

const isExported = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

const declaredNames = (statement: ts.Statement): string[] =>
  ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.flatMap((declaration) => bindingNames(declaration.name))
    : ts.isFunctionDeclaration(statement) && statement.name
      ? [statement.name.text]
      : [];

const listedNames = (statement: ts.Statement, declared: Set<string>): string[] =>
  ts.isExportDeclaration(statement) &&
  !statement.isTypeOnly &&
  !statement.moduleSpecifier &&
  statement.exportClause &&
  ts.isNamedExports(statement.exportClause)
    ? statement.exportClause.elements
        .filter((element) => !element.isTypeOnly && declared.has((element.propertyName ?? element.name).text))
        .map((element) => element.name.text)
    : [];

const exportedNames = (source: ts.SourceFile): string[] => {
  const declared = new Set(source.statements.flatMap(declaredNames));
  return source.statements.flatMap((statement) =>
    isExported(statement) ? declaredNames(statement) : listedNames(statement, declared),
  );
};

const extract = (code: string): string[] => exportedNames(ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest));

const toPosix = (path: string): string => path.split(sep).join('/');

const contextWords = (relativePath: string): string[] => {
  const [, , ...inLayer] = relativePath.split('/');
  const folder = inLayer.length > 1 ? inLayer[0] : '';
  return splitWords(`${folder}-${basename(relativePath, '.ts')}`);
};

const repeatsContext = (relativePath: string, name: string): boolean => {
  const context = contextWords(relativePath);
  return splitWords(name).some((word) => context.some((contextWord) => isSameWord(word, contextWord)));
};

const collectRepeats = (): string[] =>
  LAYERS.flatMap((layer) => sourceFilesUnder(join(ROOT, layer)))
    .map((path) => toPosix(relative(ROOT, path)))
    .flatMap((path) => {
      const source = ts.createSourceFile(path, readFileSync(join(ROOT, path), 'utf8'), ts.ScriptTarget.Latest);
      return exportedNames(source)
        .filter((name) => repeatsContext(path, name))
        .map((name) => `${path}#${name}`);
    });

const listing = (entries: string[]): string => entries.map((entry) => `  ${JSON.stringify(entry)},`).join('\n');

describe('exported names', () => {
  const repeats = collectRepeats();
  const violations = repeats.filter((entry) => !(entry in ALLOWED_TERMS));
  const baselined = new Set(baseline);

  it('repeat no word of their module context beyond the baseline', () => {
    const fresh = violations.filter((entry) => !baselined.has(entry));
    expect(
      fresh,
      `Rename these (a name carries its module's context, never repeats it), or add a reasoned ALLOWED_TERMS entry for a domain term:\n${listing(fresh)}`,
    ).toEqual([]);
  });

  it('keep the baseline to names that still violate', () => {
    const current = new Set(violations);
    const stale = baseline.filter((entry) => !current.has(entry));
    expect(stale, `Remove from ${BASELINE_PATH}:\n${listing(stale)}`).toEqual([]);
  });

  it('keep the baseline sorted and unique', () => {
    expect(baseline).toEqual(R.pipe(baseline, R.unique(), R.sortBy(R.identity())));
  });

  it('keep the allowlist to existing names with a reason', () => {
    const current = new Set(repeats);
    const stale = Object.keys(ALLOWED_TERMS).filter((entry) => !current.has(entry));
    expect(stale).toEqual([]);
    expect(Object.values(ALLOWED_TERMS).every((reason) => reason.length > 0)).toBe(true);
  });

  it('matches singular and plural and splits camelCase and constants', () => {
    expect(repeatsContext('src/logic/investment/events.ts', 'listEvent')).toBe(true);
    expect(repeatsContext('src/logic/investment/events.ts', 'EVENT_KINDS')).toBe(true);
    expect(repeatsContext('src/logic/investment/events.ts', 'isInvestmentAccount')).toBe(true);
    expect(repeatsContext('src/logic/investment/events.ts', 'eventually')).toBe(false);
    expect(repeatsContext('src/adapters/transactions.ts', 'modelToDb')).toBe(false);
  });

  it('matches status and statuses in either direction', () => {
    expect(repeatsContext('src/controllers/status.ts', 'getStatuses')).toBe(true);
    expect(repeatsContext('src/controllers/statuses.ts', 'getStatus')).toBe(true);
    expect(repeatsContext('src/logic/category.ts', 'listCategories')).toBe(true);
  });

  it('collects declarations exported inline, destructured, or through an export list', () => {
    expect(extract('export const a = 1; export function b() {}; export const { c, d: e } = f;')).toEqual([
      'a',
      'b',
      'c',
      'e',
    ]);
    expect(extract('const getStatuses = () => []; function g() {}; export { getStatuses, g as h };')).toEqual([
      'getStatuses',
      'h',
    ]);
    expect(extract("type T = 1; export type { T }; export { x } from './x'; const y = 1;")).toEqual([]);
  });

  it('reads the domain folder from a posix path', () => {
    expect(contextWords('src/controllers/demo/seed.ts')).toEqual(['demo', 'seed']);
    expect(repeatsContext('src/controllers/demo/seed.ts', 'markDemoInstance')).toBe(true);
  });
});
