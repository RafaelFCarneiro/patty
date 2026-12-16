import { describe, expect, it } from 'vitest';
import { claimOwner, useAuthApp } from '../auth/helpers.js';

const createApp = useAuthApp();

describe('the runtime tenancy', () => {
  it('reports the owner unclaimed until its login exists, then claimed', async () => {
    const ctx = await createApp();
    expect(await ctx.runtime.ownerClaimed()).toBe(false);
    await claimOwner(ctx);
    expect(await ctx.runtime.ownerClaimed()).toBe(true);
  });

  it('offers no owner row, so the password hash never reaches an edge context', async () => {
    expect((await createApp()).runtime).not.toHaveProperty('owner');
  });
});
