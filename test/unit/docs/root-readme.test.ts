import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
/** The names npm chooses the package's README among, so a translation at the root can replace the English page. */
const NPM_README = /^readme(\..*)?$/i;

describe('package root README', () => {
  it('is README.md alone, so npm shows the English one', () => {
    expect(readdirSync(ROOT).filter((name) => NPM_README.test(name))).toEqual(['README.md']);
  });
});
