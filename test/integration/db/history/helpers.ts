import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { historyRepo } from '../../../../src/diplomat/db/repos/history.js';
import { GateKind } from '../../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../../src/diplomat/mcp/server.js';
import { OWNER_USER_ID } from '../../../../src/models/auth/owner.js';
import { OWNER_PRINCIPAL } from '../../../../src/models/auth/principal.js';
import type { HistoryAction, HistoryChange } from '../../../../src/models/history.js';
import { buildApp, type AppContext } from '../../app-builder.js';
import { connectInProcess } from '../../mcp-in-process.js';
import { callDelete, callTool } from '../../mcp/helpers.js';

export type Recorded = { actions: HistoryAction[]; changes: HistoryChange[] };

export type Harness = {
  ctx: AppContext;
  client: Client;
  call: (name: string, args?: Record<string, unknown>) => Promise<any>;
  /** Preview, then confirm. */
  remove: (name: string, args: Record<string, unknown>) => Promise<any>;
  /** What the history gained while `act` ran. */
  recordedBy: (act: () => Promise<unknown>) => Promise<Recorded>;
  history: (userId?: string) => Promise<Recorded>;
  close: () => Promise<void>;
};

/** The product over its own database, acting as the owner through the real MCP tools. */
export const startHistoryHarness = async (): Promise<Harness> => {
  const dir = mkdtempSync(join(tmpdir(), 'patty-history-'));
  const ctx = await buildApp({ dbPath: join(dir, 'test.db') });
  const gate = async () => ({ kind: GateKind.enum.granted, principal: OWNER_PRINCIPAL });
  const { client, close } = await connectInProcess(buildMcpServer(ctx.runtime, ctx.version, { gate }));

  const history = async (userId = OWNER_USER_ID): Promise<Recorded> => {
    const repo = historyRepo(ctx.db, userId);
    return { actions: await repo.actions(), changes: await repo.changes() };
  };

  return {
    ctx,
    client,
    history,
    call: (name, args = {}) => callTool(client, { name, args }),
    remove: (name, args) => callDelete(client, { name, args }),
    recordedBy: async (act) => {
      const before = await history();
      await act();
      const after = await history();
      const known = new Set(before.actions.map((action) => action.id));
      return {
        actions: after.actions.filter((action) => !known.has(action.id)),
        changes: after.changes.slice(before.changes.length),
      };
    },
    close: async () => {
      await close();
      await ctx.app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

export const summaryOf = ({ changes }: Recorded) =>
  changes.map(({ recordType, change, detail }) => `${recordType}:${change}${detail ? ':detail' : ''}`).sort();

export const fieldOf = (change: HistoryChange | undefined, field: string) =>
  change?.fields.find((entry) => entry.field === field);
