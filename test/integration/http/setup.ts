import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll } from 'vitest';
import type { Deps, RunEffects } from '../../../src/controllers/deps.js';
import { buildApp, type AppContext } from '../app-builder.js';

const PRECONDITION_REQUIRED = 428;

export const setupHttpTest = () => {
  let ctx: AppContext | undefined;
  let tmpDir: string | undefined;

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'patty-http-test-'));
    ctx = await buildApp({ dbPath: join(tmpDir, 'test.db') });
    await ctx.app.ready();
  });

  afterAll(async () => {
    await ctx?.app.close();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  const inject = (opts: InjectOptions): Promise<LightMyRequestResponse> => ctx!.app.inject(opts);
  // A delete as a client makes it: the request answers 428 with the preview, and the same request with the preview's
  // confirmation in its body deletes. A request refused before any preview answers as `inject` does.
  const injectDelete = async (opts: InjectOptions): Promise<LightMyRequestResponse> => {
    const preview = await inject(opts);
    if (preview.statusCode !== PRECONDITION_REQUIRED) return preview;
    const payload = { ...(opts.payload as object | undefined), confirmation: preview.json().confirmation };
    return inject({ ...opts, payload });
  };
  // Only needed by domains with no REST write route to seed fixtures through (e.g. budgets,
  // whose create/update/delete tools stay MCP-only) — every other test seeds via `inject` alone.
  const getDeps = (): Deps => ctx!.deps;
  const getRunEffects = (): RunEffects => ctx!.runEffects;
  const setClock = (clock: () => Date): (() => void) => ctx!.setClock(clock);
  return { inject, injectDelete, getDeps, getRunEffects, setClock };
};
