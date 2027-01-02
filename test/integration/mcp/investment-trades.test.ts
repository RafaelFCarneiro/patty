import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { addDays, toIsoDate } from '../../../src/logic/period.js';
import { ownerGate } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';
import { callTool, callToolError, searchTransactions, callDelete } from './helpers.js';

type Balance = {
  name: string;
  balance: number;
  buyLegs: number;
  sellLegs: number;
  projectedBalance?: number;
  holdings?: { cashBalance: number };
};
type Balances = { balances: Balance[]; consolidatedNetWorth: { total: number } };
type Position = { account: string; asset: string; quantity: number; avgCost: number; costBasis: number };
type Trade = {
  event: { id: string; type: string; quantity: number | null; fees: number | null; cashAccount: string | null };
  position: Position;
  created: boolean;
  realizedPnl?: number;
};
type Dividend = {
  transaction: {
    id: string;
    type: string;
    amount: number;
    description: string;
    categoryName?: string;
    assetId?: string;
  };
  created: boolean;
};
type Summary = { currencies: Array<{ currency: string; income: number; expenses: number }> };
type Deleted = { deleted: boolean; restoredCash?: { account: string; initialBalance: number } };

// Every date sits well in the past, so each leg has already moved the cash, and in a month no other suite uses.
const D = (day: number): string => `2024-02-${String(day).padStart(2, '0')}`;
const PERIOD = { month: 2, year: 2024 };
const FUTURE = '2099-01-01';

