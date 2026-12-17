import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type * as os from 'node:os';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJournal } from '../../../../src/diplomat/db/migration-journal.js';
import { serviceStore } from '../../../../src/diplomat/service/store.js';
import { fileFor } from '../../../../src/logic/service/units.js';
import { ManifestReadKind, ServicePlatform } from '../../../../src/models/service.js';

// A container uid with no account entry: os.userInfo() throws there.
vi.mock('node:os', async (actual) => ({
  ...(await actual<typeof os>()),
  userInfo: () => {
    throw new Error('no account entry for this uid');
  },
}));

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('serviceStore without an account entry for this uid', () => {
  it('still builds and reads; only the Scheduled Task, which names the user, needs it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'patty-service-user-'));
    dirs.push(dir);
    const store = serviceStore(join(dir, 'service'), { readJournal });
    expect(await store.readManifest()).toEqual({ kind: ManifestReadKind.enum.absent });
    const spec = {
      unitName: 'patty.service',
      nodePath: '/usr/bin/node',
      entry: '/x/dist/main.js',
      workingDirectory: '/x',
      logFile: '/x/service.log',
      environment: {},
      outdatedExitCode: 78,
    };
    expect(fileFor(ServicePlatform.enum.systemd, spec, store.places).contents).toContain('ExecStart=');
    expect(() => fileFor(ServicePlatform.enum.task, spec, store.places)).toThrow('no account entry');
  });
});
