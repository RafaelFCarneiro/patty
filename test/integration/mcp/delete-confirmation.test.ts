import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GateKind } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { OWNER_PRINCIPAL, PrincipalVia, type Principal } from '../../../src/models/auth/principal.js';
import {
  ConfirmationErrorCode,
  DELETE_CONFIRMATION_TTL_MS,
  DeletePreviewStatus,
} from '../../../src/models/deletion.js';
import { deleteTag } from '../../../src/controllers/tags.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';

// Every delete, through its MCP tool: confirmed only by the value its own preview issued — to this caller, for this
// record at this version, before it expires — and by that value whichever process on the database checks it.

type Args = Record<string, unknown>;
type Answer = { isError: boolean; payload: any };

const NOW = new Date('2026-06-10T12:00:00.000Z');
const LATER = new Date(NOW.getTime() + DELETE_CONFIRMATION_TTL_MS + 1_000);
const viaToken = (tokenId: string): Principal => ({ ...OWNER_PRINCIPAL, via: PrincipalVia.enum.token, tokenId });

let tmpDir: string;
let ctx: AppContext;
let otherProcess: AppContext;
const closers: Array<() => Promise<void>> = [];

const clientOf = async (app: AppContext, principal: Principal): Promise<Client> => {
  const gate = async () => ({ kind: GateKind.enum.granted, principal });
  const { client, close } = await connectInProcess(buildMcpServer(app.runtime, app.version, { gate }));
  closers.push(close);
  return client;
};

let caller: Client;
let sameUserOtherToken: Client;
let sameCallerOtherProcess: Client;

const call = async (client: Client, name: string, args: Args): Promise<Answer> => {
  const result = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: Array<{ text?: string }>;
  };
  return { isError: result.isError === true, payload: JSON.parse(result.content[0]?.text ?? 'null') };
};
const ok = async (name: string, args: Args): Promise<any> => {
  const answer = await call(caller, name, args);
  if (answer.isError) throw new Error(`${name} failed: ${JSON.stringify(answer.payload)}`);
  return answer.payload;
};

type DeleteCase = {
  tool: string;
  /** The table of the row the confirmation binds, whose version an edit moves. */
  table: string;
  /** Creates one record to delete; answers the delete's arguments. */
  seed: (label: string) => Promise<Args>;
  /** The REST route of the same delete, for the seeded arguments; none for an MCP-only delete. */
  rest?: (args: Args) => { method: 'DELETE' | 'POST'; url: string; payload?: Args };
};

const at = (path: string, key: string) => (args: Args) => ({
  method: 'DELETE' as const,
  url: `${path}/${encodeURIComponent(String(args[key]))}`,
});

/** A registered asset nothing holds, referenced as `ZTX:SYMBOL`. */
const seedAsset = async (label: string): Promise<string> => {
  const symbol = label.toUpperCase();
  await ok('register_asset', {
    symbol,
    exchange: 'ZTX',
    name: symbol,
    assetClass: 'stock',
    currency: 'USD',
    pricing: 'market',
  });
  return `ZTX:${symbol}`;
};

