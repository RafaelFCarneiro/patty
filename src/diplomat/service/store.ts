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
import { reasonOf } from '../../models/error.js';
import { PRIVATE_DIRECTORY_MODE, PRIVATE_FILE_MODE } from '../../models/export.js';
import { PACKAGE_NAME, PACKAGE_SPEC } from '../../models/package.js';
import {
  ManifestReadKind,
  npmInstalledOtherReason,
  ServiceManifestSchema,
  ServiceVersion,
  type ManifestRead,
  type PinLayout,
  type ServiceManifest,
} from '../../models/service.js';
import { execCommand, type Exec } from './exec.js';
import { copyPlanOf, installedEntry, NODE_MODULES, PACKAGE_FILES } from './layout.js';

const MANIFEST_FILE = 'manifest.json';
const VERSIONS_FOLDER = 'versions';
const LOG_FILE = 'service.log';
const INCOMING_PREFIX = '.incoming-';
/** A dependency every install of the package has: present in its own `node_modules` only when nothing is hoisted. */
const OWN_DEPENDENCY_PROBE = 'fastify';
const MANIFEST_INDENT = 2;

/** This module sits at `<package>/{dist,src}/diplomat/service/`, so the package root is three folders up. */
const PACKAGE_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const PackageVersion = z.object({ version: ServiceVersion });

/** What the store needs from outside: how to run a command, where this package is, and how to read a journal. */
export type ServiceStoreOptions = {
  /** Reads a migrations folder's journal: the newest entry is what a pinned copy ships. */
  readJournal: (migrationsFolder: string) => readonly { when: number }[];
  /** The npm CLI npx was started with (`npm_execpath`); without it, `npm` from the person's PATH. */
  npmCli?: string;
  exec?: Exec;
  packageRoot?: string;
};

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
  const final = join(versions, ServiceVersion.parse(version));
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

const npm = (exec: Exec, npmCli: string | undefined, args: readonly string[]) =>
  npmCli === undefined ? exec('npm', args) : exec(process.execPath, [npmCli, ...args]);

const npmInstall = (exec: Exec, npmCli: string | undefined, prefix: string, version: string) =>
  npm(exec, npmCli, [
    'install',
    '--prefix',
    prefix,
    '--no-save',
    '--omit=dev',
    '--no-audit',
    '--no-fund',
    `${PACKAGE_NAME}@${version}`,
  ]);

const pinVersionInto = async (
  versions: string,
  wanted: string,
  { exec, npmCli }: { exec: Exec; npmCli: string | undefined },
): Promise<Result<PinnedCopy, string>> => {
  const prefix = join(versions, `${INCOMING_PREFIX}${randomUUID()}`);
  try {
    const installed = await npmInstall(exec, npmCli, prefix, ServiceVersion.parse(wanted));
    if (installed.isErr()) return err(installed.error);
    const version = await readVersion(join(prefix, NODE_MODULES, PACKAGE_NAME, 'package.json'));
    if (version !== wanted) return err(npmInstalledOtherReason(wanted, version));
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

const pruneVersions = async (versions: string, keep: readonly string[]): Promise<void> => {
  const kept = new Set(keep.map((dir) => basename(dir)));
  const names = existsSync(versions) ? await readdir(versions) : [];
  await Promise.all(
    R.pipe(
      names,
      R.filter((name) => !kept.has(name)),
      R.map((name) => rm(join(versions, name), { recursive: true, force: true })),
    ),
  );
};

const newestMigrationOf = (readJournal: ServiceStoreOptions['readJournal'], entry: string): number => {
  try {
    return R.firstBy(readJournal(migrationsOf(entry)), [({ when }) => when, 'desc'])?.when ?? 0;
  } catch {
    // A pinned copy whose files are gone ships nothing the database can be checked against.
    return 0;
  }
};

const decodeManifest = (text: string): ManifestRead => {
  try {
    const decoded = ServiceManifestSchema.safeParse(JSON.parse(text));
    return decoded.success
      ? { kind: ManifestReadKind.enum.found, manifest: decoded.data }
      : { kind: ManifestReadKind.enum.unreadable, reason: z.prettifyError(decoded.error) };
  } catch (cause) {
    return { kind: ManifestReadKind.enum.unreadable, reason: reasonOf(cause) };
  }
};

/** Readers take no lock, so the manifest is replaced whole: written beside it, then renamed over it. */
const writeManifestAt = async (manifestPath: string, manifest: ServiceManifest): Promise<void> => {
  await mkdir(dirname(manifestPath), { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const incoming = `${manifestPath}${INCOMING_PREFIX}${randomUUID()}`;
  try {
    await writeFile(incoming, `${JSON.stringify(manifest, null, MANIFEST_INDENT)}\n`, { mode: PRIVATE_FILE_MODE });
    await rename(incoming, manifestPath);
  } finally {
    await rm(incoming, { force: true });
  }
};

const readManifestAt = async (manifestPath: string): Promise<ManifestRead> => {
  if (!existsSync(manifestPath)) return { kind: ManifestReadKind.enum.absent };
  return readFile(manifestPath, 'utf8').then(decodeManifest, (cause: unknown) => ({
    kind: ManifestReadKind.enum.unreadable,
    reason: reasonOf(cause),
  }));
};

const latestPublished = async (exec: Exec, npmCli: string | undefined): Promise<Result<string, string>> =>
  (await npm(exec, npmCli, ['view', PACKAGE_SPEC, 'version'])).andThen((printed) => {
    const version = ServiceVersion.safeParse(printed.trim());
    return version.success ? ok(version.data) : err(`npm answered no version for ${PACKAGE_SPEC}: ${printed.trim()}`);
  });

/** The service's files in PATTY's data folder: `manifest.json`, `versions/<version>/` and `service.log`. */
export const serviceStore = (serviceDirectory: string, options: ServiceStoreOptions): ServiceStore => {
  const { exec = execCommand, packageRoot = PACKAGE_ROOT, npmCli, readJournal } = options;
  const manifestPath = join(serviceDirectory, MANIFEST_FILE);
  const versions = join(serviceDirectory, VERSIONS_FOLDER);
  return {
    readManifest: () => readManifestAt(manifestPath),
    writeManifest: (manifest) => writeManifestAt(manifestPath, manifest),
    removeManifest: () => rm(manifestPath, { force: true }),
    pinOwnCopy: async (version) => ResultAsync.fromPromise(pinOwnCopyInto(versions, packageRoot, version), reasonOf),
    pinVersion: (version) => pinVersionInto(versions, version, { exec, npmCli }),
    latestVersion: () => latestPublished(exec, npmCli),
    prune: (keep) => pruneVersions(versions, keep),
    removeCopies: () => rm(versions, { recursive: true, force: true }),
    newestMigrationOf: (entry) => newestMigrationOf(readJournal, entry),
    places: {
      home: homedir(),
      serviceDirectory,
      // Only the Scheduled Task names the user; a uid with no account entry must not fail every other command.
      get user() {
        return userInfo().username;
      },
    },
    logFile: join(serviceDirectory, LOG_FILE),
  };
};
