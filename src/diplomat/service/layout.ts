import { join, relative, sep } from 'node:path';
import { PACKAGE_NAME } from '../../models/package.js';
import type { PinLayout } from '../../models/service.js';

export const NODE_MODULES = 'node_modules';
const ENTRY = join('dist', 'main.js');

/** The package's own files a pinned copy needs beside `node_modules`. */
export const PACKAGE_FILES: readonly string[] = ['package.json', 'dist', 'drizzle', 'ui', 'skills'];

const enclosingNodeModules = (packageRoot: string): string | null => {
  const parts = packageRoot.split(sep);
  const index = parts.lastIndexOf(NODE_MODULES);
  return index < 0 ? null : parts.slice(0, index + 1).join(sep);
};

/**
 * Where the running package's files and dependencies are, as copy instructions. `hasOwnDependencies` says whether
 * the package's own `node_modules` holds them; otherwise they are the enclosing `node_modules`, which npx's cache
 * keeps for this package alone.
 */
export const copyPlanOf = (packageRoot: string, hasOwnDependencies: boolean): PinLayout => {
  const nodeModules = enclosingNodeModules(packageRoot);
  if (hasOwnDependencies || nodeModules === null) {
    return { kind: 'self_contained', packageRoot, entry: ENTRY };
  }
  return { kind: 'hoisted', nodeModules, entry: join(NODE_MODULES, relative(nodeModules, packageRoot), ENTRY) };
};

/** Where an npm install into a prefix puts the package's entry point. */
export const installedEntry = (): string => join(NODE_MODULES, PACKAGE_NAME, ENTRY);