describe('MCP integration > buy, sell, split and dividends (Feature Design 023 step 2)', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let client: Client;
  let close: () => Promise<void>;

  // Its own database: it sets the locale and the base currency and leaves unpriced positions behind.
  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'patty-investment-trades-'));
    ctx = await buildApp({ dbPath: join(tmpDir, 'test.db') });
    await ctx.app.ready();
    ({ client, close } = await connectInProcess(buildMcpServer(ctx.runtime, ctx.version, { gate: ownerGate })));
    await callTool(client, { name: 'set_locale', args: { locale: 'en', source: 'explicit' } });
    await callTool(client, { name: 'set_base_currency', args: { baseCurrency: 'USD' } });
    await tool('register_asset', {
      symbol: 'TRDA',
      exchange: 'ZTX',
      name: 'Trade A',
      assetClass: 'stock',
      currency: 'USD',
      pricing: 'market',
    });
    await tool('register_asset', {
      symbol: 'TRDB',
      exchange: 'ZTX',
      name: 'Trade B',
      assetClass: 'stock',
      currency: 'USD',
      pricing: 'market',
    });
    await tool('register_asset', {
      symbol: 'TRDR',
      exchange: 'ZTX',
      name: 'Trade R',
      assetClass: 'reit',
      currency: 'BRL',
      pricing: 'market',
    });
    await tool('create_account', { name: 'Trade Cash', type: 'checking', currency: 'USD', initialBalance: 500 });
    await tool('create_account', { name: 'Trade Reais', type: 'checking', currency: 'BRL', initialBalance: 0 });
  });

  afterAll(async () => {
    await close();
    await ctx.app.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  const tool = (name: string, args: Record<string, unknown> = {}) => callTool(client, { name, args });
  const deleteEvent = (args: Record<string, unknown>) => callDelete(client, { name: 'delete_investment_event', args });
  const toolError = (name: string, args: Record<string, unknown> = {}) => callToolError(client, { name, args });
  const issues = (payload: unknown): string[] => (payload as { error: { issues: string[] } }).error.issues;
  const code = (payload: unknown): string => (payload as { error: { code: string } }).error.code;
  const balanceOf = async (account: string, projectedAsOf?: string): Promise<Balance> =>
    ((await tool('get_account_balances', { account, ...(projectedAsOf ? { projectedAsOf } : {}) })) as Balances)
      .balances[0]!;
  const broker = async (name: string, initialBalance = 1000) =>
    tool('create_account', { name, type: 'investment', currency: 'USD', initialBalance });
  const buy = (args: Record<string, unknown>) => tool('buy_asset', args) as Promise<Trade>;
  const sell = (args: Record<string, unknown>) => tool('sell_asset', args) as Promise<Trade>;

  it('a buy and a sell on the investment account itself: average cost, the cash legs in the balance', async () => {
    await broker('TB Own');
    const bought = await buy({ account: 'TB Own', asset: 'TRDA', quantity: 10, price: 5, fees: 1, date: D(1) });
    expect(bought).toMatchObject({
      created: true,
      event: { type: 'buy', quantity: 10, fees: 1, cashAccount: 'TB Own' },
      position: { account: 'TB Own', asset: 'ZTX:TRDA', quantity: 10, avgCost: 5.1, costBasis: 51 },
    });
    expect(await balanceOf('TB Own')).toMatchObject({ balance: 949, buyLegs: 51, sellLegs: 0 });

    const sold = await sell({ account: 'TB Own', asset: 'TRDA', quantity: 4, price: 7, fees: 2, date: D(5) });
    expect(sold).toMatchObject({
      created: true,
      realizedPnl: 5.6,
      position: { quantity: 6, avgCost: 5.1, costBasis: 30.6 },
    });
    const netWorth = (await tool('get_account_balances', { account: 'TB Own' })) as Balances;
    expect(netWorth.consolidatedNetWorth.total).toBe(975);
    expect(await balanceOf('TB Own')).toMatchObject({
      balance: 975,
      buyLegs: 51,
      sellLegs: 26,
      holdings: { cashBalance: 975 },
    });
  });

  it('settles on a separate cash account in the asset currency, the investment cash untouched', async () => {
    await broker('TB Sep', 200);
    await tool('create_account', { name: 'TB Sep Cash', type: 'checking', currency: 'USD', initialBalance: 500 });
    const cashBefore = (await balanceOf('TB Sep Cash')).balance;
    await buy({ account: 'TB Sep', asset: 'TRDB', quantity: 2, price: 30, date: D(2), cashAccount: 'TB Sep Cash' });
    expect(await balanceOf('TB Sep')).toMatchObject({ balance: 200, buyLegs: 0 });
    expect(await balanceOf('TB Sep Cash')).toMatchObject({ balance: cashBefore - 60, buyLegs: 60 });
    await sell({
      account: 'TB Sep',
      asset: 'TRDB',
      quantity: 1,
      price: 40,
      fees: 1,
      date: D(3),
      cashAccount: 'TB Sep Cash',
    });
    expect(await balanceOf('TB Sep Cash')).toMatchObject({
      balance: cashBefore - 60 + 39,
      buyLegs: 60,
      sellLegs: 39,
    });
  });

  it('keeps trades out of transactions, summaries and budgets', async () => {
    await broker('TB Quiet');
    const budget = (await tool('create_budget', {
      category: 'Investments',
      currency: 'USD',
      limit: 100,
      startMonth: '2024-02',
    })) as { id: string };
    const before = {
      summary: await tool('get_spending_summary', PERIOD),
      budget: await tool('get_budget_status', PERIOD),
      transactions: await searchTransactions(client, { from: D(1), to: D(29) }),
    };
    expect(before.budget).toMatchObject({ categories: [{ category: 'Investments', lines: [{ id: budget.id }] }] });
    await buy({ account: 'TB Quiet', asset: 'TRDA', quantity: 3, price: 10, date: D(6) });
    await sell({ account: 'TB Quiet', asset: 'TRDA', quantity: 1, price: 12, date: D(7) });
    await tool('record_split', { account: 'TB Quiet', asset: 'TRDA', ratioFrom: 1, ratioTo: 2, date: D(8) });
    expect(await tool('get_spending_summary', PERIOD)).toEqual(before.summary);
    expect(await tool('get_budget_status', PERIOD)).toEqual(before.budget);
    expect(await searchTransactions(client, { from: D(1), to: D(29) })).toEqual(before.transactions);
    await tool('delete_budget', { id: budget.id });
  });

  it('counts a leg only from its date: a future buy moves the projection, not the balance', async () => {
    await broker('TB Dated');
    await buy({ account: 'TB Dated', asset: 'TRDA', quantity: 1, price: 100, date: FUTURE });
    expect(await balanceOf('TB Dated')).toMatchObject({ balance: 1000, buyLegs: 0 });
    expect(await balanceOf('TB Dated', '2098-12-31')).toMatchObject({ balance: 1000, projectedBalance: 1000 });
    expect(await balanceOf('TB Dated', '2099-12-31')).toMatchObject({ balance: 1000, projectedBalance: 900 });
  });

  it('refuses a sell beyond what is held with the date and the shortfall, and writes nothing', async () => {
    await broker('TB Short');
    await buy({ account: 'TB Short', asset: 'TRDA', quantity: 5, price: 10, date: D(10) });
    const error = await toolError('sell_asset', {
      account: 'TB Short',
      asset: 'TRDA',
      quantity: 8,
      price: 11,
      date: D(12),
    });
    expect(issues(error)).toEqual([`ZTX:TRDA would be short by 3 unit(s) on ${D(12)} — more is sold than held`]);
    expect(await balanceOf('TB Short')).toMatchObject({ balance: 950, sellLegs: 0 });
    // a sell dated before the buy that covers it is short too
    expect(
      code(await toolError('sell_asset', { account: 'TB Short', asset: 'TRDA', quantity: 1, price: 11, date: D(9) })),
    ).toBe('validation');
  });

  it('refuses an edit or a delete of an earlier buy that leaves a later sell short', async () => {
    await broker('TB Chain');
    const first = await buy({ account: 'TB Chain', asset: 'TRDA', quantity: 5, price: 10, date: D(10) });
    await buy({ account: 'TB Chain', asset: 'TRDA', quantity: 5, price: 12, date: D(11) });
    await sell({ account: 'TB Chain', asset: 'TRDA', quantity: 8, price: 14, date: D(12) });

    expect(issues(await toolError('update_investment_event', { id: first.event.id, quantity: 1 }))).toEqual([
      `ZTX:TRDA would be short by 2 unit(s) on ${D(12)} — more is sold than held`,
    ]);
    expect(issues(await toolError('update_investment_event', { id: first.event.id, date: D(20) }))).toHaveLength(1);
    expect(issues(await toolError('delete_investment_event', { id: first.event.id }))).toEqual([
      `ZTX:TRDA would be short by 3 unit(s) on ${D(12)} — more is sold than held`,
    ]);
    expect((await balanceOf('TB Chain')).buyLegs).toBe(110);
  });

  it('edits a trade’s price, fees and cash account, and the balances follow', async () => {
    await broker('TB Edit');
    const bought = await buy({ account: 'TB Edit', asset: 'TRDA', quantity: 4, price: 10, fees: 0, date: D(13) });
    const cashBefore = (await balanceOf('Trade Cash')).balance;
    const edited = (await tool('update_investment_event', { id: bought.event.id, price: 11, fees: 2 })) as {
      avgCost: number;
      fees: number;
    };
    expect(edited).toMatchObject({ avgCost: 11, fees: 2 });
    expect(await balanceOf('TB Edit')).toMatchObject({ balance: 1000 - 46 });
    await tool('update_investment_event', { id: bought.event.id, cashAccount: 'Trade Cash' });
    expect(await balanceOf('TB Edit')).toMatchObject({ balance: 1000 });
    expect(await balanceOf('Trade Cash')).toMatchObject({ balance: cashBefore - 46 });
    expect(code(await toolError('update_investment_event', { id: bought.event.id, avgCost: 3 }))).toBe('validation');
    expect(issues(await toolError('update_investment_event', { id: bought.event.id, ratioTo: 3 }))).toEqual([
      'ratioTo cannot be set on a buy event',
    ]);
  });

  it('a split multiplies the units and divides the average cost, for the buys before it', async () => {
    await broker('TB Split');
    await buy({ account: 'TB Split', asset: 'TRDA', quantity: 10, price: 20, date: D(14) });
    const split = (await tool('record_split', {
      account: 'TB Split',
      asset: 'TRDA',
      ratioFrom: 1,
      ratioTo: 2,
      date: D(15),
    })) as Trade;
    expect(split).toMatchObject({
      created: true,
      event: { type: 'split', quantity: null },
      position: { quantity: 20, avgCost: 10, costBasis: 200 },
    });
    expect(await balanceOf('TB Split')).toMatchObject({ balance: 800, buyLegs: 200 });
    const after = await buy({ account: 'TB Split', asset: 'TRDA', quantity: 20, price: 5, date: D(16) });
    expect(after.position).toMatchObject({ quantity: 40, avgCost: 7.5 });
    const edited = (await tool('update_investment_event', { id: split.event.id, ratioTo: 4 })) as { ratioTo: number };
    expect(edited.ratioTo).toBe(4);
    expect(
      code(
        await toolError('record_split', { account: 'TB Split', asset: 'TRDA', ratioFrom: 2, ratioTo: 2, date: D(17) }),
      ),
    ).toBe('validation');
  });

  it('answers a replay with the stored event, created: false, and counts the leg once', async () => {
    await broker('TB Replay');
    const args = { account: 'TB Replay', asset: 'TRDA', quantity: 2, price: 10, date: D(18) };
    const first = await buy(args);
    const again = await buy({ ...args, fees: 5, cashAccount: 'Trade Cash' });
    expect(again).toMatchObject({
      created: false,
      event: { id: first.event.id, cashAccount: 'TB Replay' },
      position: { quantity: 2 },
    });
    expect(await balanceOf('TB Replay')).toMatchObject({ balance: 980, buyLegs: 20 });
    const twin = await buy({ ...args, discriminator: 'second lot' });
    expect(twin.created).toBe(true);
    expect(twin.position.quantity).toBe(4);
  });

  it('refuses a cash account in another currency, an account that is no broker, and unknown references', async () => {
    await broker('TB Refuse');
    const trade = { account: 'TB Refuse', asset: 'TRDA', quantity: 1, price: 1, date: D(19) };
    expect(issues(await toolError('buy_asset', { ...trade, cashAccount: 'Trade Reais' }))[0]).toContain(
      'cash and asset must share a currency',
    );
    expect(code(await toolError('buy_asset', { ...trade, account: 'Trade Cash' }))).toBe('validation');
    expect(code(await toolError('buy_asset', { ...trade, asset: 'NOPE' }))).toBe('unknown_asset');
    expect(code(await toolError('buy_asset', { ...trade, cashAccount: 'Nowhere' }))).toBe('unknown_account');
    await expect(
      tool('record_split', { account: 'TB Refuse', asset: 'TRDA', ratioFrom: 1.5, ratioTo: 2, date: D(19) }),
    ).rejects.toThrow();
    expect(await balanceOf('TB Refuse')).toMatchObject({ balance: 1000, buyLegs: 0 });
  });

  describe('dividends', () => {
    it('is income on the cash account linked to its asset, with a default description and category', async () => {
      const before = (await tool('get_spending_summary', PERIOD)) as Summary;
      const cashBefore = (await balanceOf('Trade Cash')).balance;
      const dividend = (await tool('record_dividend', {
        cashAccount: 'Trade Cash',
        asset: 'TRDA',
        amount: 12.5,
        date: D(20),
      })) as Dividend;
      expect(dividend).toMatchObject({
        created: true,
        transaction: { type: 'income', amount: 12.5, description: 'Dividend ZTX:TRDA', categoryName: 'Investments' },
      });
      expect(dividend.transaction.assetId).toEqual(expect.any(String));
      const after = (await tool('get_spending_summary', PERIOD)) as Summary;
      const income = (summary: Summary) => summary.currencies.find((c) => c.currency === 'USD')?.income ?? 0;
      expect(income(after)).toBe(income(before) + 12.5);
      expect(await balanceOf('Trade Cash')).toMatchObject({ balance: cashBefore + 12.5 });
    });

    it('keeps two assets paying the same amount the same day apart; a replay is created: false', async () => {
      const args = { cashAccount: 'Trade Cash', amount: 7, date: D(21) };
      const a = (await tool('record_dividend', {
        ...args,
        asset: 'TRDA',
        description: 'Quarterly payout',
      })) as Dividend;
      const b = (await tool('record_dividend', {
        ...args,
        asset: 'TRDB',
        description: 'Quarterly payout',
      })) as Dividend;
      expect([a.created, b.created]).toEqual([true, true]);
      expect(a.transaction.id).not.toBe(b.transaction.id);
      const again = (await tool('record_dividend', {
        ...args,
        asset: 'TRDA',
        description: 'Quarterly payout',
      })) as Dividend;
      expect(again).toMatchObject({ created: false, transaction: { id: a.transaction.id } });
      const twice = (await tool('record_dividend', {
        ...args,
        asset: 'TRDA',
        description: 'Quarterly payout',
        discriminator: 'special',
      })) as Dividend;
      expect(twice.created).toBe(true);
    });

    it('is read back with its asset by search_transactions, and an edit keeps the link', async () => {
      const paid = (await tool('record_dividend', {
        cashAccount: 'Trade Cash',
        asset: 'TRDA',
        amount: 3.25,
        date: D(23),
        description: 'Readback payout',
      })) as Dividend;
      const found = (await searchTransactions(client, { text: 'Readback payout' })) as Array<{
        id: string;
        assetId?: string;
      }>;
      expect(found).toHaveLength(1);
      expect(found[0]!.assetId).toBe(paid.transaction.assetId);

      await tool('update_account_transaction', { id: paid.transaction.id, amount: 4 });
      const edited = (await searchTransactions(client, { text: 'Readback payout' })) as Array<{
        amount: number;
        assetId?: string;
      }>;
      expect(edited[0]).toMatchObject({ amount: 4, assetId: paid.transaction.assetId });
    });

    it('refuses moving a dividend to an account of another currency, and keeps it where it was', async () => {
      const paid = (await tool('record_dividend', {
        cashAccount: 'Trade Cash',
        asset: 'TRDA',
        amount: 2,
        date: D(24),
        description: 'Move refused payout',
      })) as Dividend;
      const error = await toolError('update_account_transaction', { id: paid.transaction.id, account: 'Trade Reais' });
      expect(issues(error)[0]).toContain('cash and asset must share a currency');
      const found = (await searchTransactions(client, { text: 'Move refused payout' })) as Array<{
        accountName?: string;
      }>;
      expect(found[0]?.accountName).toBe('Trade Cash');
    });

    it('refuses an asset in another currency than the account, and an unknown asset', async () => {
      const error = await toolError('record_dividend', {
        cashAccount: 'Trade Cash',
        asset: 'TRDR',
        amount: 5,
        date: D(22),
      });
      expect(issues(error)[0]).toContain('cash and asset must share a currency');
      expect(
        code(await toolError('record_dividend', { cashAccount: 'Trade Cash', asset: 'NOPE', amount: 5, date: D(22) })),
      ).toBe('unknown_asset');
    });
  });

  describe('deleting the account’s last event restores the cash it held before its holdings', () => {
    const converted = async (name: string) => {
      await broker(name, 700);
      await tool('register_asset', {
        symbol: `D${name.replace(/\W/g, '')}`,
        exchange: 'ZTX',
        name: name,
        assetClass: 'stock',
        currency: 'USD',
        pricing: 'market',
      });
      const asset = `D${name.replace(/\W/g, '')}`;
      await tool('open_position', { account: name, asset, quantity: 10, avgCost: 5, remainingCash: 100, date: D(1) });
      return asset;
    };

    it.each(['buy', 'sell', 'split'] as const)('after a %s', async (type) => {
      const name = `TB Last ${type}`;
      const asset = await converted(name);
      const opening = ((await tool('list_investment_events', { account: name })) as Array<{ id: string }>)[0]!;
      const trade =
        type === 'split'
          ? await tool('record_split', { account: name, asset, ratioFrom: 1, ratioTo: 2, date: D(2) })
          : await tool(`${type}_asset`, { account: name, asset, quantity: 2, price: 6, date: D(2) });
      const event = (trade as Trade).event;
      // not the last: the opening remains
      expect((await deleteEvent({ id: event.id })) as Deleted).toEqual({ deleted: true });
      expect(await balanceOf(name)).toMatchObject({ balance: 100 });
      // the opening was the last
      expect((await deleteEvent({ id: opening.id })) as Deleted).toEqual({
        deleted: true,
        restoredCash: { account: name, initialBalance: 700 },
      });
      expect(await balanceOf(name)).toMatchObject({ balance: 700 });
    });

    it('when the trade itself is the last, it takes its leg and leaves no remembered cash to restore', async () => {
      await broker('TB Only', 300);
      const bought = await buy({ account: 'TB Only', asset: 'TRDA', quantity: 1, price: 50, date: D(3) });
      expect(await balanceOf('TB Only')).toMatchObject({ balance: 250 });
      const deleted = (await deleteEvent({ id: bought.event.id })) as Deleted;
      expect(deleted.deleted).toBe(true);
      expect(await balanceOf('TB Only')).toMatchObject({ balance: 300, buyLegs: 0 });
    });
  });

  describe('an account that only receives the cash of trades', () => {
    it('cannot be deleted, or change type or currency, while a trade settles on it', async () => {
      await tool('create_account', { name: 'TB Settles', type: 'checking', currency: 'USD', initialBalance: 100 });
      await broker('TB Settler', 0);
      await buy({
        account: 'TB Settler',
        asset: 'TRDA',
        quantity: 1,
        price: 10,
        date: D(4),
        cashAccount: 'TB Settles',
      });

      const blocked = (await toolError('delete_account', { name: 'TB Settles' })) as {
        error: { code: string; references: { investmentEvents: number } };
      };
      expect(blocked.error.code).toBe('in_use');
      expect(blocked.error.references.investmentEvents).toBe(1);
      expect(code(await toolError('update_account', { name: 'TB Settles', type: 'savings' }))).toBe('validation');
      expect(code(await toolError('update_account', { name: 'TB Settles', currency: 'BRL' }))).toBe('validation');
    });
  });

  describe('the date boundary of a cash leg, on the real clock', () => {
    it('counts a leg dated today now and a leg dated tomorrow only in the projection', async () => {
      await broker('TB Edge', 1000);
      const day = (offset: number) => addDays(toIsoDate(new Date()), offset); // the server's local day, not UTC's
      await buy({ account: 'TB Edge', asset: 'TRDA', quantity: 1, price: 10, date: day(0) });
      await buy({ account: 'TB Edge', asset: 'TRDA', quantity: 2, price: 10, date: day(1) });

      expect(await balanceOf('TB Edge')).toMatchObject({ balance: 990, buyLegs: 10 });
      expect(await balanceOf('TB Edge', day(1))).toMatchObject({ balance: 990, projectedBalance: 970 });
    });
  });

  describe('opening a position on an account that already has trade legs', () => {
    it('sets the cash so the balance equals remainingCash, counting the legs', async () => {
      await broker('TB Legs', 1000);
      await buy({ account: 'TB Legs', asset: 'TRDA', quantity: 2, price: 100, date: D(8) });
      await tool('open_position', { account: 'TB Legs', asset: 'TRDB', quantity: 3, avgCost: 10, remainingCash: 85 });
      expect((await balanceOf('TB Legs')).balance).toBe(85);
    });
  });

  describe('an opening is the first event of its position', () => {
    it('refuses a trade dated before the opening, an opening after a trade, and edits across it', async () => {
      await broker('TB Order');
      await buy({ account: 'TB Order', asset: 'TRDA', quantity: 1, price: 10, date: D(10) });
      const late = await toolError('open_position', {
        account: 'TB Order',
        asset: 'TRDA',
        quantity: 5,
        avgCost: 8,
        date: D(12),
      });
      expect(code(late)).toBe('validation');
      expect(issues(late)[0]).toContain('a buy of ZTX:TRDA on 2024-02-10 precedes the opening on 2024-02-12');

      await broker('TB Order2');
      const opened = (await tool('open_position', {
        account: 'TB Order2',
        asset: 'TRDA',
        quantity: 5,
        avgCost: 8,
        date: D(12),
      })) as { id: string };
      const early = await toolError('buy_asset', {
        account: 'TB Order2',
        asset: 'TRDA',
        quantity: 1,
        price: 10,
        date: D(10),
      });
      expect(issues(early)[0]).toContain('a buy of ZTX:TRDA on 2024-02-10 precedes the opening on 2024-02-12');

      const bought = await buy({ account: 'TB Order2', asset: 'TRDA', quantity: 1, price: 10, date: D(13) });
      const movedBuy = await toolError('update_investment_event', { id: bought.event.id, date: D(11) });
      expect(issues(movedBuy)[0]).toContain('precedes the opening on 2024-02-12');
      const movedOpening = await toolError('update_investment_event', { id: opened.id, date: D(14) });
      expect(issues(movedOpening)[0]).toContain('a buy of ZTX:TRDA on 2024-02-13 precedes the opening on 2024-02-14');
    });
  });

  describe('an edit keeps the key its event was inserted with', () => {
    it('edits a discriminated twin and still answers the original write as the stored event', async () => {
      await broker('TB Twin');
      const args = { account: 'TB Twin', asset: 'TRDA', quantity: 2, price: 10, date: D(5) };
      const plain = await buy(args);
      const twin = await buy({ ...args, discriminator: 'second lot' });
      expect(twin.created).toBe(true);

      const edited = (await tool('update_investment_event', { id: twin.event.id, note: 'noted' })) as {
        id: string;
        note: string;
      };
      expect(edited).toMatchObject({ id: twin.event.id, note: 'noted' });

      const replay = await buy({ ...args, discriminator: 'second lot' });
      expect(replay.created).toBe(false);
      expect(replay.event.id).toBe(twin.event.id);
      expect((await buy(args)).event.id).toBe(plain.event.id);
    });

    it('answers the pre-edit identity as the edited event: a discriminator records it as a new trade', async () => {
      await broker('TB Rekey');
      const args = { account: 'TB Rekey', asset: 'TRDA', quantity: 2, price: 10, date: D(5) };
      const first = await buy(args);
      await tool('update_investment_event', { id: first.event.id, quantity: 3 });

      const again = await buy(args);
      expect(again.created).toBe(false);
      expect(again.event.id).toBe(first.event.id);
      expect(again.position.quantity).toBe(3);

      const distinct = await buy({ ...args, discriminator: 'again' });
      expect(distinct.created).toBe(true);
      expect(distinct.position.quantity).toBe(5);
    });
  });

  describe('the last event of an account whose trade settled on another account', () => {
    it('gives back the remembered cash and the cash account’s balance when it is deleted', async () => {
      await broker('TB Remember', 700);
      const opened = (await tool('open_position', {
        account: 'TB Remember',
        asset: 'TRDB',
        quantity: 1,
        avgCost: 1,
        remainingCash: 85,
        date: D(6),
      })) as { id: string };
      const cashBefore = (await balanceOf('Trade Cash')).balance;
      const bought = await buy({
        account: 'TB Remember',
        asset: 'TRDA',
        quantity: 1,
        price: 30,
        date: D(7),
        cashAccount: 'Trade Cash',
      });
      expect((await balanceOf('Trade Cash')).balance).toBe(cashBefore - 30);

      expect(((await deleteEvent({ id: opened.id })) as Deleted).restoredCash).toBeUndefined();
      const deleted = (await deleteEvent({ id: bought.event.id })) as Deleted;

      expect(deleted).toEqual({ deleted: true, restoredCash: { account: 'TB Remember', initialBalance: 700 } });
      expect((await balanceOf('Trade Cash')).balance).toBe(cashBefore);
      expect(await balanceOf('TB Remember')).toMatchObject({ balance: 700 });
    });
  });
});
