import { EventEmitter } from 'node:events';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSetupLauncher,
  launcherPage,
  openerFor,
  type Spawn,
} from '../../../../src/diplomat/auth/setup-launcher.js';
import { LAUNCHER_STALE_AFTER_MS } from '../../../../src/models/auth/setup-launch.js';

const PAGE_URL = 'http://127.0.0.1:51737/ui/setup#code=ABCD-EFGH-JKMN-PQRS-TVWX&connect=WXYZ-1234';
const SETUP_CODE = 'ABCD-EFGH-JKMN-PQRS-TVWX';
const IS_POSIX = process.platform !== 'win32';

type Spawned = { command: string; args: readonly string[]; options: Record<string, unknown> };

/** A spawn that records what it was given and answers like `child_process.spawn`: `spawn` or `error`, then nothing. */
const fakeSpawn = (event: 'spawn' | 'error' = 'spawn') => {
  const calls: Spawned[] = [];
  const spawn = ((command: string, args: readonly string[], options: Record<string, unknown>) => {
    calls.push({ command, args, options });
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    queueMicrotask(() => child.emit(event, event === 'error' ? new Error('ENOENT') : undefined));
    return child;
  }) as unknown as Spawn;
  return { spawn, calls };
};

const made: string[] = [];
const tempParent = () => {
  const parent = mkdtempSync(join(tmpdir(), 'patty-launcher-test-'));
  made.push(parent);
  return parent;
};
const freshDirectory = () => join(tempParent(), 'private');

afterEach(() => {
  made.splice(0).forEach((parent) => rmSync(parent, { recursive: true, force: true }));
});
const launchersIn = (directory: string) => readdirSync(directory).filter((name) => name.endsWith('.html'));

