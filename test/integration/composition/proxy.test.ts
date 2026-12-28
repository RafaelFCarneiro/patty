import { createServer, type AddressInfo, type Server } from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildProxyApp, openProxyListener, type ProxyListenerConfig } from '../../../src/composition/proxy.js';
import { HEALTH_PATH } from '../../../src/diplomat/http/auth-paths.js';
import { reportedVersion } from '../../../src/diplomat/service/health.js';
import { registerAuthHook } from '../../../src/diplomat/http/hooks/auth.js';
import { registerMcpRoute } from '../../../src/diplomat/mcp/route.js';
import { MESSAGES } from '../../../src/logic/hosting.js';
import { HostingVia } from '../../../src/models/hosting.js';
import { MCP_PRM_PATH, PRM_WELL_KNOWN_PATH } from '../../../src/models/auth/bearer.js';
import { AUTH_MESSAGES } from '../../../src/models/auth/message.js';
import { AuthMode } from '../../../src/models/auth/mode.js';
import { PROXY_PORT_ENV_VAR, ProxyPortUnavailableCode } from '../../../src/models/proxy-listener.js';
import { SERVICE_RESTARTING_CODE, SERVICE_RESTARTING_STATUS } from '../../../src/models/service.js';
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
      'x-forwarded-host': new URL(PUBLIC_URL).host,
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

  it('answers its health without a credential, naming the version it runs', async () => {
    const { ctx, base } = await ownerWithToken();
    const res = await fetch(`${base}${HEALTH_PATH}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ version: ctx.version });
    expect(await reportedVersion(`${base}${HEALTH_PATH}`)).toBe(ctx.version);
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

  it.each([
    '/api/accounts',
    '/ui',
    '/ui/login',
    '/ui/setup',
    '/ui/access/tokens',
    '/ui/frame/overview',
    '/ui/assets/patty.js',
    '/ui/assets/favicon.ico',
    '/ui/assets/patty-icon-180.png',
    '/ui/assets/bridge-allowlist.json',
    '/ui/assets/dashboards/tags.js',
    '/ui/assets/vendor/chart.js/chart.umd.min.js',
    '/openapi.json',
    '/nothing',
  ])('is a plain 404 at %s, even with a valid token', async (path) => {
    const { base, token } = await ownerWithToken();
    const res = await fetch(`${base}${path}`, { headers: bearer(token), redirect: 'manual' });
    expect(res.status).toBe(404);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('www-authenticate')).toBeNull();
  });
});

describe('the proxy listener is read-only while its write conditions are open', () => {
  it('lists read tools only, check_hosting among them', async () => {
    const { base, token } = await ownerWithToken('write');
    const res = await postMcp(base, token, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const tools = (JSON.parse(res.text) as { result: { tools: { name: string; annotations: unknown }[] } }).result
      .tools;
    expect(tools.map(({ name }) => name)).toContain('check_hosting');
    expect(tools.map(({ name }) => name)).toContain('list_changes');
    expect(tools.map(({ name }) => name)).not.toContain('create_account');
    expect(tools.map(({ name }) => name)).not.toContain('set_locale');
    expect(tools.filter(({ annotations }) => (annotations as { readOnlyHint: boolean }).readOnlyHint !== true)).toEqual(
      [],
    );
  });

  it('answers list_changes to a read token', async () => {
    const { base, token } = await ownerWithToken('read');
    const res = await postMcp(base, token, toolCall('list_changes'));
    expect(res.status).toBe(200);
    expect(res.text).toContain('items');
  });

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

describe('the proxy listener in the background service', () => {
  it('refuses a tool call with 503 when the guard says so, leaving the handshake alone', async () => {
    const ctx = await createApp();
    const cookie = await claimOwner(ctx);
    const { token } = await mintToken(ctx, cookie);
    const app = buildProxyApp(ctx.runtime, ctx.version, requiredAuthOf(ctx), LISTENER, false, async () => true);
    opened.push(app);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    expect((await postMcp(base, token, INITIALIZE_REQUEST)).status).toBe(200);
    const refused = await postMcp(base, token, toolCall('list_accounts'));
    expect(refused.status).toBe(SERVICE_RESTARTING_STATUS);
    expect(refused.text).toContain(SERVICE_RESTARTING_CODE);
  });
});

describe('check_hosting through the proxy listener', () => {
  type Report = {
    via: string;
    checks: { item: string; status: string; message: string }[];
    openWriteConditions: string[];
  };
  const hostingOver = async (base: string, token: string, headers: Record<string, string> = {}): Promise<Report> => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...MCP_HEADERS, ...bearer(token), ...headers },
      body: JSON.stringify(toolCall('check_hosting')),
    });
    const body = JSON.parse(await res.text()) as { result: { content: { text: string }[] } };
    return JSON.parse(body.result.content[0]?.text ?? '') as Report;
  };
  const statusOf = (report: Report, item: string) => report.checks.find((check) => check.item === item)?.status;

  it('is all ok when the request arrives through PUBLIC_URL, as Tailscale Serve forwards it', async () => {
    const { base, token } = await ownerWithToken('read');
    const report = await hostingOver(base, token, {
      'x-forwarded-host': new URL(PUBLIC_URL).host,
      'x-forwarded-proto': 'https',
    });
    expect(report.via).toBe('proxy');
    expect(report.checks.map(({ status }) => status)).toEqual(report.checks.map(() => 'ok'));
    expect(report.openWriteConditions).toEqual(['dashboards_sandboxed']);
  });

  it('warns when the proxy forwarded another host than PUBLIC_URL', async () => {
    const { base, token } = await ownerWithToken('read');
    const report = await hostingOver(base, token, { 'x-forwarded-host': 'other.example' });
    expect(statusOf(report, 'public_url')).toBe('warn');
  });

  it('is ok when the proxy forwarded no host, so the request names only the loopback listener', async () => {
    const { base, token } = await ownerWithToken('read');
    // `base` is the listener's own 127.0.0.1 address, which is what a proxy that forwards no Host leaves behind.
    const check = (await hostingOver(base, token)).checks.find(({ item }) => item === 'public_url');
    expect(check).toMatchObject({ status: 'ok', message: MESSAGES.arrivalUnknown('127.0.0.1', PUBLIC_URL) });
  });

  it('reports a proxy route as the proxy even when it accepts writes, and runs the arrival check', async () => {
    const { ctx, token } = await ownerWithToken('write');
    const app = Fastify({ logger: false, trustProxy: LISTENER.trustProxy });
    opened.push(app);
    registerAuthHook(app, requiredAuthOf(ctx));
    registerMcpRoute(app, ctx.runtime, ctx.version, {
      publicUrl: PUBLIC_URL,
      via: HostingVia.enum.proxy,
      readOnly: false,
      hosting: { authRequired: true, proxy: LISTENER },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const report = await hostingOver(base, token, { 'x-forwarded-host': 'other.example' });
    expect(report.via).toBe('proxy');
    expect(statusOf(report, 'public_url')).toBe('warn');
    const listed = await postMcp(base, token, { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} });
    expect(listed.text).toContain('"create_account"');
  });

  it('answers on the main port over MCP as the main port, which still lists write tools', async () => {
    const { ctx, token } = await ownerWithToken('read');
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const main = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
    expect((await hostingOver(main, token)).via).toBe('main');
    const listed = await postMcp(main, token, { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} });
    expect(listed.text).toContain('"create_account"');
  });

  it('answers on the main port from the configuration only, over REST', async () => {
    const { ctx, token } = await ownerWithToken('read');
    const res = await ctx.app.inject({ method: 'GET', url: '/api/hosting', headers: bearer(token) });
    expect(res.statusCode).toBe(200);
    const report = res.json() as Report;
    expect(report.via).toBe('main');
    expect(statusOf(report, 'auth')).toBe('ok');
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
