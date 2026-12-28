import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../../../src/diplomat/db/bootstrap.js';
import { openSibling, closeDatabase, NEVER_BLOCK_IN_SQLITE_MS } from '../../../src/diplomat/db/driver.js';
import { repairMerchants, SKIPPED_MESSAGE } from '../../../src/diplomat/db/merchant-repair.js';
import { GateKind } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import * as idempotency from '../../../src/logic/idempotency.js';
import { toIsoDate } from '../../../src/logic/period.js';
import { DAY_MS } from '../../../src/models/auth/time.js';
import { UserRole } from '../../../src/models/auth/owner.js';
import { OWNER_PRINCIPAL, type Principal } from '../../../src/models/auth/principal.js';
import { AccountType } from '../../../src/models/account.js';
import { RECURRING_ENTITY_TAG, RecurringPeriod } from '../../../src/models/recurring.js';
import {
  ClassificationMethod,
  MovementType,
  TRANSACTION_ENTITY_TAG,
  TransactionType,
} from '../../../src/models/transaction.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';

const SECOND_USER_ID = 'second-user';
const CARD = 'Matching Card';
const ACCOUNT = 'Matching Wallet';
const TODAY = toIsoDate(new Date());
const daysAgo = (days: number) => toIsoDate(new Date(Date.now() - days * DAY_MS));
const REFUSAL = 'refused by the test';

type Stored = { merchant_key: string | null; version: number; category_id: string | null };
type Table = 'transactions' | 'recurring_rules';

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

const movement = (description: string, extra: Record<string, unknown>) => ({
  description,
  amount: 10,
  date: TODAY,
  ...extra,
});

const purchase = (client: Client, description: string, extra: Record<string, unknown> = {}) =>
  call(client, 'add_card_purchase', movement(description, { type: MovementType.enum.expense, card: CARD, ...extra }));

const expense = (client: Client, description: string, extra: Record<string, unknown> = {}) =>
  call(client, 'add_account_expense', movement(description, { account: ACCOUNT, ...extra }));

const recurring = async (client: Client, description: string, extra: Record<string, unknown> = {}): Promise<string> =>
  (
    await call(client, 'create_recurring', {
      description,
      amount: 10,
      type: MovementType.enum.expense,
      period: RecurringPeriod.enum.monthly,
      startDate: TODAY,
      ...extra,
    })
  ).id;

const storedIn = async (table: Table, id: string): Promise<Stored> =>
  (await app.db.get<Stored>(
    sql`SELECT merchant_key, version, category_id FROM ${sql.identifier(table)} WHERE id = ${id}`,
  ))!;

const merchantOf = async (result: { transaction: { id: string } }): Promise<string | null> =>
  (await storedIn('transactions', result.transaction.id)).merchant_key;

const rename = (table: Table, id: string, merchantKey: string | null) =>
  app.db.run(sql`UPDATE ${sql.identifier(table)} SET merchant_key = ${merchantKey} WHERE id = ${id}`);

const rememberMerchant = (key: string) => app.db.run(sql`INSERT OR IGNORE INTO merchants (key) VALUES (${key})`);

const restart = async (): Promise<void> => (await bootstrap(app.db))._unsafeUnwrap();

const lastEventId = async (): Promise<number> =>
  (await app.db.get<{ id: number | null }>(sql`SELECT MAX(id) AS id FROM change_events`))?.id ?? 0;

const learned = () =>
  app.db.all(sql`SELECT * FROM merchant_category ORDER BY user_id, merchant_key, category_id, origin`);

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-merchant-matching-'));
  app = await buildApp({ dbPath: join(tmpDir, 'matching.db') });
  await app.db.run(
    sql`INSERT INTO users (id, username, role, created_at) VALUES (${SECOND_USER_ID}, 'second', ${UserRole.enum.member}, ${new Date().toISOString()})`,
  );
  owner = await clientOf(OWNER_PRINCIPAL);
  second = await clientOf({ ...OWNER_PRINCIPAL, userId: SECOND_USER_ID });
  for (const client of [owner, second]) {
    await call(client, 'create_credit_card', { name: CARD, closingDay: 28, dueDay: 5, currency: 'BRL' });
    await call(client, 'create_account', { name: ACCOUNT, type: AccountType.enum.wallet, currency: 'BRL' });
  }
});

