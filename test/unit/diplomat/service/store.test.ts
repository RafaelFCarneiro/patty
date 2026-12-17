import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { err, ok } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Exec } from '../../../../src/diplomat/service/exec.js';
import { readJournal } from '../../../../src/diplomat/db/migration-journal.js';
import { serviceStore } from '../../../../src/diplomat/service/store.js';
import { ManifestReadKind, npmInstalledOtherReason } from '../../../../src/models/service.js';
import { manifestAt } from '../../fixtures/service.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'patty-service-store-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const noExec: Exec = async () => err('no network in this test');
const JOURNAL = {
  version: '7',
  dialect: 'sqlite',
  entries: [
    { idx: 0, when: 100, tag: '0000_a', breakpoints: true },
    { idx: 1, when: 300, tag: '0001_b', breakpoints: true },
  ],
};

/** A package as a global install lays it out: its own files and its own node_modules. */
const fakePackage = (at: string, version: string): string => {
  mkdirSync(join(at, 'dist'), { recursive: true });
  mkdirSync(join(at, 'drizzle', 'meta'), { recursive: true });
  mkdirSync(join(at, 'node_modules', 'fastify'), { recursive: true });
  writeFileSync(join(at, 'package.json'), JSON.stringify({ name: '@rfc0/patty', version }));
  writeFileSync(join(at, 'dist', 'main.js'), '// entry');
  writeFileSync(join(at, 'drizzle', 'meta', '_journal.json'), JSON.stringify(JOURNAL));
  writeFileSync(join(at, 'node_modules', 'fastify', 'index.js'), '// dependency');
  writeFileSync(join(at, 'README.md'), 'not copied');
  return at;
};

