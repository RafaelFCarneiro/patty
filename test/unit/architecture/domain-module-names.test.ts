import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DOMAIN_LAYERS = ['src/controllers', 'src/logic', 'src/models'];
const GENERIC_NAME = /^(shared|helpers?|utils?|common|misc)(\..+)?$/i;

const entriesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return [path, ...(entry.isDirectory() ? entriesUnder(path) : [])];
  });

const genericallyNamed = (layer: string) =>
  entriesUnder(join(ROOT, layer))
    .filter((path) => GENERIC_NAME.test(path.split('/').pop() ?? ''))
    .map((path) => relative(ROOT, path));

describe('domain module names', () => {
  it.each(DOMAIN_LAYERS)('%s has no shared, helpers, utils, common or misc module', (layer) => {
    expect(genericallyNamed(layer)).toEqual([]);
  });

  it('flags a generic name', () => {
    expect(GENERIC_NAME.test('helpers.ts')).toBe(true);
    expect(GENERIC_NAME.test('utils')).toBe(true);
    expect(GENERIC_NAME.test('resolve.ts')).toBe(false);
  });
});
