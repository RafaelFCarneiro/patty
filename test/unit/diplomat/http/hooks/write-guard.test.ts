import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { isWriteRequest, registerWriteGuard } from '../../../../../src/diplomat/http/hooks/write-guard.js';
import { MCP_PATH } from '../../../../../src/models/auth/bearer.js';
import {
  SERVICE_RESTARTING_CODE,
  SERVICE_RESTARTING_MESSAGE,
  SERVICE_RESTARTING_STATUS,
} from '../../../../../src/models/service.js';

const request = (method: string, url: string, body: unknown = undefined) => ({ method, body, routeOptions: { url } });
const CALL = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_accounts' } };
const LIST = { jsonrpc: '2.0', id: 2, method: 'tools/list' };

describe('isWriteRequest', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('lets a %s through as a read', (method) => {
    expect(isWriteRequest(request(method, '/api/accounts') as never)).toBe(false);
  });

  it.each(['POST', 'PATCH', 'DELETE'])('counts a REST %s as a write', (method) => {
    expect(isWriteRequest(request(method, '/api/accounts') as never)).toBe(true);
  });

  it('counts an MCP tool call as a write, alone or in a batch, and nothing else on MCP', () => {
    expect(isWriteRequest(request('POST', MCP_PATH, CALL) as never)).toBe(true);
    expect(isWriteRequest(request('POST', MCP_PATH, [LIST, CALL]) as never)).toBe(true);
    expect(isWriteRequest(request('POST', MCP_PATH, LIST) as never)).toBe(false);
    expect(isWriteRequest(request('POST', MCP_PATH, 'not json') as never)).toBe(false);
  });
});

describe('registerWriteGuard', () => {
  const appWith = (guard: (() => Promise<boolean>) | undefined) => {
    const app = Fastify({ logger: false });
    registerWriteGuard(app, guard);
    app.get('/api/accounts', async () => []);
    app.post('/api/accounts', async () => ({ created: true }));
    return app;
  };

  it('answers a refused write with a 503 that names no command, without running the route', async () => {
    const app = appWith(async () => true);
    const res = await app.inject({ method: 'POST', url: '/api/accounts', payload: {} });
    expect(res.statusCode).toBe(SERVICE_RESTARTING_STATUS);
    expect(res.json()).toEqual({ error: { code: SERVICE_RESTARTING_CODE, message: SERVICE_RESTARTING_MESSAGE } });
  });

  it('never asks the guard for a read', async () => {
    const guard = vi.fn(async () => true);
    expect((await appWith(guard).inject({ method: 'GET', url: '/api/accounts' })).statusCode).toBe(200);
    expect(guard).not.toHaveBeenCalled();
  });

  it('lets a write through when the guard allows it, and does nothing without a guard', async () => {
    expect(
      (await appWith(async () => false).inject({ method: 'POST', url: '/api/accounts', payload: {} })).json(),
    ).toEqual({ created: true });
    expect((await appWith(undefined).inject({ method: 'POST', url: '/api/accounts', payload: {} })).statusCode).toBe(
      200,
    );
  });
});
