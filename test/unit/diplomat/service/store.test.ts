import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serviceStore } from '../../../../src/diplomat/service/store.js';
import { ManifestReadKind } from '../../../../src/models/service.js';
import { manifestWith } from '../../fixtures/service.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'patty-service-store-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('serviceStore', () => {
  it('round-trips the manifest, owner-only, and has none once removed', async () => {
    const store = serviceStore(join(root, 'service'));
    expect(await store.readManifest()).toEqual({ kind: 'absent' });
    const manifest = manifestWith({ keyFile: '/home/me/key' });
    await store.writeManifest(manifest);
    expect(await store.readManifest()).toEqual({ kind: 'found', manifest });
    expect(statSync(join(root, 'service', 'manifest.json')).mode & 0o077).toBe(0);
    await store.removeManifest();
    expect(await store.readManifest()).toEqual({ kind: 'absent' });
  });

  it('reports a manifest that does not decode as unreadable, never a throw', async () => {
    const store = serviceStore(join(root, 'service'));
    await store.writeManifest(manifestWith());
    writeFileSync(join(root, 'service', 'manifest.json'), JSON.stringify({ port: 'x' }));
    expect(await store.readManifest()).toMatchObject({ kind: 'unreadable' });
    writeFileSync(join(root, 'service', 'manifest.json'), '{not json');
    expect(await store.readManifest()).toMatchObject({ kind: 'unreadable' });
  });

  it('replaces the manifest whole, owner-only, leaving no partial file beside it', async () => {
    const store = serviceStore(join(root, 'service'));
    await store.writeManifest(manifestWith());
    const first = statSync(join(root, 'service', 'manifest.json')).ino;
    await store.writeManifest(manifestWith());
    const replaced = statSync(join(root, 'service', 'manifest.json'));
    expect(replaced.ino).not.toBe(first);
    expect(replaced.mode & 0o077).toBe(0);
    expect(readdirSync(join(root, 'service'))).toEqual(['manifest.json']);
    expect(await store.readManifest()).toEqual({ kind: ManifestReadKind.enum.found, manifest: manifestWith() });
  });

  it.each([
    ['a port no listener can bind', { proxyPort: 70000 }],
    ['a public address that is not https', { publicUrl: 'http://patty.tailnet.ts.net' }],
    ['a main port no listener can bind', { port: 70000 }],
    ['a fractional port', { port: 1.5 }],
    ['the main port as its proxy port', { proxyPort: 3000 }],
    ['a public address with a path', { publicUrl: 'https://patty.tailnet.ts.net/mcp' }],
  ])('reads a manifest with %s as unreadable, as install would refuse it', async (_case, damage) => {
    const store = serviceStore(join(root, 'service'));
    await store.writeManifest(manifestWith());
    writeFileSync(join(root, 'service', 'manifest.json'), JSON.stringify({ ...manifestWith(), ...damage }));
    expect((await store.readManifest()).kind).toBe(ManifestReadKind.enum.unreadable);
  });

  it('reads a manifest at the port range’s edges', async () => {
    const store = serviceStore(join(root, 'service'));
    const edges = manifestWith({ port: 1, proxyPort: 65535 });
    await store.writeManifest(edges);
    expect(await store.readManifest()).toEqual({ kind: ManifestReadKind.enum.found, manifest: edges });
  });

  it('reads a manifest that carries a field it does not know, dropping that field', async () => {
    const store = serviceStore(join(root, 'service'));
    const manifest = manifestWith();
    await store.writeManifest(manifest);
    writeFileSync(join(root, 'service', 'manifest.json'), JSON.stringify({ ...manifest, addedLater: true }));
    expect(await store.readManifest()).toEqual({ kind: 'found', manifest });
  });

  it('round-trips a waiting version, owner-only, and has none once removed or never written', async () => {
    const store = serviceStore(join(root, 'service'));
    expect(await store.readWaiting()).toBeUndefined();
    await store.removeWaiting();
    await store.writeWaiting('2.0.0');
    expect(await store.readWaiting()).toBe('2.0.0');
    expect(statSync(join(root, 'service', 'waiting.json')).mode & 0o077).toBe(0);
    await store.removeWaiting();
    expect(await store.readWaiting()).toBeUndefined();
  });

  it.each([
    ['not JSON', 'waiting'],
    ['no version', JSON.stringify({})],
    ['a version that is not one', JSON.stringify({ version: 'latest' })],
  ])('reads %s as no service waiting, never a throw', async (_name, text) => {
    const store = serviceStore(join(root, 'service'));
    await store.writeWaiting('2.0.0');
    writeFileSync(join(root, 'service', 'waiting.json'), text);
    expect(await store.readWaiting()).toBeUndefined();
  });

  it('keeps the log beside the manifest', () => {
    expect(serviceStore(join(root, 'service')).logFile).toBe(join(root, 'service', 'service.log'));
  });
});
