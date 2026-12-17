import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHttpApp } from '../../../src/composition/http.js';
import { startServiceWatch, type ServiceWatch } from '../../../src/composition/service-watch.js';
import { DEFAULT_MIGRATIONS_FOLDER } from '../../../src/diplomat/db/bootstrap.js';
import { closeDatabase } from '../../../src/diplomat/db/driver.js';
import { MIGRATIONS_TABLE } from '../../../src/diplomat/db/migration-barrier.js';
import { checkDatabaseNotAhead } from '../../../src/diplomat/db/version-guard.js';
import { SERVICE_RESTARTING_CODE, SERVICE_RESTARTING_STATUS, ServiceUpdateCheck } from '../../../src/models/service.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { INITIALIZE_REQUEST, MCP_HEADERS, toolCall } from '../auth/helpers.js';

const ACCOUNT = { name: 'Checking', type: 'checking', currency: 'USD', initialBalance: 0 };
/** A migration stamped far in the future: what a newer build leaves in the database. */
const FUTURE_MIGRATION_MILLIS = 9_999_999_999_999;

let dir: string;
let ctx: AppContext;
let app: FastifyInstance;
let watch: ServiceWatch;
const restart = vi.fn();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'patty-write-guard-'));
  ctx = await buildApp({ dbPath: join(dir, 'patty.db') });
  restart.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  watch = startServiceWatch({
    version: ctx.version,
    updateCheck: ServiceUpdateCheck.enum.off,
    isDatabaseAhead: () =>
      checkDatabaseNotAhead(ctx.db, DEFAULT_MIGRATIONS_FOLDER).match(
        () => false,
        () => true,
      ),
    latestVersion: async () => {
      throw new Error('the update check is off');
    },
    restart,
    log: () => undefined,
    random: () => 0,
  });
  app = buildHttpApp(ctx.runtime, ctx.version, { logger: false, writeGuard: () => watch.isWriteRefused() });
});

afterEach(async () => {
  watch.stop();
  await app.close();
  closeDatabase(ctx.db);
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const migrateAhead = () =>
  ctx.db.run(
    sql`INSERT INTO ${sql.identifier(MIGRATIONS_TABLE)} (hash, created_at) VALUES ('newer', ${FUTURE_MIGRATION_MILLIS})`,
  );

const postAccount = () => app.inject({ method: 'POST', url: '/api/accounts', payload: ACCOUNT });
const postMcp = (body: unknown) =>
  app.inject({ method: 'POST', url: '/mcp', headers: MCP_HEADERS, payload: JSON.stringify(body) });

describe('the background service before a write', () => {
  it('lets writes through while the database is in step', async () => {
    expect((await postAccount()).statusCode).toBe(201);
    expect(restart).not.toHaveBeenCalled();
  });

  it('answers a write after a newer migration with a 503 and restarts at once', async () => {
    await migrateAhead();
    const refused = await postAccount();
    expect(refused.statusCode).toBe(SERVICE_RESTARTING_STATUS);
    expect(refused.json()).toMatchObject({ error: { code: SERVICE_RESTARTING_CODE } });
    expect(restart).toHaveBeenCalledOnce();
    expect((await app.inject({ method: 'GET', url: '/api/accounts' })).json()).toEqual([]);
  });

  it('refuses an MCP tool call, and leaves reads and the MCP handshake alone', async () => {
    await migrateAhead();
    expect((await app.inject({ method: 'GET', url: '/api/accounts' })).statusCode).toBe(200);
    expect((await postMcp(INITIALIZE_REQUEST)).statusCode).toBe(200);
    expect(restart).not.toHaveBeenCalled();
    expect((await postMcp(toolCall('list_accounts'))).statusCode).toBe(SERVICE_RESTARTING_STATUS);
    expect(restart).toHaveBeenCalledOnce();
  });
});
