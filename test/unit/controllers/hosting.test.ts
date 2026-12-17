import { describe, expect, it } from 'vitest';
import { check } from '../../../src/controllers/hosting.js';
import { HostingItem, HostingRemedy, HostingStatus, MAIN_CONNECTION } from '../../../src/models/hosting.js';
import { manifestAt, noService } from '../fixtures/service.js';

const authOf = async (claimed: boolean) =>
  (
    await check(
      { ownerClaimed: async () => claimed, service: noService },
      { authRequired: true },
      MAIN_CONNECTION,
      '1.2.3',
    )
  ).checks.find(({ item }) => item === HostingItem.enum.auth);

describe('check', () => {
  it('asks whether the owner login exists and fails auth while it does not', async () => {
    expect(await authOf(false)).toMatchObject({
      status: HostingStatus.enum.fail,
      remedy: HostingRemedy.enum.claim_owner,
    });
  });

  it('passes auth once the owner has a login', async () => {
    expect((await authOf(true))?.status).toBe(HostingStatus.enum.ok);
  });
});

describe('check — the service', () => {
  it('reads the service from the tenancy and reports it', async () => {
    const service = async () =>
      ({
        installed: true,
        manifest: manifestAt('1.0.0'),
        running: false,
        pinnedNewestMigration: 1,
        databaseAppliedMigration: 2,
      }) as const;
    const report = await check(
      { ownerClaimed: async () => true, service },
      { authRequired: true },
      MAIN_CONNECTION,
      '2.0.0',
    );
    expect(report.checks.find(({ item }) => item === HostingItem.enum.service)).toMatchObject({
      status: HostingStatus.enum.fail,
      remedy: HostingRemedy.enum.update_service,
    });
  });
});
