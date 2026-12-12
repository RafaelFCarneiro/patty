import { spawn as spawnProcess, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { chmod, lstat, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import type { BrowserLauncher } from '../../controllers/deps.js';
import { LAUNCHER_STALE_AFTER_MS } from '../../models/auth/setup-launch.js';
import { FILE_EXISTS_CODE } from '../../models/export.js';
import { LOG_PREFIX, PRODUCT_NAME } from '../../models/package.js';

/**
 * The OS side of opening the owner-setup page. The page's address holds the setup code in its fragment,
 * so it never goes to the opener or the browser as an argument: it is written into a small launcher page in a folder
 * only this OS user can read, and the OS opener is spawned without a shell with that file's path as its one argument.
 */

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const LAUNCHER_PREFIX = 'setup-';
const LAUNCHER_SUFFIX = '.html';
const DEFAULT_OPENER = 'xdg-open';
const OPENER_BY_PLATFORM: Readonly<Partial<Record<NodeJS.Platform, string>>> = { darwin: 'open', win32: 'explorer' };
const NOT_FOUND = 'ENOENT';
const UNSAFE_NAME_CHARACTERS = /[^A-Za-z0-9._-]/g;

export type Spawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ReturnType<typeof spawnProcess>;

export type LauncherOptions = {
  canOpen: boolean;
  directory?: string;
  platform?: NodeJS.Platform;
  spawn?: Spawn;
};

export const openerFor = (platform: NodeJS.Platform): string => OPENER_BY_PLATFORM[platform] ?? DEFAULT_OPENER;

const ownerId = (): string => String(process.getuid?.() ?? userInfo().username).replace(UNSAFE_NAME_CHARACTERS, '_');

// One folder per OS user, so two users of one machine never share it.
const defaultDirectory = (): string => join(tmpdir(), `patty-${ownerId()}`);

// `<` is escaped so no address can close the script element early.
export const launcherPage = (pageUrl: string): string =>
  '<!doctype html><html><head><meta charset="utf-8" /><meta name="referrer" content="no-referrer" />' +
  `<title>${PRODUCT_NAME}</title><script>location.replace(${JSON.stringify(pageUrl).replace(/</g, '\\u003c')});` +
  '</script></head><body></body></html>';

const hasCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code;

const isOwnFolder = (found: Stats): boolean => {
  const uid = process.getuid?.();
  return found.isDirectory() && (uid === undefined || found.uid === uid);
};

// A folder another user created first (shared /tmp), or a link planted in its place, is refused, not reused.
const ensurePrivateDirectory = async (directory: string): Promise<void> => {
  await mkdir(directory, { mode: PRIVATE_DIRECTORY_MODE }).catch((error: unknown) => {
    if (!hasCode(error, FILE_EXISTS_CODE)) throw error;
  });
  if (!isOwnFolder(await lstat(directory))) {
    throw new Error(`${LOG_PREFIX} ${directory} is not a private folder of this user`);
  }
  await chmod(directory, PRIVATE_DIRECTORY_MODE);
};

// Started means the opener ran; whether a browser then showed the page is the opener's business.
const startOpener = (spawn: Spawn, command: string, path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const child = spawn(command, [path], { detached: true, stdio: 'ignore', shell: false, windowsHide: true });
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });

const isLauncherName = (name: string): boolean => name.startsWith(LAUNCHER_PREFIX) && name.endsWith(LAUNCHER_SUFFIX);

const removeIfStale = async (path: string, now: Date): Promise<void> => {
  const { mtimeMs } = await stat(path);
  if (now.getTime() - mtimeMs >= LAUNCHER_STALE_AFTER_MS) await rm(path, { force: true });
};

const foundOrNull = (directory: string): Promise<Stats | null> =>
  lstat(directory).catch((error: unknown) => {
    if (hasCode(error, NOT_FOUND)) return null;
    throw error;
  });

// Only this user's own folder is cleaned: a link or another user's folder in its place is left alone.
const removeStaleIn = async (directory: string, now: Date): Promise<void> => {
  const found = await foundOrNull(directory);
  if (found === null || !isOwnFolder(found)) return;
  const names = await readdir(directory);
  await Promise.all(names.filter(isLauncherName).map((name) => removeIfStale(join(directory, name), now)));
};

export const createSetupLauncher = (options: LauncherOptions): BrowserLauncher => {
  const directory = options.directory ?? defaultDirectory();
  const command = openerFor(options.platform ?? process.platform);
  const spawn = options.spawn ?? spawnProcess;
  const held = { path: null as string | null };

  const discard = async (): Promise<void> => {
    const { path } = held;
    held.path = null;
    if (path !== null) await rm(path, { force: true });
  };

  const writeAndOpen = async (pageUrl: string): Promise<boolean> => {
    await ensurePrivateDirectory(directory);
    const path = join(directory, `${LAUNCHER_PREFIX}${randomUUID()}${LAUNCHER_SUFFIX}`);
    await writeFile(path, launcherPage(pageUrl), { mode: PRIVATE_FILE_MODE, flag: 'wx' });
    held.path = path;
    return startOpener(spawn, command, path);
  };

  return {
    canOpen: options.canOpen,
    open: async (pageUrl) => {
      await discard();
      const started = await writeAndOpen(pageUrl).catch(() => false);
      if (!started) await discard();
      return started;
    },
    discard,
    removeStale: (now) => removeStaleIn(directory, now),
  };
};
