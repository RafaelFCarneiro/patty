import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { type Db, openDatabase } from '../../../src/diplomat/db/driver.js';
import { merchantsRepo, type MerchantsRepo } from '../../../src/diplomat/db/repos/merchants.js';
import { categories, merchantCategory, merchants, transactions } from '../../../src/diplomat/db/schema.js';
import { CategoryKind } from '../../../src/models/category.js';
import {
  ClassificationMethod,
  TransactionSource,
  TransactionStatus,
  TransactionType,
} from '../../../src/models/transaction.js';
import { OWNER_USER_ID } from '../../../src/models/auth/owner.js';
import { keyLockPathForTest } from '../../unit/fixtures/key-lock.js';

const TEST_KEY = 'e'.repeat(64);

let tmpDir: string;
let db: Db;
let repo: MerchantsRepo;

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-merchants-top-'));
  db = await openDatabase({
    KEY_LOCK_PATH: keyLockPathForTest(),
    DB_PATH: join(tmpDir, 'merchants-top.db'),
    PATTY_DB_KEY: TEST_KEY,
  });
  await bootstrap(db);
  repo = merchantsRepo(db, OWNER_USER_ID);
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

const insertMerchant = async (key: string): Promise<void> => {
  await db.insert(merchants).values({ key }).onConflictDoNothing();
};

const insertCategory = async (name: string): Promise<string> => {
  const id = randomUUID();
  await db
    .insert(categories)
    .values({ id, name, kind: CategoryKind.enum.expense, parentId: null, names: null, version: 0 });
  return id;
};

type TxOverrides = {
  merchantKey?: string | null;
  categoryId?: string | null;
  type?: (typeof TransactionType.options)[number];
  status?: (typeof TransactionStatus.options)[number];
};

/** Inserts a minimal effective/expense transaction row directly (raw drizzle) — test fixture
 *  setup only, never the code under test. Only the columns `merchants.top`'s query reads/filters
 *  on are meaningful here; the rest are structurally required NOT NULLs. */
const insertTx = async ({
  merchantKey = null,
  categoryId = null,
  type = TransactionType.enum.expense,
  status = TransactionStatus.enum.effective,
}: TxOverrides): Promise<void> => {
  await db.insert(transactions).values({
    userId: OWNER_USER_ID,
    id: randomUUID(),
    description: 'test transaction',
    amount: 10,
    type,
    status,
    date: '2026-01-01',
    currency: 'BRL',
    source: TransactionSource.enum.mcp,
    idempotencyKey: randomUUID(),
    classificationMethod: ClassificationMethod.enum.none,
    confidence: 0,
    categoryId,
    merchantKey,
    version: 0,
  });
};

