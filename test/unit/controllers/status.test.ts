import { describe, expect, it } from 'vitest';
import { getHealth, getStatus } from '../../../src/controllers/status.js';
import type { Deps } from '../../../src/controllers/deps.js';
import { InstanceKind } from '../../../src/models/instance.js';
import { Locale } from '../../../src/models/locale.js';

const depsWith = (
  reachable: boolean,
  kind: () => Promise<InstanceKind> = async () => InstanceKind.enum.standard,
): Deps =>
  ({
    health: { reachable: async () => reachable },
    instance: { kind },
    locale: async () => Locale.enum.en,
  }) as unknown as Deps;

describe('getHealth — the one public probe', () => {
  it('reports db ok when the database answers', async () => {
    expect(await getHealth(depsWith(true), '2.0.0')).toEqual({ status: 'ok', db: 'ok', version: '2.0.0' });
  });

  it('stays alive but reports db error when the database is unreachable', async () => {
    expect(await getHealth(depsWith(false), '2.0.0')).toEqual({ status: 'ok', db: 'error', version: '2.0.0' });
  });

  it('exposes nothing but liveness, the database state and the version', async () => {
    expect(Object.keys(await getHealth(depsWith(true), '2.0.0')).sort()).toEqual(['db', 'status', 'version']);
  });
});

describe('getStatus', () => {
  it("shares the health probe's database check", async () => {
    expect((await getStatus(depsWith(false), '1.2.3')).db).toBe('error');
    expect((await getStatus(depsWith(true), '1.2.3')).db).toBe('ok');
  });

  it('reports demo: true when the database is marked a demo', async () => {
    expect(
      (
        await getStatus(
          depsWith(true, async () => InstanceKind.enum.demo),
          '1.2.3',
        )
      ).demo,
    ).toBe(true);
  });

  it('reports demo: false for a standard database', async () => {
    expect((await getStatus(depsWith(true), '1.2.3')).demo).toBe(false);
  });

  it('still answers, as not-demo, when the marker cannot be read', async () => {
    const unreadable = async (): Promise<InstanceKind> => {
      throw new Error('db down');
    };
    expect((await getStatus(depsWith(false, unreadable), '1.2.3')).demo).toBe(false);
  });
});