afterAll(async () => {
  await Promise.all(closers.map((close) => close()));
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('merchant rules match whole words', () => {
  it.each(['CURSOR AI', 'RENTAL CARS', 'JAGUAR PARTS', 'METROPOLITAN MUSEUM', 'MEDICINE SHOP'])(
    'leaves %s unclassified',
    async (description) => {
      const { classification } = await purchase(owner, description);

      expect(classification.method).toBe(ClassificationMethod.enum.none);
    },
  );

  it.each([
    ['MERCADOLIVRE*3PRODUTOS', 'Shopping', 'mercadolivre'],
    ['UBER EATS', 'Food', 'uber eats'],
    ['SUPERMERCADOS BH', 'Food', 'supermercados bh'],
    ['HIPERMERCADO NORTE', 'Food', 'hipermercado norte'],
    ['MINIMERCADO CENTRAL', 'Food', 'minimercado central'],
    ['RESTAURANTES SABOR', 'Food', 'restaurantes sabor'],
    ['AUTOPOSTO SERRA', 'Transport', 'autoposto serra'],
    ['FARMACIAS POPULAR', 'Health', 'farmacias popular'],
    ['DROGARIAS CENTRAL', 'Health', 'drogarias central'],
    ['TELEFONICA BRASIL', 'Utilities', 'telefonica brasil'],
    ['ELECTRICITY CO', 'Utilities', 'electricity co'],
    ['ENERGIAS DO SUL', 'Utilities', 'energias do sul'],
    ['HOTEIS COSTA', 'Travel', 'hoteis costa'],
    ['AMAZONPRIME BR', 'Subscriptions', 'amazonprime'],
    ['DISNEYPLUS MENSAL', 'Subscriptions', 'disneyplus'],
    ['CINEMARK CENTER', 'Leisure', 'cinemark'],
    ['CINEPOLIS SUL', 'Leisure', 'cinepolis'],
  ])('classifies %s as %s, under %s', async (description, category, merchant) => {
    const bought = await purchase(owner, description);

    expect(bought.classification.categoryName).toBe(category);
    expect(await merchantOf(bought)).toBe(merchant);
  });
});

describe('one correction teaches a shop', () => {
  it.each([
    ['a card', purchase, 'update_card_transaction', () => owner],
    ['an account', expense, 'update_account_transaction', () => second],
  ])('covers that shop alone on %s, over the built-in word', async (_, add, update, user) => {
    const client = user();
    const first = await add(client, 'Padaria Sol');
    await call(client, update, { id: first.transaction.id, category: 'Transport' });

    const same = await add(client, 'Padaria Sol', { amount: 11 });
    const longer = await add(client, 'Padaria Sol SP');
    const other = await add(client, 'Padaria Lua');

    expect(same.classification).toMatchObject({
      categoryName: 'Transport',
      method: ClassificationMethod.enum.history,
    });
    expect(longer.classification.categoryName).toBe('Transport');
    expect(other.classification.categoryName).toBe('Food');
  });

  it('covers a shop whose name starts like a bank prefix', async () => {
    const first = await purchase(owner, 'Pagoda Norte');
    await call(owner, 'update_card_transaction', { id: first.transaction.id, category: 'Travel' });

    const again = await purchase(owner, 'Pagoda Norte', { amount: 11 });

    expect(again.classification).toMatchObject({ categoryName: 'Travel', method: ClassificationMethod.enum.history });
  });

  it('covers every ride of a brand, but not a longer brand', async () => {
    const first = await purchase(owner, 'Uber Trip');
    await call(owner, 'update_card_transaction', { id: first.transaction.id, category: 'Leisure' });

    const ride = await purchase(owner, 'Uber *Ride');
    const meal = await purchase(owner, 'Uber Eats', { amount: 12 });

    expect(ride.classification.categoryName).toBe('Leisure');
    expect(meal.classification.categoryName).toBe('Food');
  });

  it('needs one correction of a brand also taught under its old longer name', async () => {
    const first = await purchase(owner, 'Lyft Ride');
    await rememberMerchant('lyft ride');
    await rename('transactions', first.transaction.id, 'lyft ride');
    await call(owner, 'update_card_transaction', { id: first.transaction.id, category: 'Leisure' });
    const next = await purchase(owner, 'Lyft Ride', { amount: 11 });
    await call(owner, 'update_card_transaction', { id: next.transaction.id, category: 'Health' });

    const later = await purchase(owner, 'Lyft Ride', { amount: 12 });

    expect(next.classification.categoryName).toBe('Leisure');
    expect(later.classification.categoryName).toBe('Health');
  });

  it('keeps a one-word name to its shop, and marks a longer one for review', async () => {
    const first = await purchase(owner, 'LOJA 123');
    await call(owner, 'update_card_transaction', { id: first.transaction.id, category: 'Food' });

    const imported = await call(owner, 'import_card_statement', {
      card: CARD,
      items: [movement('LOJA DE DEPARTAMENTO XYZ', { type: MovementType.enum.expense })],
    });

    expect(imported.items[0].status).toBe('needs_review');
  });
});

describe('a category of the other kind', () => {
  it('learned from an income leaves an expense to the built-in rule', async () => {
    const earn = (amount: number) =>
      call(owner, 'add_account_income', movement('CABIFY DRIVER PAYOUT', { account: ACCOUNT, amount }));
    const first = await earn(10);
    await call(owner, 'update_account_transaction', { id: first.transaction.id, category: 'Salary' });

    const imported = await call(owner, 'import_account_statement', {
      account: ACCOUNT,
      items: [movement('CABIFY TRIP', { type: MovementType.enum.expense })],
    });
    const next = await earn(11);

    expect(imported.items[0].classification.categoryName).toBe('Transport');
    expect(next.classification.categoryName).toBe('Salary');
  });

  it('keeps the shop’s category on a card refund, built in or taught', async () => {
    const refund = (description: string) => purchase(owner, description, { type: MovementType.enum.income, amount: 4 });
    const bought = await purchase(owner, 'Quitanda Aurora');
    await call(owner, 'update_card_transaction', { id: bought.transaction.id, category: 'Leisure' });

    const builtIn = await refund('IFOOD ESTORNO');
    const taught = await refund('Quitanda Aurora');

    expect(builtIn.classification.categoryName).toBe('Food');
    expect(taught.classification.categoryName).toBe('Leisure');
  });

  it('gives a card refund the category taught most often, even one for expenses only', async () => {
    for (const [index, category] of ['Leisure', 'Leisure', 'Other'].entries()) {
      const bought = await purchase(owner, 'Armazem Boreal', { category: 'Food', amount: 10 + index });
      expect(bought.created).toBe(true);
      await call(owner, 'update_card_transaction', { id: bought.transaction.id, category });
    }

    const refund = await purchase(owner, 'Armazem Boreal', { type: MovementType.enum.income, amount: 4 });

    expect(refund.classification.categoryName).toBe('Leisure');
  });
});

describe('a shop keeps one merchant', () => {
  it.each([
    ['Padaria Estrela', 'padaria estrela'],
    ['Uber Moto', 'uber'],
  ])('names %s the same whether its category was guessed or chosen', async (description, merchant) => {
    const guessed = await purchase(owner, description);
    const chosen = await purchase(owner, description, { amount: 13, category: 'Leisure' });

    expect([await merchantOf(guessed), await merchantOf(chosen)]).toEqual([merchant, merchant]);
  });

  it('gives a recurring rule and its purchases one merchant, also after the repair', async () => {
    const rule = await recurring(owner, 'Padaria Rua');
    const ids: string[] = [];
    for (const days of [60, 30, 0]) {
      ids.push((await purchase(owner, 'Padaria Rua', { date: daysAgo(days), category: 'Food' })).transaction.id);
    }
    const candidates = async () =>
      (await call(owner, 'find_correlations', { analysis: 'recurring_candidates' })).candidates.map(
        (candidate: { merchant: string }) => candidate.merchant,
      );

    expect((await storedIn('recurring_rules', rule)).merchant_key).toBe('padaria rua');
    expect(await candidates()).not.toContain('padaria rua');

    await rememberMerchant('padaria');
    await rename('recurring_rules', rule, 'padaria');
    await restart();

    expect((await storedIn('recurring_rules', rule)).merchant_key).toBe('padaria rua');
    expect((await storedIn('transactions', ids[0]!)).merchant_key).toBe('padaria rua');
    expect(await candidates()).not.toContain('padaria rua');
  });
});

describe('a recurring candidate turned into a rule', () => {
  it('keeps the merchant of its purchases, on the next occurrence too', async () => {
    for (const days of [60, 30, 0]) {
      await expense(owner, 'PAG-Mercearia Jacaranda', { date: daysAgo(days), category: 'Food' });
    }
    const candidates = async (): Promise<string[]> =>
      (await call(owner, 'find_correlations', { analysis: 'recurring_candidates' })).candidates.map(
        (candidate: { merchant: string }) => candidate.merchant,
      );
    const merchant = 'mercearia jacaranda';
    expect(await candidates()).toContain(merchant);

    const ruleName = 'Jacaranda every month';
    const rule = await recurring(owner, ruleName, { merchant });
    const { applied } = await call(owner, 'apply_due_recurring', {});

    const occurrence = applied.find((item: { rule: string }) => item.rule === ruleName);
    expect([(await storedIn('recurring_rules', rule)).merchant_key, await merchantOf(occurrence)]).toEqual([
      merchant,
      merchant,
    ]);
    expect(await candidates()).not.toContain(merchant);
  });
});

type Case = { table: Table; id: string; before: string | null; after: string | null };

const seedSavedRows = async (client: Client): Promise<Case[]> => {
  const idOf = async (result: Promise<{ transaction: { id: string } }>) => (await result).transaction.id;
  const onCard = async (description: string, before: string | null, after: string | null): Promise<Case> => ({
    table: 'transactions',
    id: await idOf(purchase(client, description)),
    before,
    after,
  });
  const onAccount = async (description: string, before: string | null, after: string | null): Promise<Case> => ({
    table: 'transactions',
    id: await idOf(expense(client, description)),
    before,
    after,
  });
  const onRule = async (description: string, before: string | null, after: string | null): Promise<Case> => ({
    table: 'recurring_rules',
    id: await recurring(client, description),
    before,
    after,
  });
  const onIncome = async (description: string, before: string | null, after: string | null): Promise<Case> => ({
    table: 'transactions',
    id: await idOf(call(client, 'add_account_income', movement(description, { account: ACCOUNT }))),
    before,
    after,
  });
  const cases = [
    await onCard('Pague Menos', 'ue menos', 'pague menos'),
    await onCard('Loja Azul Parcela 2/5', 'loja azul parcela', 'loja azul'),
    await onCard('PAG LOJA VERDE', 'loja verde', 'loja verde'),
    await onAccount('Pague Menos', 'ue menos', 'pague menos'),
    await onAccount('Loja Azul Parcela 2/5', 'loja azul parcela', 'loja azul'),
    await onAccount('Pague Menos Centro', null, 'pague menos centro'),
    await onAccount('Loja Verde Parcela 3/5', null, 'loja verde'),
    await onIncome('Freelance Payout', null, 'freelance payout'),
    await onRule('Pague Menos', 'ue menos', 'pague menos'),
    await onRule('Loja Azul Parcela 2/5', 'loja azul parcela', 'loja azul'),
    await onRule('Pague Menos Mensal', null, 'pague menos mensal'),
    await onRule('Loja Azul Parc 4/5', null, 'loja azul'),
    await onCard('Padaria Norte', 'padaria', 'padaria norte'),
    await onCard('Medicine Store', 'cine', 'medicine store'),
    await onCard('Mercadolivre Loja', 'mercado', 'mercadolivre'),
    await onCard('Padaria Amazonas', 'amazon', 'padaria amazonas'),
    await onCard('Netflix.com', null, 'netflix'),
    await onAccount('Uber Viagem', 'uber viagem', 'uber'),
    await onAccount('Padaria Leste', 'padaria', 'padaria leste'),
    await onRule('Padaria Oeste', 'padaria', 'padaria oeste'),
    await onRule('Spotify Family', 'spotify family', 'spotify'),
    await onAccount('Corner Stall', null, 'corner stall'),
    await onCard('Padaria Lua Centro', 'padaria lua', 'padaria lua'),
    await onCard('Quixel Studio', 'zorblat', 'zorblat'),
    await onRule('Aluguel', 'landlord llc', 'landlord llc'),
    await onRule('Gym Fee', null, 'gym fee'),
    await onAccount('Pague Menos Sul', 'corner shop', 'corner shop'),
    await onCard('PAG*123', null, null),
    await onAccount('PIX 123', null, null),
    await onRule('TEF 99', null, null),
    await onCard('CRD', 'crd', 'crd'),
    await onAccount('PIX', 'pix', 'pix'),
    await onRule('PIX 456', 'pix', 'pix'),
  ];
  const transfer = await onCard('Padaria Ledger', 'padaria', 'padaria');
  await app.db.run(sql`UPDATE transactions SET type = ${TransactionType.enum.transfer} WHERE id = ${transfer.id}`);
  const all = [...cases, transfer];
  expect(new Set(all.map(({ table, id }) => `${table}:${id}`)).size).toBe(all.length);
  for (const { table, id, before } of all) {
    if (before) await rememberMerchant(before);
    await rename(table, id, before);
  }
  return all;
};

const readAll = (cases: readonly Case[]) => Promise.all(cases.map(({ table, id }) => storedIn(table, id)));

const repaired = (cases: readonly Case[], before: readonly Stored[]): Stored[] =>
  cases.map((c, i) => ({
    ...before[i]!,
    merchant_key: c.after,
    version: before[i]!.version + (c.after === c.before ? 0 : 1),
  }));

const categoryTotals = () =>
  Promise.all(
    [owner, second].map((client) =>
      call(client, 'aggregate_spending', {
        groupBy: 'category',
        month: Number(TODAY.slice(5, 7)),
        year: Number(TODAY.slice(0, 4)),
      }),
    ),
  );

describe('a new movement or rule', () => {
  it.each([
    ['Pague Menos', 'pague menos', 101],
    ['PAG*Loja Azul', 'loja azul', 102],
    ['PAG LOJA AZUL', 'loja azul', 103],
    ['Loja Azul Parcela 2/5', 'loja azul', 104],
    ['Parcela Certa', 'parcela certa', 105],
    ['PIX 123', null, 106],
    ['PAG', null, 107],
  ])('names %s as %s on a card, an account and a rule', async (description, name, amount) => {
    const bought = await purchase(owner, description, { amount });
    const paid = await expense(owner, description, { amount });
    const rule = await recurring(owner, description);

    expect([bought.created, paid.created]).toEqual([true, true]);
    expect([
      await merchantOf(bought),
      await merchantOf(paid),
      (await storedIn('recurring_rules', rule)).merchant_key,
    ]).toEqual([name, name, name]);
  });
});

type ImportedRow = {
  idempotency_key: string;
  source_id: string;
  bill_period: string | null;
  type: string;
  currency: string;
  date: string;
  amount: number;
};

const writeAsBefore = async (id: string, oldText: string): Promise<void> => {
  const row = (await app.db.get<ImportedRow>(
    sql`SELECT t.idempotency_key, COALESCE(t.credit_card_id, t.from_account_id) AS source_id,
      b.month || '-' || b.year AS bill_period, t.type, t.currency, t.date, t.amount
      FROM transactions t LEFT JOIN bills b ON b.id = t.bill_id WHERE t.id = ${id}`,
  ))!;
  const key = idempotency.keyOf([
    row.source_id,
    null,
    row.bill_period,
    row.type,
    row.currency,
    row.date,
    oldText,
    row.amount.toFixed(2),
    null,
  ]);
  await rememberMerchant(oldText);
  await app.db.run(sql`UPDATE transactions SET merchant_key = ${oldText}, idempotency_key = ${key} WHERE id = ${id}`);
};

const countTransactions = async (): Promise<number> =>
  (await app.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM transactions`))!.n;

describe('a statement imported before the names were repaired', () => {
  const lines = [
    { description: 'Pague Menos', date: TODAY, oldText: 'ue menos', name: 'pague menos' },
    { description: 'Loja Azul Parcela 2/5', date: daysAgo(31), oldText: 'loja azul parcela', name: 'loja azul' },
    { description: 'Loja Azul Parcela 3/5', date: TODAY, oldText: 'loja azul parcela', name: 'loja azul' },
  ];

  it.each([
    ['a card', 'import_card_statement', { card: CARD }],
    ['an account', 'import_account_statement', { account: ACCOUNT }],
  ])('is all duplicates when imported again on %s', async (_, tool, funding) => {
    const statement = {
      ...funding,
      items: lines.map(({ description, date }) => ({ description, date, amount: 42, type: MovementType.enum.expense })),
    };
    const imported = await call(owner, tool, statement);
    const ids: string[] = imported.items.map((item: { transaction: { id: string } }) => item.transaction.id);
    expect(new Set(ids).size).toBe(lines.length);
    for (const [index, id] of ids.entries()) await writeAsBefore(id, lines[index]!.oldText);
    await restart();
    const count = await countTransactions();

    const again = await call(owner, tool, statement);

    expect(again.items.map((item: { status: string }) => item.status)).toEqual(lines.map(() => 'duplicate'));
    expect(await countTransactions()).toBe(count);
    const names = await Promise.all(ids.map(async (id) => (await storedIn('transactions', id)).merchant_key));
    expect(names).toEqual(lines.map(({ name }) => name));
  });
});

describe('startup repair of merchant names', () => {
  it('gives the next occurrence of a filled rule its merchant', async () => {
    const description = 'Pague Menos Assinatura';
    const rule = await recurring(owner, description);
    await rename('recurring_rules', rule, null);
    await restart();

    const { applied } = await call(owner, 'apply_due_recurring', {});

    const occurrence = applied.find((item: { rule: string }) => item.rule === description);
    expect(await merchantOf(occurrence)).toBe('pague menos assinatura');
  });

  it('renames what PATTY named itself, for every user, once, and nothing else', async () => {
    const cases = [...(await seedSavedRows(owner)), ...(await seedSavedRows(second))];
    const taught = await purchase(owner, 'Quixel Atelier');
    await call(owner, 'update_card_transaction', { id: taught.transaction.id, category: 'Travel' });
    const correction = expect.objectContaining({
      merchant_key: 'quixel atelier',
      origin: ClassificationMethod.enum.history,
    });
    const before = await readAll(cases);
    const edges = await learned();
    expect(edges).toContainEqual(correction);
    const totals = await categoryTotals();
    const mark = await lastEventId();

    await restart();

    expect(await readAll(cases)).toEqual(repaired(cases, before));
    expect(await categoryTotals()).toEqual(totals);
    expect(await learned()).toEqual(edges);
    expect(await learned()).toContainEqual(correction);
    const events = await app.db.all<{ user_id: string; entities: string }>(
      sql`SELECT user_id, entities FROM change_events WHERE id > ${mark}`,
    );
    expect(events.map((e) => e.user_id).sort()).toEqual([OWNER_PRINCIPAL.userId, SECOND_USER_ID].sort());
    for (const { entities } of events) {
      expect(JSON.parse(entities)).toEqual([TRANSACTION_ENTITY_TAG, RECURRING_ENTITY_TAG]);
    }

    const settled = await readAll(cases);
    const settledMark = await lastEventId();
    await restart();
    expect(await readAll(cases)).toEqual(settled);
    expect(await lastEventId()).toBe(settledMark);
  });

  it('names in each user’s event only what changed of theirs', async () => {
    const rule = await recurring(owner, 'Padaria Falcon');
    const bought = (await purchase(second, 'Padaria Heron')).transaction.id;
    await restart();
    await rememberMerchant('padaria');
    await rename('recurring_rules', rule, 'padaria');
    await rename('transactions', bought, 'padaria');
    const mark = await lastEventId();

    await restart();

    const events = await app.db.all<{ user_id: string; entities: string }>(
      sql`SELECT user_id, entities FROM change_events WHERE id > ${mark}`,
    );
    expect(Object.fromEntries(events.map((e) => [e.user_id, JSON.parse(e.entities)]))).toEqual({
      [OWNER_PRINCIPAL.userId]: [RECURRING_ENTITY_TAG],
      [SECOND_USER_ID]: [TRANSACTION_ENTITY_TAG],
    });
  });

  it('takes no write lock when there is nothing to repair', async () => {
    await restart();
    const holder = await openSibling(app.db, NEVER_BLOCK_IN_SQLITE_MS);

    try {
      await holder.transaction(async () => {
        await expect(repairMerchants(app.db)).resolves.toBeUndefined();
      });
    } finally {
      closeDatabase(holder);
    }
  });

  it('keeps a name corrected between the look and the write', async () => {
    const bought = (await purchase(owner, 'Padaria Probe')).transaction.id;
    await restart();
    await rememberMerchant('padaria');
    await rememberMerchant('corrected by hand');
    await rename('transactions', bought, 'padaria');
    const open = app.db.transaction.bind(app.db);
    const spy = vi.spyOn(app.db, 'transaction').mockImplementationOnce(async (run, config) => {
      await rename('transactions', bought, 'corrected by hand');
      return open(run, config);
    });

    try {
      await repairMerchants(app.db);

      expect(spy).toHaveBeenCalledOnce();
      expect((await storedIn('transactions', bought)).merchant_key).toBe('corrected by hand');
    } finally {
      spy.mockRestore();
    }
  });

  it('changes nothing when a rule cannot be written, and logs no merchant', async () => {
    const bought = (await purchase(owner, 'Padaria Vellum')).transaction.id;
    const rule = await recurring(owner, 'Padaria Kestrel');
    await rememberMerchant('padaria');
    await rename('transactions', bought, 'padaria');
    await rename('recurring_rules', rule, 'padaria');
    const rows = () => Promise.all([storedIn('transactions', bought), storedIn('recurring_rules', rule)]);
    const before = await rows();
    const mark = await lastEventId();
    await app.db.run(
      sql.raw(`CREATE TRIGGER refuse_rule_repair BEFORE UPDATE ON recurring_rules WHEN old.id = '${rule}'
        BEGIN SELECT RAISE(ABORT, '${REFUSAL}'); END`),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await restart();

      expect(await rows()).toEqual(before);
      expect(await lastEventId()).toBe(mark);
      const logged = warn.mock.calls.flat().filter((line) => String(line).startsWith(SKIPPED_MESSAGE));
      expect(logged).toEqual([expect.stringContaining(REFUSAL)]);
      expect(String(warn.mock.calls.flat())).not.toMatch(/padaria|vellum|kestrel/i);
    } finally {
      warn.mockRestore();
      await app.db.run(sql`DROP TRIGGER refuse_rule_repair`);
    }
  });
});