describe('merchantsRepo.top', () => {
  it('orders merchants by transaction count descending', async () => {
    await insertMerchant('busy-merchant');
    await insertMerchant('quiet-merchant');
    for (let i = 0; i < 3; i += 1) await insertTx({ merchantKey: 'busy-merchant' });
    await insertTx({ merchantKey: 'quiet-merchant' });

    const rows = await repo.top(10);

    expect(rows.map((r) => [r.merchant, r.transactionCount])).toEqual([
      ['busy-merchant', 3],
      ['quiet-merchant', 1],
    ]);
  });

  it('resolves the dominant category by transaction frequency, not by any amount', async () => {
    await insertMerchant('mixed-merchant');
    const foodId = await insertCategory('Food');
    const transportId = await insertCategory('Transport');
    await insertTx({ merchantKey: 'mixed-merchant', categoryId: foodId });
    await insertTx({ merchantKey: 'mixed-merchant', categoryId: foodId });
    await insertTx({ merchantKey: 'mixed-merchant', categoryId: transportId });

    const rows = await repo.top(10);

    expect(rows).toEqual([
      { merchant: 'mixed-merchant', transactionCount: 3, categoryName: 'Food', categoryNames: null },
    ]);
  });

  it('resolves the dominant category among classified transactions, not outweighed by uncategorized ones', async () => {
    await insertMerchant('mostly-uncategorized-merchant');
    const foodId = await insertCategory('Food');
    await insertTx({ merchantKey: 'mostly-uncategorized-merchant', categoryId: foodId });
    await insertTx({ merchantKey: 'mostly-uncategorized-merchant', categoryId: foodId });
    for (let i = 0; i < 5; i += 1) {
      await insertTx({ merchantKey: 'mostly-uncategorized-merchant', categoryId: null });
    }

    const rows = await repo.top(10);

    expect(rows).toEqual([
      { merchant: 'mostly-uncategorized-merchant', transactionCount: 7, categoryName: 'Food', categoryNames: null },
    ]);
  });

  it('resolves categoryName/categoryNames to null when the merchant has no classified category', async () => {
    await insertMerchant('uncategorized-merchant');
    await insertTx({ merchantKey: 'uncategorized-merchant', categoryId: null });

    const rows = await repo.top(10);

    expect(rows).toEqual([
      { merchant: 'uncategorized-merchant', transactionCount: 1, categoryName: null, categoryNames: null },
    ]);
  });

  it('excludes pending transactions — only effective transactions count', async () => {
    await insertMerchant('pending-merchant');
    await insertTx({ merchantKey: 'pending-merchant', status: TransactionStatus.enum.effective });
    await insertTx({ merchantKey: 'pending-merchant', status: TransactionStatus.enum.pending });

    const rows = await repo.top(10);

    expect(rows).toEqual([
      { merchant: 'pending-merchant', transactionCount: 1, categoryName: null, categoryNames: null },
    ]);
  });

  it('excludes transfer transactions even when they carry a merchant key', async () => {
    await insertMerchant('transfer-merchant');
    await insertTx({ merchantKey: 'transfer-merchant', type: TransactionType.enum.expense });
    await insertTx({ merchantKey: 'transfer-merchant', type: TransactionType.enum.transfer });

    const rows = await repo.top(10);

    expect(rows).toEqual([
      { merchant: 'transfer-merchant', transactionCount: 1, categoryName: null, categoryNames: null },
    ]);
  });

  it('respects the limit, keeping only the most-transacted merchants', async () => {
    await insertMerchant('rank-1');
    await insertMerchant('rank-2');
    await insertMerchant('rank-3');
    for (let i = 0; i < 3; i += 1) await insertTx({ merchantKey: 'rank-1' });
    for (let i = 0; i < 2; i += 1) await insertTx({ merchantKey: 'rank-2' });
    await insertTx({ merchantKey: 'rank-3' });

    const rows = await repo.top(2);

    expect(rows.map((r) => r.merchant)).toEqual(['rank-1', 'rank-2']);
  });

  it('never counts a transaction with no merchant at all', async () => {
    await insertTx({ merchantKey: null });

    const rows = await repo.top(10);

    expect(rows).toEqual([]);
  });
});

describe('merchantsRepo.matchCandidates', () => {
  const insertEdge = async (merchantKey: string, categoryId: string, weight: number): Promise<void> => {
    await insertMerchant(merchantKey);
    await db
      .insert(merchantCategory)
      .values({ merchantKey, categoryId, weight, origin: ClassificationMethod.enum.history, userId: OWNER_USER_ID });
  };

  it('returns every matching edge as it is, unsummed, unlimited, and says which keys are brands', async () => {
    const category = await insertCategory('Unranked');
    const keys = ['zzq', 'zzq shop', 'shop', 'zzq shop br', 'br pedido'];
    for (const key of keys) await insertEdge(key, category, 3);
    await insertEdge('uber', category, 1);
    await insertEdge('shop', await insertCategory('Second'), 1);

    const rows = await repo.matchCandidates('zzq shop br pedido uber');

    const own = rows.filter((r) => r.categoryId === category);
    expect(own.map((r) => r.merchantKey).sort()).toEqual([...keys, 'uber'].sort());
    expect(rows.filter((r) => r.merchantKey === 'shop' && r.weight < 3)).toHaveLength(1);
    expect(own.filter((r) => r.isBrand).map((r) => r.merchantKey)).toEqual(['uber']);
  });

  it('keeps a built-in edge and the user’s own for one key and category apart', async () => {
    const category = await insertCategory('Both');
    await insertEdge('zzq pair', category, 2);
    await db
      .insert(merchantCategory)
      .values({ merchantKey: 'zzq pair', categoryId: category, weight: 3, origin: ClassificationMethod.enum.rule });

    const rows = await repo.matchCandidates('zzq pair');

    expect(rows.map(({ weight, origin }) => ({ weight, origin })).sort((a, b) => a.weight - b.weight)).toEqual([
      { weight: 2, origin: ClassificationMethod.enum.history },
      { weight: 3, origin: ClassificationMethod.enum.rule },
    ]);
  });

  it('matches whole words only', async () => {
    await insertEdge('zzq', await insertCategory('Other'), 3);

    expect(await repo.matchCandidates('unrelated trip')).toEqual([]);
    expect(await repo.matchCandidates('zzqx xzzq')).toEqual([]);
  });
});
