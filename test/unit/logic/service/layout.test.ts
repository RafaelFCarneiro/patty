import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyPlanOf, installedEntry, versionFolderName } from '../../../../src/logic/service/layout.js';

describe('copyPlanOf', () => {
  it('copies a package with its own dependencies whole', () => {
    expect(copyPlanOf(join('/usr', 'lib', 'node_modules', '@rfc0', 'patty'), true)).toEqual({
      kind: 'self_contained',
      packageRoot: join('/usr', 'lib', 'node_modules', '@rfc0', 'patty'),
      entry: join('dist', 'main.js'),
    });
  });

  it('copies a checkout whole', () => {
    expect(copyPlanOf(join('/src', 'patty'), false).kind).toBe('self_contained');
  });

  it('copies the enclosing node_modules of an npx install, whose dependencies are hoisted beside it', () => {
    const cache = join('/home', 'me', '.npm', '_npx', 'abc', 'node_modules');
    expect(copyPlanOf(join(cache, '@rfc0', 'patty'), false)).toEqual({
      kind: 'hoisted',
      nodeModules: cache,
      entry: join('node_modules', '@rfc0', 'patty', 'dist', 'main.js'),
    });
  });
});

describe('installedEntry', () => {
  it('is the package’s entry point under an npm prefix', () => {
    expect(installedEntry()).toBe(join('node_modules', '@rfc0', 'patty', 'dist', 'main.js'));
  });
});

describe('versionFolderName', () => {
  it('keeps a version a folder name, never a path', () => {
    expect(versionFolderName('1.2.3')).toBe('1.2.3');
    expect(versionFolderName('../../etc')).toBe('etc');
  });
});
