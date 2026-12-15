import { createServer, type AddressInfo, type Server } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildProxyApp, openProxyListener, type ProxyListenerConfig } from '../../../src/composition/proxy.js';
import { MCP_PRM_PATH, PRM_WELL_KNOWN_PATH } from '../../../src/models/auth/bearer.js';
import { AUTH_MESSAGES } from '../../../src/models/auth/message.js';
import { AuthMode } from '../../../src/models/auth/mode.js';
import { PROXY_PORT_ENV_VAR, ProxyPortUnavailableCode } from '../../../src/models/proxy-listener.js';
import type { AppContext } from '../app-builder.js';
import {
  bearer,
  claimOwner,
  INITIALIZE_REQUEST,
  LOOPBACK_ORIGIN,
  MCP_HEADERS,
  mintToken,
  toolCall,
  useAuthApp,
} from '../auth/helpers.js';

const createApp = useAuthApp();

const PUBLIC_URL = 'https://patty.tailnet.ts.net';
const LISTENER: ProxyListenerConfig = { port: 0, publicUrl: PUBLIC_URL, trustProxy: 'loopback' };
const ACCOUNT = { name: 'Checking', type: 'checking', currency: 'USD', initialBalance: 0 };

const opened: FastifyInstance[] = [];
const blockers: Server[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(opened.splice(0).map((app) => app.close()));
  await Promise.all(blockers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

const requiredAuthOf = (ctx: AppContext) => {
  if (ctx.auth.mode !== AuthMode.enum.required) throw new Error('auth is disabled in this app');
  return ctx.auth;
};

/** The proxy app on a real loopback socket: the MCP transport streams through node's own request and response. */
const serveProxy = async (ctx: AppContext): Promise<string> => {
  const app = buildProxyApp(ctx.runtime, ctx.version, requiredAuthOf(ctx), LISTENER, false);
  opened.push(app);
  await app.listen({ port: 0, host: '127.0.0.1' });
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
};

const ownerWithToken = async (access: 'read' | 'write' = 'write') => {
  const ctx = await createApp();
  const cookie = await claimOwner(ctx);
  const { token } = await mintToken(ctx, cookie, { access });
  return { ctx, cookie, token, base: await serveProxy(ctx) };
};

const postMcp = async (base: string, token: string, body: unknown) => {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS, ...bearer(token) },
    body: JSON.stringify(body),
  });
  return { status: res.status, challenge: res.headers.get('www-authenticate'), text: await res.text() };
};

const accountNames = async (ctx: AppContext, token: string): Promise<string[]> => {
  const res = await ctx.app.inject({ method: 'GET', url: '/api/accounts', headers: bearer(token) });
  return (res.json() as { name: string }[]).map(({ name }) => name);
};

describe('the proxy listener serves MCP and its discovery only', () => {
  it('a token initializes and calls a read tool', async () => {
    const { base, token } = await ownerWithToken();
    expect((await postMcp(base, token, INITIALIZE_REQUEST)).status).toBe(200);
    const list = await postMcp(base, token, toolCall('list_accounts'));
    expect(list.status).toBe(200);
    expect(list.text).toContain('"result"');
  });

  it('answers what the proxy forwards: its published Host and forwarding headers', async () => {
    const { base, token } = await ownerWithToken();
    const forwarded = {
      host: new URL(PUBLIC_URL).host,
      'x-forwarded-for': '100.101.102.103',
      'x-forwarded-proto': 'https',
    };
    const mcp = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...MCP_HEADERS, ...bearer(token), ...forwarded },
      body: JSON.stringify(toolCall('list_accounts')),
    });
    expect(mcp.status).toBe(200);
    expect((await fetch(`${base}/ui`, { headers: forwarded, redirect: 'manual' })).status).toBe(404);
  });

  it.each([PRM_WELL_KNOWN_PATH, MCP_PRM_PATH])('serves %s naming PUBLIC_URL', async (path) => {
    const { base } = await ownerWithToken();
    const res = await fetch(`${base}${path}`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { resource: string }).resource).toBe(`${PUBLIC_URL}/mcp`);
  });

  it('challenges a call with no credential, pointing at PUBLIC_URL', async () => {
    const { base } = await ownerWithToken();
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: MCP_HEADERS,
      body: JSON.stringify(INITIALIZE_REQUEST),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${PUBLIC_URL}${MCP_PRM_PATH}"`);
  });

  it.each(['/api/accounts', '/ui', '/ui/login', '/ui/setup', '/ui/access/tokens', '/openapi.json', '/nothing'])(
    'is a plain 404 at %s, even with a valid token',
    async (path) => {
      const { base, token } = await ownerWithToken();
      const res = await fetch(`${base}${path}`, { headers: bearer(token), redirect: 'manual' });
      expect(res.status).toBe(404);
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('www-authenticate')).toBeNull();
    },
  );
});

