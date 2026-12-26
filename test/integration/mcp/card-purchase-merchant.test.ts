import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sql } from 'drizzle-orm';
import * as R from 'remeda';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { SKIPPED_MESSAGE } from '../../../src/diplomat/db/merchant-repair.js';
import { GateKind } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { toIsoDate } from '../../../src/logic/period.js';
import { OWNER_PRINCIPAL, type Principal } from '../../../src/models/auth/principal.js';
import { UserRole } from '../../../src/models/auth/owner.js';
import { updateCardTransaction } from '../../../src/controllers/credit-card/transaction.js';
import type { Deps } from '../../../src/controllers/deps.js';
import {
  ClassificationMethod,
  MovementType,
  TRANSACTION_ENTITY_TAG,
  TransactionType,
} from '../../../src/models/transaction.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';

const SECOND_USER_ID = 'second-user';
const CARD = 'Merchant Card';
const TODAY = toIsoDate(new Date());
const REFUSAL = 'refused by the test';
const MORE_THAN_ONE_STATEMENT_BINDS = 33_000;

type Row = {
  id: string;
  merchant_key: string | null;
  version: number;
  category_id: string | null;
  idempotency_key: string;
};

let tmpDir: string;
let app: AppContext;
let owner: Client;
let second: Client;
const closers: Array<() => Promise<void>> = [];

const clientOf = async (principal: Principal): Promise<Client> => {
  const gate = async () => ({ kind: GateKind.enum.granted, principal });
  const { client, close } = await connectInProcess(buildMcpServer(app.runtime, app.version, { gate }));
  closers.push(close);
  return client;
};

const call = async (client: Client, name: string, args: Record<string, unknown>): Promise<any> => {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content as Array<{ text: string }>;
  expect(result.isError, first?.text).toBeFalsy();
  return JSON.parse(first!.text);
};

const createCard = (client: Client) =>
  call(client, 'create_credit_card', { name: CARD, closingDay: 28, dueDay: 5, currency: 'BRL' });

const purchase = (client: Client, description: string, extra: Record<string, unknown> = {}) =>
  call(client, 'add_card_purchase', {
    description,
    amount: 10,
    type: MovementType.enum.expense,
    card: CARD,
    date: TODAY,
    ...extra,
  });

const rowOf = async (id: string): Promise<Row> =>
  (await app.db.get<Row>(
    sql`SELECT id, merchant_key, version, category_id, idempotency_key FROM transactions WHERE id = ${id}`,
  ))!;

const forgetMerchant = (id: string) => app.db.run(sql`UPDATE transactions SET merchant_key = NULL WHERE id = ${id}`);

const restart = async (): Promise<void> => (await bootstrap(app.db))._unsafeUnwrap();

