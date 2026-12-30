import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const LICENSE_ID = 'AGPL-3.0-only';
const SHIPPED_LICENSE_FILES = ['LICENSE', 'LICENSING.md'];

type Manifest = { license: string; files: string[]; packages: Record<string, { license?: string }> };
const manifest = JSON.parse(read('package.json')) as Manifest;
const lock = JSON.parse(read('package-lock.json')) as Manifest;
const imageLicense = /org\.opencontainers\.image\.licenses="([^"]+)"/.exec(read('Dockerfile'))?.[1];

describe('the license PATTY ships under', () => {
  it('is the same in package.json, the lock file and the image label', () => {
    expect([manifest.license, lock.packages['']?.license, imageLicense]).toEqual([LICENSE_ID, LICENSE_ID, LICENSE_ID]);
  });

  it('is the AGPL-3.0 text', () => {
    expect(read('LICENSE')).toMatch(/^\s+GNU AFFERO GENERAL PUBLIC LICENSE\n\s+Version 3, 19 November 2007\n/);
  });

  it.each(SHIPPED_LICENSE_FILES)('puts %s in the npm package', (file) => {
    expect(manifest.files).toContain(file);
    expect(existsSync(join(ROOT, file))).toBe(true);
  });
});
