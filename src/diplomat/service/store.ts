import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { ServiceStore } from '../../controllers/deps.js';
import { reasonOf } from '../../models/error.js';
import { PRIVATE_DIRECTORY_MODE, PRIVATE_FILE_MODE } from '../../models/export.js';
import {
  ManifestReadKind,
  ServiceManifestSchema,
  type ManifestRead,
  type ServiceManifest,
} from '../../models/service.js';

const MANIFEST_FILE = 'manifest.json';
const LOG_FILE = 'service.log';
const INCOMING_SUFFIX = '.incoming-';
const MANIFEST_INDENT = 2;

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
  const incoming = `${manifestPath}${INCOMING_SUFFIX}${randomUUID()}`;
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

/** The service's files in PATTY's data folder: `manifest.json` and `service.log`. */
export const serviceStore = (serviceDirectory: string): ServiceStore => {
  const manifestPath = join(serviceDirectory, MANIFEST_FILE);
  return {
    readManifest: () => readManifestAt(manifestPath),
    writeManifest: (manifest) => writeManifestAt(manifestPath, manifest),
    removeManifest: () => rm(manifestPath, { force: true }),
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
