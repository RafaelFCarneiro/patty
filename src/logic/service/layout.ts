import { basename, join, relative, sep } from 'node:path';
import { PACKAGE_NAME } from '../../models/package.js';

const NODE_MODULES = 'node_modules';
const ENTRY = join('dist', 'main.js');

/** The package's own files a pinned copy needs beside `node_modules`. */
export const PACKAGE_FILES: readonly string[] = ['package.json', 'dist', 'drizzle', 'ui', 'skills'];

/** What to copy into a pinned folder and where the entry point lands there. */
export type PinLayout =
  /** The package carries its own dependencies (a global install, a checkout): copy it whole. */
  | { kind: 'self_contained'; packageRoot: string; entry: string }
  /** Its dependencies sit beside it in a shared `node_modules` (npx's cache): copy that folder. */
  | { kind: 'hoisted'; nodeModules: string; entry: string };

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

/** Where an npm install into `prefix` puts the package's entry point. */
export const installedEntry = (): string => join(NODE_MODULES, PACKAGE_NAME, ENTRY);

/** The version folder's name for a pinned copy: the version, never a path. */
export const versionFolderName = (version: string): string => basename(version);
