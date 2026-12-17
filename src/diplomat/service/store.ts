import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as R from 'remeda';
import { err, ok, ResultAsync, type Result } from 'neverthrow';
import { z } from 'zod';
import type { PinnedCopy, ServiceStore } from '../../controllers/deps.js';
import {
  installedEntry,
  PACKAGE_FILES,
  copyPlanOf,
  versionFolderName,
  type PinLayout,
} from '../../logic/service/layout.js';
import { reasonOf } from '../../models/error.js';
import { PRIVATE_DIRECTORY_MODE, PRIVATE_FILE_MODE } from '../../models/export.js';
import { PACKAGE_NAME, PACKAGE_SPEC } from '../../models/package.js';
import { ServiceManifestSchema, type ServiceManifest } from '../../models/service.js';
import { readJournal } from '../db/migration-journal.js';
import { execCommand, type Exec } from './exec.js';

const MANIFEST_FILE = 'manifest.json';
const VERSIONS_FOLDER = 'versions';
const LOG_FILE = 'service.log';
const INCOMING_PREFIX = '.incoming-';
const NODE_MODULES = 'node_modules';
/** A dependency every install of the package has: present in its own `node_modules` only when nothing is hoisted. */
const OWN_DEPENDENCY_PROBE = 'fastify';
const MANIFEST_INDENT = 2;

/** This module sits at `<package>/{dist,src}/diplomat/service/`, so the package root is three folders up. */
const PACKAGE_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const PackageVersion = z.object({ version: z.string().min(1) });

/** The migrations folder of a pinned copy, found from its entry point (`<package>/dist/main.js`). */
const migrationsOf = (entry: string): string => join(dirname(dirname(entry)), 'drizzle');

const copyLayout = async (layout: PinLayout, destination: string): Promise<void> => {
  if (layout.kind === 'hoisted') {
    await cp(layout.nodeModules, join(destination, NODE_MODULES), { recursive: true });
    return;
  }
  const present = [...PACKAGE_FILES, NODE_MODULES].filter((name) => existsSync(join(layout.packageRoot, name)));
  await Promise.all(
    present.map((name) => cp(join(layout.packageRoot, name), join(destination, name), { recursive: true })),
  );
};

/** Fills a fresh folder beside the final one, then moves it in: a copy cut short never looks pinned. */
const placeAtomically = async (
  versions: string,
  version: string,
  fill: (folder: string) => Promise<void>,
): Promise<string> => {
  const incoming = join(versions, `${INCOMING_PREFIX}${randomUUID()}`);
  const final = join(versions, versionFolderName(version));
  await mkdir(versions, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  try {
    await fill(incoming);
    await rm(final, { recursive: true, force: true });
    await rename(incoming, final);
    return final;
  } finally {
    await rm(incoming, { recursive: true, force: true });
  }
};

const readVersion = async (packageJson: string): Promise<string> =>
  PackageVersion.parse(JSON.parse(await readFile(packageJson, 'utf8'))).version;

/** `npm` as the running Node knows it: the CLI npx was started with, else the one on the person's PATH. */
const npmInstall = (exec: Exec, prefix: string) => {
  const npmCli = process.env.npm_execpath;
  const args = ['install', '--prefix', prefix, '--no-save', '--omit=dev', '--no-audit', '--no-fund', PACKAGE_SPEC];
  return npmCli === undefined ? exec('npm', args) : exec(process.execPath, [npmCli, ...args]);
};

const pinLatestInto = async (versions: string, exec: Exec): Promise<Result<PinnedCopy, string>> => {
  const prefix = join(versions, `${INCOMING_PREFIX}${randomUUID()}`);
  try {
    const installed = await npmInstall(exec, prefix);
    if (installed.isErr()) return err(installed.error);
    const version = await readVersion(join(prefix, NODE_MODULES, PACKAGE_NAME, 'package.json'));
    const packageDir = await placeAtomically(versions, version, (folder) => rename(prefix, folder));
    return ok({ version, packageDir, entry: join(packageDir, installedEntry()) });
  } finally {
    await rm(prefix, { recursive: true, force: true });
  }
};

const pinOwnCopyInto = async (versions: string, packageRoot: string, version: string): Promise<PinnedCopy> => {
  const layout = copyPlanOf(packageRoot, existsSync(join(packageRoot, NODE_MODULES, OWN_DEPENDENCY_PROBE)));
  const packageDir = await placeAtomically(versions, version, (folder) => copyLayout(layout, folder));
  return { version, packageDir, entry: join(packageDir, layout.entry) };
};

const pruneVersions = async (versions: string, keep: string): Promise<void> => {
  const kept = basename(keep);
  const names = existsSync(versions) ? await readdir(versions) : [];
  await Promise.all(
    R.pipe(
      names,
      R.filter((name) => name !== kept),
      R.map((name) => rm(join(versions, name), { recursive: true, force: true })),
    ),
  );
};

const newestMigrationOf = (entry: string): number => {
  try {
    return R.firstBy(readJournal(migrationsOf(entry)), [({ when }) => when, 'desc'])?.when ?? 0;
  } catch {
    // A pinned copy whose files are gone ships nothing the database can be checked against.
    return 0;
  }
};

/** The service's files in PATTY's data folder: `manifest.json`, `versions/<version>/` and `service.log`. */
export const serviceStore = (
  serviceDirectory: string,
  exec: Exec = execCommand,
  packageRoot: string = PACKAGE_ROOT,
): ServiceStore => {
  const manifestPath = join(serviceDirectory, MANIFEST_FILE);
  const versions = join(serviceDirectory, VERSIONS_FOLDER);
  return {
    readManifest: async (): Promise<ServiceManifest | null> =>
      existsSync(manifestPath) ? ServiceManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8'))) : null,
    writeManifest: async (manifest) => {
      await mkdir(serviceDirectory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, MANIFEST_INDENT)}\n`, {
        mode: PRIVATE_FILE_MODE,
      });
    },
    removeManifest: () => rm(manifestPath, { force: true }),
    pinOwnCopy: async (version) => ResultAsync.fromPromise(pinOwnCopyInto(versions, packageRoot, version), reasonOf),
    pinLatest: () => pinLatestInto(versions, exec),
    prune: (keep) => pruneVersions(versions, keep),
    removeCopies: () => rm(versions, { recursive: true, force: true }),
    newestMigrationOf,
    places: { home: homedir(), serviceDirectory, user: userInfo().username },
    logFile: join(serviceDirectory, LOG_FILE),
  };
};
