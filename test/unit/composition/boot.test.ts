import { errAsync, okAsync } from 'neverthrow';
import { describe, expect, it, vi } from 'vitest';
import { McpTransport, type Config } from '../../../src/config.js';
import { databaseErrors } from '../../../src/models/database.js';
import { WebPageStanding } from '../../../src/models/web-page.js';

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

// Only what `boot` itself decides is under test: the runtime and the auth step stand in.
vi.mock('../../../src/composition/runtime.js', () => ({
  createRuntime: () => ({ changeLog: { prune: async () => undefined } }),
}));
vi.mock('../../../src/composition/auth.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prepareAuth: async () => ({}),
}));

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

describe('boot — the web page before anything listens', () => {
  it.each([
    [{ MCP_TRANSPORT: McpTransport.enum.stdio, PATTY_HTTP: true }, WebPageStanding.enum.opening],
    [{ MCP_TRANSPORT: McpTransport.enum.stdio, PATTY_HTTP: false }, WebPageStanding.enum.turned_off],
    [{ MCP_TRANSPORT: McpTransport.enum.http, PATTY_HTTP: false }, WebPageStanding.enum.opening],
  ])('starts %o as %s', async (config, standing) => {
    mocks.openDatabase.mockResolvedValue(DB);
    mocks.bootstrap.mockReturnValue(okAsync(undefined));

    const booted = await boot({ ...config, PATTY_DEMO: false, DB_PATH: '/data/patty.db' } as Config);

    expect(booted._unsafeUnwrap().webPage.read()).toBe(standing);
  });
});