describe('the proxy listener is read-only while its write conditions are open', () => {
  it.each(['create_account', 'delete_account', 'set_locale', 'save_dashboard', 'no_such_tool'])(
    'refuses %s with a write token, naming the rule, before the tool runs',
    async (name) => {
      const { ctx, base, token } = await ownerWithToken('write');
      const res = await postMcp(base, token, toolCall(name, name === 'create_account' ? ACCOUNT : { name: 'x' }));
      expect(res.status).toBe(403);
      expect(JSON.parse(res.text)).toEqual({
        error: { code: 'proxy_writes_closed', hint: AUTH_MESSAGES.proxyWritesClosed },
      });
      expect(await accountNames(ctx, token)).toEqual([]);
    },
  );

  it('names the same rule to a read token, ahead of its missing scope', async () => {
    const { base, token } = await ownerWithToken('read');
    const res = await postMcp(base, token, toolCall('create_account', ACCOUNT));
    expect(res.status).toBe(403);
    expect(JSON.parse(res.text)).toMatchObject({ error: { code: 'proxy_writes_closed' } });
  });

  it('refuses a batch that holds one write call as a whole', async () => {
    const { ctx, base, token } = await ownerWithToken('write');
    const res = await postMcp(base, token, [toolCall('list_accounts', {}, 2), toolCall('create_account', ACCOUNT, 3)]);
    expect(res.status).toBe(403);
    expect(await accountNames(ctx, token)).toEqual([]);
  });

  it('leaves the main port writable with the same token', async () => {
    const { ctx, token } = await ownerWithToken('write');
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/accounts',
      headers: bearer(token),
      payload: ACCOUNT,
    });
    expect(res.statusCode).toBe(201);
    expect(await accountNames(ctx, token)).toEqual(['Checking']);
  });
});

describe('opening the proxy listener', () => {
  const config = (port: number) => ({ PROXY_LISTENER: { ...LISTENER, port } });

  it('stays closed while no owner exists, and says how to open it', async () => {
    const ctx = await createApp();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const opening = await openProxyListener(ctx.runtime, ctx.version, ctx.auth, config(0), LOOPBACK_ORIGIN);
    expect(opening._unsafeUnwrap()).toBeNull();
    const line = logged.mock.calls.flat().join('\n');
    expect(line).toContain(`${PROXY_PORT_ENV_VAR}=0`);
    expect(line).toContain(`${LOOPBACK_ORIGIN}/ui/setup`);
  });

  it('does nothing when no proxy port is configured', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const opening = await openProxyListener(
      ctx.runtime,
      ctx.version,
      ctx.auth,
      { PROXY_LISTENER: undefined },
      LOOPBACK_ORIGIN,
    );
    expect(opening._unsafeUnwrap()).toBeNull();
  });

  it('opens on loopback once the owner exists, and announces both addresses', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const listener = (
      await openProxyListener(ctx.runtime, ctx.version, ctx.auth, config(0), LOOPBACK_ORIGIN)
    )._unsafeUnwrap();
    if (listener === null) throw new Error('the proxy listener did not open');
    opened.push(listener);
    expect((listener.server.address() as AddressInfo).address).toBe('127.0.0.1');
    expect(logged.mock.calls.flat().join('\n')).toContain(`${PUBLIC_URL}/mcp`);
  });

  it('warns once it opens without TRUST_PROXY, naming the value for a proxy on this machine', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const untrusted = { PROXY_LISTENER: { ...LISTENER, trustProxy: undefined } };
    const listener = (
      await openProxyListener(ctx.runtime, ctx.version, ctx.auth, untrusted, LOOPBACK_ORIGIN)
    )._unsafeUnwrap();
    if (listener === null) throw new Error('the proxy listener did not open');
    opened.push(listener);
    expect(logged.mock.calls.flat().join('\n')).toContain('TRUST_PROXY=loopback');
  });

  it('does not warn when TRUST_PROXY is set', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const listener = (
      await openProxyListener(ctx.runtime, ctx.version, ctx.auth, config(0), LOOPBACK_ORIGIN)
    )._unsafeUnwrap();
    if (listener === null) throw new Error('the proxy listener did not open');
    opened.push(listener);
    expect(logged.mock.calls.flat().join('\n')).not.toContain('TRUST_PROXY is unset');
  });

  it('refuses a port that is taken, naming the port and the setting', async () => {
    const ctx = await createApp();
    await claimOwner(ctx);
    const blocker = createServer();
    blockers.push(blocker);
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const taken = (blocker.address() as AddressInfo).port;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const opening = await openProxyListener(ctx.runtime, ctx.version, ctx.auth, config(taken), LOOPBACK_ORIGIN);
    expect(opening._unsafeUnwrapErr()).toMatchObject({
      code: ProxyPortUnavailableCode.enum.proxy_port_unavailable,
      port: taken,
    });
  });
});
