import type { Client, InStatement } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { historyRepo, type HistoryRepo } from '../../../../src/diplomat/db/repos/history.js';
import * as schema from '../../../../src/diplomat/db/schema.js';
import { OWNER_USER_ID } from '../../../../src/models/auth/owner.js';
import type { HistoryFilter } from '../../../../src/models/history.js';
import { startHistoryHarness, type Harness } from './helpers.js';

/** The reading queries must not walk every change the person has: the history only grows. */

let h: Harness;
let ran: { sql: string; args: unknown[] }[] = [];
let repo: HistoryRepo;
let client: Client;

beforeAll(async () => {
  h = await startHistoryHarness();
  client = (h.ctx.db as unknown as { $client: Client }).$client;
  const logged = drizzle(client, {
    schema,
    logger: { logQuery: (sql, args) => void ran.push({ sql, args }) },
  });
  repo = historyRepo(logged, OWNER_USER_ID);
});

afterAll(() => h.close());

const planOf = async (query: () => Promise<unknown>): Promise<string[]> => {
  ran = [];
  await query();
  const plans = await Promise.all(
    ran.map(({ sql, args }) => client.execute({ sql: `EXPLAIN QUERY PLAN ${sql}`, args } as InStatement)),
  );
  return plans.flatMap((plan) => plan.rows.map((row) => String(row['detail'])));
};

const EVERY_CHANGE = [/^SCAN history_changes/, /history_changes_record \(user_id=\?( AND record_type=\?)?\)/];

const FILTERS: HistoryFilter[] = [
  {},
  { recordType: 'transaction' },
  { recordId: 'r1' },
  { recordId: 'r1', recordType: 'tag' },
];

const PAGE_QUERIES: [string, (filter: HistoryFilter) => Promise<unknown>][] = [
  ['page', (filter) => repo.page(filter, null, 11)],
  ['counts', (filter) => repo.counts(['a', 'b'], filter)],
  ['leading', (filter) => repo.leading(['a', 'b'], filter, 5)],
  ['changesOf', (filter) => repo.changesOf('a', filter, { detail: false, id: 1 }, 11)],
];

describe.each(PAGE_QUERIES)('the plan of %s', (_name, run) => {
  it.each(FILTERS)('reaches the changes through the action or the record, filtered by %j', async (filter) => {
    const plan = await planOf(() => run(filter));

    expect(plan.length).toBeGreaterThan(0);
    expect(plan.filter((line) => EVERY_CHANGE.some((walk) => walk.test(line)))).toEqual([]);
  });
});