const CASES: DeleteCase[] = [
  {
    tool: 'delete_account',
    rest: at('/api/accounts', 'name'),
    table: 'accounts',
    seed: async (label) => {
      await ok('create_account', { name: `Acct ${label}`, type: 'checking', currency: 'USD' });
      return { name: `Acct ${label}` };
    },
  },
  {
    tool: 'delete_account_transaction',
    rest: at('/api/accounts/transactions', 'id'),
    table: 'transactions',
    seed: async (label) => {
      const added = await ok('add_account_expense', { description: `Expense ${label}`, amount: 5, account: 'Main' });
      return { id: added.transaction.id };
    },
  },
  {
    tool: 'delete_card_transaction',
    rest: at('/api/credit-cards/transactions', 'id'),
    table: 'transactions',
    seed: async (label) => {
      const added = await ok('add_card_purchase', {
        description: `Purchase ${label}`,
        amount: 7,
        type: 'expense',
        card: 'Visa',
      });
      return { id: added.transaction.id };
    },
  },
  {
    tool: 'delete_credit_card',
    rest: at('/api/credit-cards', 'card'),
    table: 'credit_cards',
    seed: async (label) => {
      await ok('create_credit_card', { name: `Card ${label}`, closingDay: 28, dueDay: 5, currency: 'USD' });
      return { card: `Card ${label}` };
    },
  },
  {
    tool: 'delete_budget',
    table: 'budgets',
    seed: async (label) => {
      await ok('create_category', { name: `Budgeted ${label}`, kind: 'expense' });
      const budget = await ok('create_budget', { category: `Budgeted ${label}`, currency: 'USD', limit: 100 });
      return { id: budget.id };
    },
  },
  {
    tool: 'delete_category',
    rest: at('/api/categories', 'name'),
    table: 'categories',
    seed: async (label) => {
      await ok('create_category', { name: `Cat ${label}`, kind: 'expense' });
      return { name: `Cat ${label}` };
    },
  },
  {
    tool: 'delete_sub_category',
    rest: at('/api/sub-categories', 'name'),
    table: 'categories',
    seed: async (label) => {
      await ok('create_sub_category', { name: `Sub ${label}`, parentId: 'cat-food' });
      return { name: `Sub ${label}` };
    },
  },
  {
    tool: 'delete_tag',
    rest: at('/api/tags', 'id'),
    table: 'tags',
    seed: async (label) => {
      const tag = await ok('create_tag', { name: `tag-${label}` });
      return { id: tag.id };
    },
  },
  {
    tool: 'delete_dashboard',
    rest: at('/api/dashboards', 'name'),
    table: 'dashboards',
    seed: async (label) => {
      await ok('save_dashboard', { name: `dash-${label}`, html: '<section>x</section>' });
      return { name: `dash-${label}` };
    },
  },
  {
    tool: 'delete_investment_event',
    rest: at('/api/investment-events', 'id'),
    table: 'investment_events',
    seed: async (label) => {
      await ok('create_account', { name: `Broker ${label}`, type: 'investment', currency: 'USD' });
      const opened = await ok('open_position', { account: `Broker ${label}`, asset: 'DCF', quantity: 1, avgCost: 10 });
      return { id: opened.id };
    },
  },
  {
    tool: 'delete_asset',
    rest: at('/api/assets', 'asset'),
    table: 'assets',
    seed: async (label) => ({ asset: await seedAsset(label) }),
  },
  {
    tool: 'delete_asset_price',
    rest: (args) => ({ method: 'DELETE', url: `/api/assets/${String(args.asset)}/prices/${String(args.asOf)}` }),
    table: 'asset_prices',
    seed: async (label) => {
      const asset = await seedAsset(label);
      const asOf = '2026-06-09T12:00:00.000Z';
      await ok('set_asset_prices', { prices: [{ asset, price: 10, asOf }] });
      return { asset, asOf };
    },
  },
  {
    tool: 'revert_bill_payment',
    rest: (args) => ({ method: 'POST', url: '/api/bills/revert', payload: args }),
    table: 'transactions',
    seed: async (label) => {
      const card = `Paid ${label}`;
      await ok('create_credit_card', {
        name: card,
        closingDay: 28,
        dueDay: 5,
        currency: 'USD',
        paymentAccount: 'Main',
      });
      await ok('add_card_purchase', { description: `Bought ${label}`, amount: 30, type: 'expense', card });
      await ok('pay_bill', { card, month: 6, year: 2026 });
      return { card, month: 6, year: 2026 };
    },
  },
];

const preview = async (client: Client, tool: string, args: Args) => {
  const answer = await call(client, tool, args);
  expect(answer.isError).toBe(false);
  expect(answer.payload).toMatchObject({ status: DeletePreviewStatus.enum.needs_confirmation, deleted: false });
  return answer.payload as { confirmation: string; expiresAt: string; wouldDelete: unknown };
};

const refusalCode = (answer: Answer): string => {
  expect(answer.isError).toBe(true);
  return answer.payload.error.code;
};

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-delete-confirmation-'));
  const dbPath = join(tmpDir, 'test.db');
  ctx = await buildApp({ dbPath });
  otherProcess = await buildApp({ dbPath });
  ctx.setClock(() => NOW);
  otherProcess.setClock(() => NOW);
  caller = await clientOf(ctx, viaToken('token-1'));
  sameUserOtherToken = await clientOf(ctx, viaToken('token-2'));
  sameCallerOtherProcess = await clientOf(otherProcess, viaToken('token-1'));
  await ok('set_locale', { locale: 'en', source: 'explicit' });
  await ok('set_base_currency', { baseCurrency: 'USD' });
  await ok('create_account', { name: 'Main', type: 'checking', currency: 'USD', initialBalance: 1000 });
  await ok('create_credit_card', { name: 'Visa', closingDay: 28, dueDay: 5, currency: 'USD', paymentAccount: 'Main' });
  await ok('register_asset', {
    symbol: 'DCF',
    exchange: 'ZTX',
    name: 'Delete Confirmation Fund',
    assetClass: 'stock',
    currency: 'USD',
    pricing: 'market',
  });
});

