import { errAsync } from 'neverthrow';
import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../../../src/config.js';
import { databaseErrors } from '../../../src/models/database.js';

const DB = { opened: true };
const mocks = vi.hoisted(() => ({
  openDatabase: vi.fn(),
  closeDatabase: vi.fn(),
  bootstrap: vi.fn(),
}));

vi.mock('../../../src/diplomat/db/driver.js', () => ({
  openDatabase: mocks.openDatabase,
  closeDatabase: mocks.closeDatabase,
}));
vi.mock('../../../src/diplomat/db/bootstrap.js', () => ({ bootstrap: mocks.bootstrap }));

const { boot } = await import('../../../src/composition/boot.js');

describe('boot', () => {
  it('closes the database a newer version migrated, so a waiting service holds no connection', async () => {
    mocks.openDatabase.mockResolvedValue(DB);
    mocks.bootstrap.mockReturnValue(errAsync(databaseErrors.ahead('2.0.0')));
    const refused = await boot({ PATTY_DEMO: false, DB_PATH: '/data/patty.db' } as Config);
    expect(refused._unsafeUnwrapErr()).toEqual(databaseErrors.ahead('2.0.0'));
    expect(mocks.closeDatabase).toHaveBeenCalledExactlyOnceWith(DB);
  });
});
