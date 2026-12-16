import { describe, expect, it } from 'vitest';
import { check } from '../../../src/controllers/hosting.js';
import { OWNER_USER_ID, UserRole, type UserEntity } from '../../../src/models/auth/owner.js';
import { HostingItem, HostingRemedy, HostingStatus, MAIN_CONNECTION } from '../../../src/models/hosting.js';

const owner = (overrides: Partial<UserEntity> = {}): UserEntity =>
  ({ id: OWNER_USER_ID, role: UserRole.enum.admin, username: null, passwordHash: null, ...overrides }) as UserEntity;

const authOf = async (row: UserEntity | null) =>
  (await check({ owner: async () => row }, { authRequired: true }, MAIN_CONNECTION, '1.2.3')).checks.find(
    ({ item }) => item === HostingItem.enum.auth,
  );

describe('check', () => {
  it('reads the owner row and fails auth while it has no login', async () => {
    expect(await authOf(owner())).toMatchObject({
      status: HostingStatus.enum.fail,
      remedy: HostingRemedy.enum.claim_owner,
    });
    expect(await authOf(null)).toMatchObject({ remedy: HostingRemedy.enum.claim_owner });
  });

  it('passes auth once the owner has a login', async () => {
    expect((await authOf(owner({ username: 'rafael', passwordHash: 'h' })))?.status).toBe(HostingStatus.enum.ok);
  });
});