afterAll(async () => {
  await Promise.all(closers.map((close) => close()));
  await ctx.app.close();
  await otherProcess.app.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe.each(CASES)('$tool is confirmed by its own preview', ({ tool, table, seed }) => {
  let n = 0;
  // Letters, not digits: a transaction's idempotency key ignores the digits of its description.
  const label = () => `${tool}-${String.fromCharCode(96 + (n += 1))}`;

  it('answers a preview without a confirmation — a normal result, not an error — and deletes nothing', async () => {
    const args = await seed(label());
    const first = await preview(caller, tool, args);
    const second = await preview(caller, tool, args);
    expect(second.wouldDelete).toEqual(first.wouldDelete);
    const deleted = await call(caller, tool, { ...args, confirmation: second.confirmation });
    expect(deleted.payload.status).not.toBe(DeletePreviewStatus.enum.needs_confirmation);
  });

  it('deletes on the confirmation its preview issued, and only once', async () => {
    const args = await seed(label());
    const { confirmation } = await preview(caller, tool, args);
    const deleted = await call(caller, tool, { ...args, confirmation });
    expect(deleted.isError).toBe(false);
    expect(deleted.payload.status).not.toBe(DeletePreviewStatus.enum.needs_confirmation);
    const again = await call(caller, tool, args);
    expect(again.payload.status).not.toBe(DeletePreviewStatus.enum.needs_confirmation);
  });

  it('refuses an expired confirmation', async () => {
    const args = await seed(label());
    const { confirmation } = await preview(caller, tool, args);
    const restore = ctx.setClock(() => LATER);
    try {
      expect(refusalCode(await call(caller, tool, { ...args, confirmation }))).toBe(
        ConfirmationErrorCode.enum.confirmation_expired,
      );
    } finally {
      restore();
    }
    await preview(caller, tool, args);
  });

  it('refuses a confirmation issued to another caller, even the same user with another token', async () => {
    const args = await seed(label());
    const { confirmation } = await preview(caller, tool, args);
    expect(refusalCode(await call(sameUserOtherToken, tool, { ...args, confirmation }))).toBe(
      ConfirmationErrorCode.enum.confirmation_invalid,
    );
    await preview(caller, tool, args);
  });

  it('refuses a confirmation of another record', async () => {
    const [args, other] = [await seed(label()), await seed(label())];
    const { confirmation } = await preview(caller, tool, other);
    expect(refusalCode(await call(caller, tool, { ...args, confirmation }))).toBe(
      ConfirmationErrorCode.enum.confirmation_other_record,
    );
    await preview(caller, tool, args);
  });

  it('refuses a record edited between its preview and the confirmation', async () => {
    const args = await seed(label());
    const { confirmation } = await preview(caller, tool, args);
    await ctx.db.run(sql.raw(`UPDATE ${table} SET version = version + 1`));
    expect(refusalCode(await call(caller, tool, { ...args, confirmation }))).toBe(
      ConfirmationErrorCode.enum.record_changed,
    );
    await preview(caller, tool, args);
  });

  it('accepts a confirmation issued by another process on the same database', async () => {
    const args = await seed(label());
    const { confirmation } = await preview(caller, tool, args);
    const deleted = await call(sameCallerOtherProcess, tool, { ...args, confirmation });
    expect(deleted.isError).toBe(false);
    expect(deleted.payload.status).not.toBe(DeletePreviewStatus.enum.needs_confirmation);
  });
});

const PRECONDITION_REQUIRED = 428;
const REST_CASES = CASES.flatMap(({ tool, table, seed, rest }) => (rest ? [{ tool, table, seed, rest }] : []));

describe.each(REST_CASES)('the REST route of $tool', ({ tool, table, seed, rest }) => {
  it('answers 428 with the preview until the request carries its confirmation, then deletes', async () => {
    const request = rest(await seed(`${tool}-rest`));
    const inject = (extra: Args) =>
      ctx.app.inject({ method: request.method, url: request.url, payload: { ...request.payload, ...extra } });
    const first = await inject({});
    expect(first.statusCode).toBe(PRECONDITION_REQUIRED);
    expect(first.json()).toMatchObject({ status: DeletePreviewStatus.enum.needs_confirmation, deleted: false });
    const second = await inject({});
    expect(second.statusCode).toBe(PRECONDITION_REQUIRED);
    const confirmed = await inject({ confirmation: second.json().confirmation });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json().status).not.toBe(DeletePreviewStatus.enum.needs_confirmation);
  });

  it('deletes nothing on the confirm=true query of the old contract: it answers the preview', async () => {
    const request = rest(await seed(`${tool}-legacy`));
    const legacy = await ctx.app.inject({
      method: request.method,
      url: `${request.url}?confirm=true`,
      payload: request.payload ?? {},
    });
    expect(legacy.statusCode).toBe(PRECONDITION_REQUIRED);
    const again = await ctx.app.inject({ method: request.method, url: request.url, payload: request.payload ?? {} });
    expect(again.statusCode).toBe(PRECONDITION_REQUIRED);
  });

  it('refuses an empty confirmation as a malformed body, deleting nothing', async () => {
    const request = rest(await seed(`${tool}-empty`));
    const refused = await ctx.app.inject({
      method: request.method,
      url: request.url,
      payload: { ...request.payload, confirmation: '' },
    });
    expect(refused.statusCode).toBe(422);
    const still = await ctx.app.inject({ method: request.method, url: request.url, payload: request.payload ?? {} });
    expect(still.statusCode).toBe(PRECONDITION_REQUIRED);
  });

  it('answers 422 for an expired confirmation and 409 for a changed record, deleting nothing', async () => {
    const args = await seed(`${tool}-refusals`);
    const request = rest(args);
    const inject = (extra: Args) =>
      ctx.app.inject({ method: request.method, url: request.url, payload: { ...request.payload, ...extra } });
    const { confirmation } = (await inject({})).json() as { confirmation: string };
    const restore = ctx.setClock(() => LATER);
    try {
      const expired = await inject({ confirmation });
      expect(expired.statusCode).toBe(422);
      expect(expired.json().error.code).toBe(ConfirmationErrorCode.enum.confirmation_expired);
    } finally {
      restore();
    }
    const fresh = (await inject({})).json() as { confirmation: string };
    await ctx.db.run(sql.raw(`UPDATE ${table} SET version = version + 1`));
    const changed = await inject({ confirmation: fresh.confirmation });
    expect(changed.statusCode).toBe(409);
    expect(changed.json().error.code).toBe(ConfirmationErrorCode.enum.record_changed);
    expect((await inject({})).statusCode).toBe(PRECONDITION_REQUIRED);
  });

  it('refuses a confirmation that an MCP caller was issued', async () => {
    const args = await seed(`${tool}-crossed`);
    const { confirmation } = await preview(caller, tool, args);
    const request = rest(args);
    const refused = await ctx.app.inject({
      method: request.method,
      url: request.url,
      payload: { ...request.payload, confirmation },
    });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe(ConfirmationErrorCode.enum.confirmation_invalid);
  });
});

describe('a confirmation binds what its preview showed', () => {
  it('refuses a tag delete once another transaction carries the tag, though the tag itself is unchanged', async () => {
    await ok('create_tag', { name: 'tag-gains-a-link' });
    const tags = (await ok('list_tags', {})) as Array<{ id: string; name: string }>;
    const id = tags.find((tag) => tag.name === 'tag-gains-a-link')?.id;
    const { confirmation, wouldDelete } = await preview(caller, 'delete_tag', { id });
    expect(wouldDelete).toEqual({ tag: 'tag-gains-a-link', transactions: 0 });
    await ok('add_account_expense', {
      description: 'Tagged later',
      amount: 3,
      account: 'Main',
      tags: ['tag-gains-a-link'],
    });

    expect(refusalCode(await call(caller, 'delete_tag', { id, confirmation }))).toBe(
      ConfirmationErrorCode.enum.record_changed,
    );
    expect((await preview(caller, 'delete_tag', { id })).wouldDelete).toEqual({
      tag: 'tag-gains-a-link',
      transactions: 1,
    });
  });

  it('refuses a card delete once the card has another purchase', async () => {
    await ok('create_credit_card', { name: 'Card gains', closingDay: 28, dueDay: 5, currency: 'USD' });
    const { confirmation } = await preview(caller, 'delete_credit_card', { card: 'Card gains' });
    await ok('add_card_purchase', { description: 'Bought later', amount: 9, type: 'expense', card: 'Card gains' });

    expect(refusalCode(await call(caller, 'delete_credit_card', { card: 'Card gains', confirmation }))).toBe(
      ConfirmationErrorCode.enum.record_changed,
    );
  });

  it('refuses a transaction edited through its own tool after the preview', async () => {
    const added = await ok('add_account_expense', { description: 'Edited later', amount: 4, account: 'Main' });
    const args = { id: added.transaction.id };
    const { confirmation } = await preview(caller, 'delete_account_transaction', args);
    await ok('update_account_transaction', { ...args, description: 'Edited now' });

    expect(refusalCode(await call(caller, 'delete_account_transaction', { ...args, confirmation }))).toBe(
      ConfirmationErrorCode.enum.record_changed,
    );
  });
});

describe('the cash an investment event delete gives back', () => {
  it('previews the balance the restore overwrites, and refuses once that balance changed', async () => {
    await ok('create_account', { name: 'Broker restore', type: 'investment', currency: 'USD', initialBalance: 700 });
    const opened = await ok('open_position', {
      account: 'Broker restore',
      asset: 'DCF',
      quantity: 1,
      avgCost: 10,
      remainingCash: 85,
    });
    const args = { id: opened.id };
    const { confirmation, wouldDelete } = await preview(caller, 'delete_investment_event', args);
    expect(wouldDelete).toMatchObject({
      restoredCash: { account: 'Broker restore', initialBalance: 700, replaces: 85 },
    });
    await ok('update_account', { name: 'Broker restore', initialBalance: 200 });

    expect(refusalCode(await call(caller, 'delete_investment_event', { ...args, confirmation }))).toBe(
      ConfirmationErrorCode.enum.record_changed,
    );
    expect((await preview(caller, 'delete_investment_event', args)).wouldDelete).toMatchObject({
      restoredCash: { initialBalance: 700, replaces: 200 },
    });
  });
});

describe('an edit that lands while a confirmed delete is being written', () => {
  it('conflicts with the batch; the re-run reads the new version and refuses, and the record stays', async () => {
    const tag = (await ok('create_tag', { name: 'tag-raced' })) as { id: string };
    const deps = ctx.deps;
    const first = await ctx.runEffects(() => deleteTag(deps, { id: tag.id }));
    const { confirmation } = first._unsafeUnwrap() as { confirmation: string };
    let attempts = 0;
    const raced = await ctx.runEffects(() => {
      attempts += 1;
      return deleteTag(deps, { id: tag.id, confirmation }).map(async (outcome) => {
        if (attempts === 1) await ctx.db.run(sql`UPDATE tags SET version = version + 1 WHERE id = ${tag.id}`);
        return outcome;
      });
    });

    expect(attempts).toBe(2);
    expect(raced._unsafeUnwrapErr()).toMatchObject({ code: ConfirmationErrorCode.enum.record_changed });
    const tags = (await ok('list_tags', {})) as Array<{ id: string }>;
    expect(tags.map((candidate) => candidate.id)).toContain(tag.id);
  });
});

describe('the confirmation key', () => {
  it('is created once with the database and read the same by every process on it', async () => {
    const keys = async (app: AppContext) =>
      app.db.all<{ confirmation_key: string }>(sql`SELECT confirmation_key FROM settings`);
    const [ours, theirs] = [await keys(ctx), await keys(otherProcess)];
    expect(ours).toHaveLength(1);
    expect(ours[0]?.confirmation_key).toMatch(/^[0-9a-f]{64}$/);
    expect(theirs).toEqual(ours);
  });

  it('never appears in what a delete answers', async () => {
    const [{ confirmation_key: key = '' } = {}] = await ctx.db.all<{ confirmation_key: string }>(
      sql`SELECT confirmation_key FROM settings`,
    );
    await ok('create_tag', { name: 'tag-key-check' });
    const tags = (await ok('list_tags', {})) as Array<{ id: string; name: string }>;
    const tag = tags.find((candidate) => candidate.name === 'tag-key-check');
    const answer = await call(caller, 'delete_tag', { id: tag?.id });
    expect(JSON.stringify(answer.payload)).not.toContain(key);
    expect(JSON.stringify(answer.payload)).not.toContain(Buffer.from(key, 'hex').toString('base64url'));
  });
});
