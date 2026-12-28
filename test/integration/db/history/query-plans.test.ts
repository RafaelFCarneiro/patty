import type { Client, InStatement } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { historyRepo, type HistoryRepo } from '../../../../src/diplomat/db/repos/history.js';
import type { Tx } from '../../../../src/diplomat/db/driver.js';
import * as records from '../../../../src/diplomat/db/history/records.js';
import * as schema from '../../../../src/diplomat/db/schema.js';
import { OWNER_USER_ID } from '../../../../src/models/auth/owner.js';
import type { HistoryFilter } from '../../../../src/models/history.js';
import { startHistoryHarness, type Harness } from './helpers.js';

/** The reading queries must not walk every change the person has: the history only grows. */

let h: Harness;
let ran: { sql: string; args: unknown[] }[] = [];
let repo: HistoryRepo;
let client: Client;
let logged: ReturnType<typeof drizzle<typeof schema>>;
// Made before the first query: the connection the plans are read on does not see what is written after it.
const made = { tag: '', category: '' };

beforeAll(async () => {
  h = await startHistoryHarness();
  made.tag = (await h.call('create_tag', { name: 'planned' })).id;
  made.category = (await h.call('create_category', { name: 'Planned' })).id;
  client = (h.ctx.db as unknown as { $client: Client }).$client;
  logged = drizzle(client, {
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

describe('the plan of a record’s members', () => {
  it.each([
    ['tag', () => records.tag, () => made.tag, 'transaction_tags_tag'],
    ['category', () => records.category, () => made.category, 'merchant_category_category'],
  ])('finds those of a %s through its index', async (_case, record, id, index) => {
    const plan = await planOf(() => record().read(logged as unknown as Tx, OWNER_USER_ID, id()));

    expect(plan.filter((line) => line.includes(index))).not.toEqual([]);
  });
});
