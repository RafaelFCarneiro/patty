import { err, ok } from 'neverthrow';
import { describe, expect, it } from 'vitest';
import type { Exec } from '../../../../src/diplomat/service/exec.js';
import { latestPublished } from '../../../../src/diplomat/service/npm.js';

const answering =
  (printed: string, asked: string[][] = []): Exec =>
  async (command, args) => {
    asked.push([command, ...args]);
    return ok(printed);
  };

describe('latestPublished', () => {
  it('asks npm for the latest published version and accepts only a version', async () => {
    const asked: string[][] = [];
    expect((await latestPublished(undefined, answering('3.2.0\n', asked)))._unsafeUnwrap()).toBe('3.2.0');
    expect(asked[0]).toEqual(['npm', 'view', '@rfc0/patty@latest', 'version']);
    expect((await latestPublished(undefined, answering('<html>'))).isErr()).toBe(true);
  });

  it('runs the npm CLI npx was started with, on this Node', async () => {
    const asked: string[][] = [];
    await latestPublished('/node/lib/npm/bin/npm-cli.js', answering('3.2.0', asked));
    expect(asked[0]).toEqual([
      process.execPath,
      '/node/lib/npm/bin/npm-cli.js',
      'view',
      '@rfc0/patty@latest',
      'version',
    ]);
  });

  it('carries npm’s failure', async () => {
    const offline: Exec = async () => err('npm: offline');
    expect((await latestPublished(undefined, offline))._unsafeUnwrapErr()).toBe('npm: offline');
  });
});