describe('serviceStore', () => {
  it('round-trips the manifest, owner-only, and has none once removed', async () => {
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec });
    expect(await store.readManifest()).toEqual({ kind: 'absent' });
    const manifest = manifestAt('2.0.0', { keyFile: '/home/me/key' });
    await store.writeManifest(manifest);
    expect(await store.readManifest()).toEqual({ kind: 'found', manifest });
    expect(statSync(join(root, 'service', 'manifest.json')).mode & 0o077).toBe(0);
    await store.removeManifest();
    expect(await store.readManifest()).toEqual({ kind: 'absent' });
  });

  it('reports a manifest that does not decode as unreadable, never a throw', async () => {
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec });
    await store.writeManifest(manifestAt('2.0.0'));
    writeFileSync(join(root, 'service', 'manifest.json'), JSON.stringify({ version: 2 }));
    expect(await store.readManifest()).toMatchObject({ kind: 'unreadable' });
    writeFileSync(join(root, 'service', 'manifest.json'), '{not json');
    expect(await store.readManifest()).toMatchObject({ kind: 'unreadable' });
  });

  it('replaces the manifest whole, owner-only, leaving no partial file beside it', async () => {
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec });
    await store.writeManifest(manifestAt('1.0.0'));
    const first = statSync(join(root, 'service', 'manifest.json')).ino;
    await store.writeManifest(manifestAt('2.0.0'));
    const replaced = statSync(join(root, 'service', 'manifest.json'));
    expect(replaced.ino).not.toBe(first);
    expect(replaced.mode & 0o077).toBe(0);
    expect(readdirSync(join(root, 'service'))).toEqual(['manifest.json']);
    expect(await store.readManifest()).toEqual({ kind: ManifestReadKind.enum.found, manifest: manifestAt('2.0.0') });
  });

  it.each([
    ['a port no listener can bind', { proxyPort: 70000 }],
    ['a public address that is not https', { publicUrl: 'http://patty.tailnet.ts.net' }],
    ['a main port no listener can bind', { port: 70000 }],
    ['a fractional port', { port: 1.5 }],
    ['the main port as its proxy port', { proxyPort: 3000 }],
    ['a public address with a path', { publicUrl: 'https://patty.tailnet.ts.net/mcp' }],
  ])('reads a manifest with %s as unreadable, as install would refuse it', async (_case, damage) => {
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec });
    await store.writeManifest(manifestAt('2.0.0'));
    writeFileSync(join(root, 'service', 'manifest.json'), JSON.stringify({ ...manifestAt('2.0.0'), ...damage }));
    expect((await store.readManifest()).kind).toBe(ManifestReadKind.enum.unreadable);
  });

  it('reads a manifest at the port range’s edges', async () => {
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec });
    const edges = manifestAt('2.0.0', { port: 1, proxyPort: 65535 });
    await store.writeManifest(edges);
    expect(await store.readManifest()).toEqual({ kind: ManifestReadKind.enum.found, manifest: edges });
  });

  it('reads a manifest that carries a field it does not know, dropping that field', async () => {
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec });
    const manifest = manifestAt('2.0.0');
    await store.writeManifest(manifest);
    writeFileSync(join(root, 'service', 'manifest.json'), JSON.stringify({ ...manifest, addedLater: true }));
    expect(await store.readManifest()).toEqual({ kind: 'found', manifest });
  });

  it('pins its own package without the network: its files and dependencies, under the version', async () => {
    const store = serviceStore(join(root, 'service'), {
      readJournal,
      exec: noExec,
      packageRoot: fakePackage(join(root, 'pkg'), '2.0.0'),
    });
    const copy = (await store.pinOwnCopy('2.0.0'))._unsafeUnwrap();
    expect(copy).toEqual({
      version: '2.0.0',
      packageDir: join(root, 'service', 'versions', '2.0.0'),
      entry: join(root, 'service', 'versions', '2.0.0', 'dist', 'main.js'),
    });
    expect(existsSync(join(copy.packageDir, 'node_modules', 'fastify', 'index.js'))).toBe(true);
    expect(existsSync(join(copy.packageDir, 'README.md'))).toBe(false);
    expect(store.newestMigrationOf(copy.entry)).toBe(300);
  });

  it('pins an npx install by its enclosing node_modules, where its dependencies were hoisted', async () => {
    const cache = join(root, 'npx', 'node_modules');
    const pkg = fakePackage(join(cache, '@rfc0', 'patty'), '2.0.0');
    rmSync(join(pkg, 'node_modules'), { recursive: true });
    mkdirSync(join(cache, 'fastify'), { recursive: true });
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec, packageRoot: pkg });
    const copy = (await store.pinOwnCopy('2.0.0'))._unsafeUnwrap();
    expect(copy.entry).toBe(join(copy.packageDir, 'node_modules', '@rfc0', 'patty', 'dist', 'main.js'));
    expect(existsSync(copy.entry)).toBe(true);
    expect(existsSync(join(copy.packageDir, 'node_modules', 'fastify'))).toBe(true);
    expect(store.newestMigrationOf(copy.entry)).toBe(300);
  });

  it('refuses a version that is not one, so a copy never lands outside its folder', async () => {
    const store = serviceStore(join(root, 'service'), {
      readJournal,
      exec: noExec,
      packageRoot: fakePackage(join(root, 'pkg'), '2.0.0'),
    });
    expect((await store.pinOwnCopy('..')).isErr()).toBe(true);
    expect(readdirSync(root)).toEqual(['pkg']);
  });

  it('pins exactly the version asked for through npm, into its own version folder', async () => {
    const lines: string[][] = [];
    const exec: Exec = async (command, args) => {
      lines.push([command, ...args]);
      const prefix = args[args.indexOf('--prefix') + 1] ?? '';
      fakePackage(join(prefix, 'node_modules', '@rfc0', 'patty'), '3.1.0');
      return ok('');
    };
    const copy = (await serviceStore(join(root, 'service'), { readJournal, exec }).pinVersion('3.1.0'))._unsafeUnwrap();
    expect(copy.version).toBe('3.1.0');
    expect(copy.entry).toBe(
      join(root, 'service', 'versions', '3.1.0', 'node_modules', '@rfc0', 'patty', 'dist', 'main.js'),
    );
    expect(existsSync(copy.entry)).toBe(true);
    expect(lines[0]).toContain('@rfc0/patty@3.1.0');
  });

  it('refuses a copy of another version than asked, leaving the folder of that version untouched', async () => {
    const pkg = fakePackage(join(root, 'pkg'), '3.0.0');
    const exec: Exec = async (_command, args) => {
      fakePackage(join(args[args.indexOf('--prefix') + 1] ?? '', 'node_modules', '@rfc0', 'patty'), '3.0.0');
      return ok('');
    };
    const store = serviceStore(join(root, 'service'), { readJournal, exec, packageRoot: pkg });
    const running = (await store.pinOwnCopy('3.0.0'))._unsafeUnwrap();
    const marker = join(running.packageDir, 'dist', 'main.js');
    expect((await store.pinVersion('3.1.0'))._unsafeUnwrapErr()).toBe(npmInstalledOtherReason('3.1.0', '3.0.0'));
    expect(readFileSync(marker, 'utf8')).toBe('// entry');
    expect(readdirSync(join(root, 'service', 'versions'))).toEqual(['3.0.0']);
  });

  it('carries npm’s failure and leaves no half-made folder', async () => {
    const store = serviceStore(join(root, 'service'), { readJournal, exec: async () => err('npm: offline') });
    expect((await store.pinVersion('3.1.0'))._unsafeUnwrapErr()).toBe('npm: offline');
    expect(existsSync(join(root, 'service', 'versions')) ? readdirSync(join(root, 'service', 'versions')) : []).toEqual(
      [],
    );
  });

  it('asks npm for the latest published version and accepts only a version', async () => {
    const asked: string[][] = [];
    const answering =
      (printed: string): Exec =>
      async (command, args) => {
        asked.push([command, ...args]);
        return ok(printed);
      };
    const latest = (printed: string) =>
      serviceStore(join(root, 'service'), { readJournal, exec: answering(printed) }).latestVersion();
    expect((await latest('3.2.0\n'))._unsafeUnwrap()).toBe('3.2.0');
    expect(asked[0]).toEqual(['npm', 'view', '@rfc0/patty@latest', 'version']);
    expect((await latest('<html>')).isErr()).toBe(true);
  });

  it('prunes every copy but the ones kept, and removes them all', async () => {
    const pkg = fakePackage(join(root, 'pkg'), '1.0.0');
    const store = serviceStore(join(root, 'service'), { readJournal, exec: noExec, packageRoot: pkg });
    const oldest = (await store.pinOwnCopy('1.0.0'))._unsafeUnwrap();
    const previous = (await store.pinOwnCopy('2.0.0'))._unsafeUnwrap();
    const kept = (await store.pinOwnCopy('3.0.0'))._unsafeUnwrap();
    await store.prune([kept.packageDir, previous.packageDir]);
    expect(existsSync(oldest.packageDir)).toBe(false);
    expect(existsSync(previous.packageDir)).toBe(true);
    expect(existsSync(kept.packageDir)).toBe(true);
    await store.removeCopies();
    expect(existsSync(kept.packageDir)).toBe(false);
  });

  it('reads no migration from a copy whose files are gone', () => {
    expect(
      serviceStore(join(root, 'service'), { readJournal, exec: noExec }).newestMigrationOf(
        join(root, 'gone', 'dist', 'main.js'),
      ),
    ).toBe(0);
  });

  it('keeps the log beside the manifest', () => {
    expect(serviceStore(join(root, 'service'), { readJournal, exec: noExec }).logFile).toBe(
      join(root, 'service', 'service.log'),
    );
  });
});