const learnedEdges = () =>
  app.db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM merchant_category`).then(([row]) => row!.n);

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-card-merchant-'));
  app = await buildApp({ dbPath: join(tmpDir, 'card-merchant.db') });
  await app.db.run(
    sql`INSERT INTO users (id, username, role, created_at) VALUES (${SECOND_USER_ID}, 'second', ${UserRole.enum.member}, ${new Date().toISOString()})`,
  );
  owner = await clientOf(OWNER_PRINCIPAL);
  second = await clientOf({ ...OWNER_PRINCIPAL, userId: SECOND_USER_ID });
  await createCard(owner);
  await createCard(second);
});

afterAll(async () => {
  await Promise.all(closers.map((close) => close()));
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('card purchases keep their merchant', () => {
  it('stores the merchant of a purchase that matches nothing, or has a category the person chose', async () => {
    const unmatched = await purchase(owner, 'Zorblat Qwerty');
    const chosen = await purchase(owner, 'Quixel Studio', { category: 'Food' });

    expect((await rowOf(unmatched.transaction.id)).merchant_key).toBe('zorblat qwerty');
    expect((await rowOf(chosen.transaction.id)).merchant_key).toBe('quixel studio');
  });

  it('learns from a corrected category and classifies the next purchase there', async () => {
    const first = await purchase(owner, 'Vantor Garage');
    await call(owner, 'update_card_transaction', { id: first.transaction.id, category: 'Transport' });

    const next = await purchase(owner, 'Vantor Garage', { amount: 25 });

    expect((await rowOf(next.transaction.id)).category_id).toBe((await rowOf(first.transaction.id)).category_id);
    expect(next.classification.method).toBe(ClassificationMethod.enum.history);
  });

  it('offers installments as a recurring candidate marked as a card charge', async () => {
    const daysAgo = (days: number) => toIsoDate(new Date(Date.now() - days * 86_400_000));
    for (const [index, days] of [60, 30, 0].entries()) {
      await purchase(owner, `Sable Studio 0${index + 1}/03`, { date: daysAgo(days), category: 'Food' });
    }

    const { candidates } = await call(owner, 'find_correlations', { analysis: 'recurring_candidates' });

    expect(candidates).toContainEqual(expect.objectContaining({ merchant: 'sable studio', chargedToCard: true }));
  });

  it('gives two installments one merchant', async () => {
    const one = await purchase(owner, 'Morrow Furniture 01/06');
    const two = await purchase(owner, 'Morrow Furniture 02/06');

    expect((await rowOf(one.transaction.id)).merchant_key).toBe('morrow furniture');
    expect((await rowOf(two.transaction.id)).merchant_key).toBe('morrow furniture');
  });
});

describe('startup repair of card purchases without a merchant', () => {
  it('repairs every user, once, and teaches nothing', async () => {
    const mine = (await purchase(owner, 'Olden Pharmacy')).transaction.id;
    const theirs = (await purchase(second, 'Tindle Books')).transaction.id;
    await forgetMerchant(mine);
    await forgetMerchant(theirs);
    const before = await rowOf(mine);
    const edges = await learnedEdges();

    await restart();

    const repaired = await rowOf(mine);
    expect(repaired).toEqual({ ...before, merchant_key: 'olden pharmacy', version: before.version + 1 });
    expect((await rowOf(theirs)).merchant_key).toBe('tindle books');
    expect(await learnedEdges()).toBe(edges);

    await restart();
    expect(await rowOf(mine)).toEqual(repaired);
  });

  it('tells a running server which users changed, and nothing when there is nothing to repair', async () => {
    const id = (await purchase(owner, 'Cobalt Optics')).transaction.id;
    await forgetMerchant(id);
    const lastId = async () =>
      (await app.db.get<{ id: number }>(sql`SELECT MAX(id) AS id FROM change_events`))?.id ?? 0;
    const announced = (after: number) =>
      app.db.all(sql`SELECT user_id, entities FROM change_events WHERE id > ${after}`);
    const before = await lastId();

    await restart();

    expect(await announced(before)).toEqual([
      { user_id: OWNER_PRINCIPAL.userId, entities: JSON.stringify([TRANSACTION_ENTITY_TAG]) },
    ]);
    const settled = await lastId();
    await restart();
    expect(await announced(settled)).toEqual([]);
  });

  it('repairs more distinct merchants than one statement can bind', async () => {
    const one = (await purchase(owner, 'Seed Row')).transaction.id;
    const distinct = MORE_THAN_ONE_STATEMENT_BINDS;
    const letters = (n: number) => [...n.toString(26)].map((c) => String.fromCharCode(97 + parseInt(c, 26))).join('');
    await app.db.run(sql`
      WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${distinct - 1})
      INSERT INTO transactions (id, description, amount, type, status, date, currency, source, idempotency_key,
        classification_method, confidence, credit_card_id, user_id)
      SELECT 'bulk-' || i, 'bulk', amount, type, status, date, currency, source, 'bulk-' || i,
        classification_method, confidence, credit_card_id, user_id
      FROM n, transactions WHERE transactions.id = ${one}`);
    const named = Array.from({ length: distinct }, (_, i) => sql`(${`bulk-${i}`}, ${`bulk ${letters(i)}`})`);
    await app.db.run(sql`CREATE TEMP TABLE names (id TEXT PRIMARY KEY, description TEXT)`);
    for (const chunk of R.chunk(named, 1000))
      await app.db.run(sql`INSERT INTO names VALUES ${sql.join(chunk, sql`, `)}`);
    await app.db.run(
      sql`UPDATE transactions SET description = names.description FROM names WHERE transactions.id = names.id`,
    );

    await restart();

    const left = await app.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM transactions WHERE id LIKE 'bulk-%' AND merchant_key IS NULL`,
    );
    expect(left?.n).toBe(0);
    await app.db.run(sql`DELETE FROM transactions WHERE id LIKE 'bulk-%'`);
  });

  it('repairs more rows of one merchant than one statement can bind', async () => {
    const one = (await purchase(owner, 'Repeat Row')).transaction.id;
    await app.db.run(sql`
      WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${MORE_THAN_ONE_STATEMENT_BINDS - 1})
      INSERT INTO transactions (id, description, amount, type, status, date, currency, source, idempotency_key,
        classification_method, confidence, credit_card_id, user_id)
      SELECT 'repeat-' || i, description, amount, type, status, date, currency, source, 'repeat-' || i,
        classification_method, confidence, credit_card_id, user_id
      FROM n, transactions WHERE transactions.id = ${one}`);

    await restart();

    const left = await app.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM transactions WHERE id LIKE 'repeat-%' AND merchant_key IS NULL`,
    );
    expect(left?.n).toBe(0);
    await app.db.run(sql`DELETE FROM transactions WHERE id LIKE 'repeat-%'`);
  });

  it('starts when the repair fails, changes nothing, logs no merchant, and repairs at the next start', async () => {
    const mine = (await purchase(owner, 'Vellum Stationers')).transaction.id;
    const theirs = (await purchase(second, 'Kestrel Outfitters')).transaction.id;
    await forgetMerchant(mine);
    await forgetMerchant(theirs);
    const before = await Promise.all([mine, theirs].map(rowOf));
    const lastEvent = () => app.db.get<{ id: number }>(sql`SELECT MAX(id) AS id FROM change_events`);
    const events = await lastEvent();
    await app.db.run(
      sql.raw(`CREATE TRIGGER refuse_repair BEFORE UPDATE ON transactions WHEN old.id = '${theirs}'
        BEGIN SELECT RAISE(ABORT, '${REFUSAL}'); END`),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await restart();

      expect(await Promise.all([mine, theirs].map(rowOf))).toEqual(before);
      expect(await lastEvent()).toEqual(events);
      const logged = warn.mock.calls.flat().filter((line) => String(line).startsWith(SKIPPED_MESSAGE));
      expect(logged).toEqual([expect.stringContaining(REFUSAL)]);
      expect(String(warn.mock.calls.flat())).not.toMatch(/vellum|kestrel/i);
    } finally {
      warn.mockRestore();
      await app.db.run(sql`DROP TRIGGER refuse_repair`);
    }
    await restart();

    expect((await rowOf(mine)).merchant_key).toBe('vellum stationers');
    expect((await rowOf(theirs)).merchant_key).toBe('kestrel outfitters');
  });

  it('leaves transfers, empty keys and rows with a merchant as they are', async () => {
    const empty = (await purchase(owner, '*** 123')).transaction.id;
    const kept = (await purchase(owner, 'Harbor Cafe')).transaction.id;
    const transfer = (await purchase(owner, 'Ledger Move')).transaction.id;
    await app.db.run(
      sql`UPDATE transactions SET merchant_key = NULL, type = ${TransactionType.enum.transfer} WHERE id = ${transfer}`,
    );
    const before = await Promise.all([empty, kept, transfer].map(rowOf));

    await restart();

    expect(await Promise.all([empty, kept, transfer].map(rowOf))).toEqual(before);
    expect(before.map((row) => row.merchant_key)).toEqual([null, 'harbor cafe', null]);
  });

  it('names an account movement without a merchant from its description', async () => {
    await call(owner, 'create_account', { name: 'Merchant Wallet', type: 'wallet', currency: 'BRL' });
    const movement = await call(owner, 'add_account_expense', {
      account: 'Merchant Wallet',
      description: 'Corner Stall',
      amount: 5,
      date: TODAY,
    });
    await forgetMerchant(movement.transaction.id);
    const before = await rowOf(movement.transaction.id);

    await restart();

    expect(await rowOf(movement.transaction.id)).toEqual({
      ...before,
      merchant_key: 'corner stall',
      version: before.version + 1,
    });
  });

  it('makes an edit in flight conflict and retry, keeping both the edit and the repaired merchant', async () => {
    const id = (await purchase(owner, 'Juniper Florist')).transaction.id;
    await forgetMerchant(id);
    const scoped = app.scopedAs(OWNER_PRINCIPAL);
    let reads = 0;
    const racing: Deps = {
      ...scoped.deps,
      transactions: {
        ...scoped.deps.transactions,
        getById: async (wanted) => {
          const found = await scoped.deps.transactions.getById(wanted);
          reads += 1;
          if (reads === 1) await restart();
          return found;
        },
      },
    };

    (await scoped.runEffects(() => updateCardTransaction(racing, { id, note: 'flowers' })))._unsafeUnwrap();

    const stored = await app.db.get<{ note: string }>(sql`SELECT note FROM transactions WHERE id = ${id}`);
    expect(reads).toBe(2);
    expect(stored?.note).toBe('flowers');
    expect((await rowOf(id)).merchant_key).toBe('juniper florist');
  });

  it('creates no duplicate when the same statement is imported after the repair', async () => {
    const statement = {
      card: CARD,
      items: [{ description: 'Pinewood Market', amount: 42, type: MovementType.enum.expense, date: TODAY }],
    };
    const imported = await call(owner, 'import_card_statement', statement);
    const id = imported.items[0].transaction.id;
    await forgetMerchant(id);
    await restart();

    const again = await call(owner, 'import_card_statement', statement);

    expect(again.items.map((r: { status: string }) => r.status)).toEqual(['duplicate']);
    expect((await rowOf(id)).merchant_key).toBe('pinewood market');
  });
});
