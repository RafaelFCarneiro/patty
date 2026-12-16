import { describe, expect, it } from 'vitest';
import { check } from '../../../src/controllers/hosting.js';
import { HostingItem, HostingRemedy, HostingStatus, MAIN_CONNECTION } from '../../../src/models/hosting.js';

const authOf = async (claimed: boolean) =>
  (await check({ ownerClaimed: async () => claimed }, { authRequired: true }, MAIN_CONNECTION, '1.2.3')).checks.find(
    ({ item }) => item === HostingItem.enum.auth,
  );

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
