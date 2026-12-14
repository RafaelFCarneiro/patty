import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerGate } from '../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../src/diplomat/mcp/server.js';
import { buildApp, type AppContext } from '../app-builder.js';
import { connectInProcess } from '../mcp-in-process.js';
import { callTool, callToolRefusal } from './helpers.js';

let tmpDir: string;
let ctx: AppContext;
let client: Client;
let close: () => Promise<void>;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'patty-unknown-arguments-'));
  ctx = await buildApp({ dbPath: join(tmpDir, 'test.db') });
  await ctx.app.ready();
  ({ client, close } = await connectInProcess(buildMcpServer(ctx.runtime, ctx.version, { gate: ownerGate })));
});

afterAll(async () => {
  await close();
  await ctx.app.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

const ACCOUNT = { name: 'Strict args', type: 'checking', currency: 'USD', initialBalance: 10 };
const namesTheKey = (key: string) => new RegExp(`Unrecognized key: "${key}"`);

describe('MCP > a tool argument the tool does not take', () => {
  it('a write with a misspelled field is refused, naming it, and stores nothing', async () => {
    expect(await callToolRefusal(client, { name: 'create_account', args: { ...ACCOUNT, curency: 'BRL' } })).toMatch(
      namesTheKey('curency'),
    );
    const accounts = (await callTool(client, { name: 'list_accounts' })) as Array<{ name: string }>;
    expect(accounts.map((account) => account.name)).not.toContain(ACCOUNT.name);
  });

  it('a read with a misspelled filter is refused instead of answering unfiltered', async () => {
    expect(await callToolRefusal(client, { name: 'search_transactions', args: { categry: 'Food' } })).toMatch(
      namesTheKey('categry'),
    );
  });

  it('a tool that takes no arguments refuses one too', async () => {
    expect(await callToolRefusal(client, { name: 'list_currencies', args: { code: 'USD' } })).toMatch(
      namesTheKey('code'),
    );
  });

  it('known arguments still decode', async () => {
    await callTool(client, { name: 'create_account', args: ACCOUNT });
    const accounts = (await callTool(client, { name: 'list_accounts' })) as Array<{ name: string }>;
    expect(accounts.map((account) => account.name)).toContain(ACCOUNT.name);
  });
});