describe('the setup launcher', () => {
  it('discards nothing safely when it holds no file', async () => {
    await expect(
      createSetupLauncher({ canOpen: true, directory: freshDirectory() }).discard(),
    ).resolves.toBeUndefined();
  });

  it('answers false, never a throw, when the opener cannot even be spawned', async () => {
    const throwing = (() => {
      throw new Error('spawn EACCES');
    }) as unknown as Spawn;
    const directory = freshDirectory();
    const launcher = createSetupLauncher({ canOpen: true, directory, spawn: throwing });
    await expect(launcher.open(PAGE_URL)).resolves.toBe(false);
    expect(launchersIn(directory)).toEqual([]);
  });

  it('spawns the OS opener with the launcher file as its only argument — never the address or the code', async () => {
    const { spawn, calls } = fakeSpawn();
    const directory = freshDirectory();
    const launcher = createSetupLauncher({ canOpen: true, directory, platform: 'darwin', spawn });

    expect(await launcher.open(PAGE_URL)).toBe(true);

    const [file] = launchersIn(directory);
    expect(calls).toEqual([
      {
        command: 'open',
        args: [join(directory, file ?? '')],
        options: { detached: true, stdio: 'ignore', shell: false, windowsHide: true },
      },
    ]);
    expect(JSON.stringify(calls)).not.toContain(SETUP_CODE);
  });

  it.runIf(IS_POSIX)(
    'writes the launcher readable by this user only, in a folder only this user can open',
    async () => {
      const directory = freshDirectory();
      await createSetupLauncher({ canOpen: true, directory, spawn: fakeSpawn().spawn }).open(PAGE_URL);

      const [file] = launchersIn(directory);
      expect(statSync(directory).mode & 0o777).toBe(0o700);
      expect(statSync(join(directory, file ?? '')).mode & 0o777).toBe(0o600);
    },
  );

  it('redirects to the page with location.replace, and to nothing else', async () => {
    const directory = freshDirectory();
    await createSetupLauncher({ canOpen: true, directory, spawn: fakeSpawn().spawn }).open(PAGE_URL);
    const html = readFileSync(join(directory, launchersIn(directory)[0] ?? ''), 'utf-8');

    const replaced: string[] = [];
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? '';
    runInNewContext(script, { location: { replace: (url: string) => replaced.push(url) } });
    expect(replaced).toEqual([PAGE_URL]);
  });

  it('cannot be made to close its script early by the address it carries', () => {
    expect(launcherPage('http://x/</script><script>alert(1)</script>')).not.toContain('</script><script>alert');
  });

  it('opens with the opener of each platform', () => {
    expect([openerFor('darwin'), openerFor('win32'), openerFor('linux'), openerFor('freebsd')]).toEqual([
      'open',
      'explorer',
      'xdg-open',
      'xdg-open',
    ]);
  });

  it('answers false, and leaves no file behind, when the opener cannot start', async () => {
    const directory = freshDirectory();
    const launcher = createSetupLauncher({ canOpen: true, directory, spawn: fakeSpawn('error').spawn });
    expect(await launcher.open(PAGE_URL)).toBe(false);
    expect(launchersIn(directory)).toEqual([]);
  });

  it('replaces its launcher on every open and deletes it on discard', async () => {
    const directory = freshDirectory();
    const launcher = createSetupLauncher({ canOpen: true, directory, spawn: fakeSpawn().spawn });
    await launcher.open(PAGE_URL);
    const [first] = launchersIn(directory);
    await launcher.open(PAGE_URL);
    expect(launchersIn(directory)).toHaveLength(1);
    expect(launchersIn(directory)).not.toContain(first);

    await launcher.discard();
    expect(launchersIn(directory)).toEqual([]);
  });

  it('removes, at start, only the launchers older than the code they could hold', async () => {
    const directory = freshDirectory();
    const launcher = createSetupLauncher({ canOpen: true, directory, spawn: fakeSpawn().spawn });
    await launcher.open(PAGE_URL);
    const stale = join(directory, 'setup-stale.html');
    writeFileSync(stale, 'old');
    const now = new Date();
    const old = new Date(now.getTime() - LAUNCHER_STALE_AFTER_MS - 1000);
    utimesSync(stale, old, old);
    writeFileSync(join(directory, 'unrelated.txt'), 'kept');

    await createSetupLauncher({ canOpen: true, directory }).removeStale(now);

    expect(readdirSync(directory).sort()).toEqual([...launchersIn(directory), 'unrelated.txt'].sort());
    expect(launchersIn(directory)).toHaveLength(1);
    expect(launchersIn(directory)).not.toContain('setup-stale.html');
  });

  it('removes nothing, and does not fail, when the folder does not exist yet', async () => {
    await expect(
      createSetupLauncher({ canOpen: true, directory: freshDirectory() }).removeStale(new Date()),
    ).resolves.toBeUndefined();
  });

  it.runIf(IS_POSIX)('refuses a folder that is a link planted in its place, and opens nothing', async () => {
    const parent = tempParent();
    const elsewhere = mkdtempSync(join(tmpdir(), 'patty-launcher-elsewhere-'));
    made.push(elsewhere);
    const directory = join(parent, 'private');
    symlinkSync(elsewhere, directory);
    const { spawn, calls } = fakeSpawn();

    expect(await createSetupLauncher({ canOpen: true, directory, spawn }).open(PAGE_URL)).toBe(false);
    expect(calls).toEqual([]);
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it.runIf(IS_POSIX)('cleans nothing through a link planted in place of its folder', async () => {
    const elsewhere = tempParent();
    const victim = join(elsewhere, 'setup-old.html');
    writeFileSync(victim, 'kept');
    const now = new Date();
    const old = new Date(now.getTime() - LAUNCHER_STALE_AFTER_MS - 1000);
    utimesSync(victim, old, old);
    const directory = join(tempParent(), 'private');
    symlinkSync(elsewhere, directory);

    await createSetupLauncher({ canOpen: true, directory }).removeStale(now);

    expect(readdirSync(elsewhere)).toEqual(['setup-old.html']);
  });

  it.runIf(IS_POSIX)('cleans nothing in a folder another user owns', async () => {
    const directory = freshDirectory();
    await createSetupLauncher({ canOpen: true, directory, spawn: fakeSpawn().spawn }).open(PAGE_URL);
    const stale = join(directory, 'setup-old.html');
    writeFileSync(stale, 'kept');
    const now = new Date();
    const old = new Date(now.getTime() - LAUNCHER_STALE_AFTER_MS - 1000);
    utimesSync(stale, old, old);
    vi.spyOn(process, 'getuid').mockReturnValue((process.getuid?.() ?? 0) + 1);

    await createSetupLauncher({ canOpen: true, directory }).removeStale(now);

    vi.restoreAllMocks();
    expect(launchersIn(directory)).toContain('setup-old.html');
  });

  it('says whether it can open, as it was told', () => {
    expect(createSetupLauncher({ canOpen: false }).canOpen).toBe(false);
  });
});
