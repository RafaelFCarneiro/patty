import type { IncomingMessage } from 'node:http';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Tenancy } from '../../controllers/deps.js';
import { instanceFactsOf } from '../../controllers/instance.js';
import type { InstanceFacts } from '../../models/instance.js';
import { HostingVia, LOCAL_HOSTING_SETUP, MAIN_CONNECTION, type HostingSetup } from '../../models/hosting.js';
import type { Principal } from '../../models/auth/principal.js';
import { hasScope, isReadOnlyAllowed, narrowToRead, requiredMcpScope } from '../../logic/auth/scope.js';
import { MCP_PATH } from '../../models/auth/bearer.js';
import { authErrors } from '../../models/auth/errors.js';
import { READ_SCOPE } from '../../models/auth/scope.js';
import { rejectWithChallenge } from '../http/bearer.js';
import { replyError } from '../http/respond.js';
import '../http/principal.js';
import { authInfoOf } from './auth-info.js';
import { authInfoGate } from './gate.js';
import { buildMcpServer } from './server.js';
import { toolScopesOf } from './scopes.js';

/**
 * Stateless MCP over streamable HTTP: a fresh server+transport per request.
 * Claude clients connect to POST /mcp.
 *
 * Authorization (ADR-033 §3): the auth hook has already authenticated the request and checked the route-level
 * `read` scope (config below). A `preHandler` then reads the parsed JSON-RPC body and, for a `tools/call` of a
 * write tool (any message, if the SDK is given a batch), demands `patty:write` — a short token gets a 403
 * `insufficient_scope` challenge before any tool runs. The principal then travels to the tools as `req.raw.auth`
 * (the SDK's `AuthInfo`), where `scopes.ts` checks it again.
 */
// Only `initialize` carries the server instructions, so only it reads the marker: a ping or a tool call must not
// fail because that read did.
const instanceForInitialize = async (tenancy: Tenancy, body: unknown): Promise<InstanceFacts | undefined> =>
  [body].flat().some(isInitializeRequest) ? instanceFactsOf(tenancy) : undefined;

/** `readOnly`: the connection refuses every write tool whatever the caller's scopes; its tools see read scope only. */
export type McpRouteOptions = { publicUrl?: string; readOnly?: boolean; hosting?: HostingSetup };

type ToolScopes = ReturnType<typeof toolScopesOf>;

const scopeCheck =
  (toolScopes: ToolScopes, { publicUrl, readOnly }: McpRouteOptions) =>
  async (req: FastifyRequest, reply: FastifyReply) => {
    const required = requiredMcpScope(req.body, (name) => toolScopes.get(name));
    const principal = req.principal;
    if (!principal) return rejectWithChallenge(req, reply, publicUrl, authErrors.unauthenticated);
    if (readOnly && !isReadOnlyAllowed(required)) return replyError(reply, authErrors.proxyWritesClosed);
    if (hasScope(principal.scopes, required)) return undefined;
    return rejectWithChallenge(req, reply, publicUrl, authErrors.insufficientScope(required));
  };

const toolPrincipal = (principal: Principal | undefined, readOnly: boolean): Principal | undefined =>
  principal && readOnly ? { ...principal, scopes: narrowToRead(principal.scopes) } : principal;

const originOf = (url: string): string | undefined => (URL.canParse(url) ? new URL(url).origin : undefined);

/** The proxy listener is read-only and names the origin the request arrived through; the main port is local. */
const hostingOf = (req: FastifyRequest, { readOnly = false, hosting = LOCAL_HOSTING_SETUP }: McpRouteOptions) => ({
  setup: hosting,
  connection: readOnly
    ? { via: HostingVia.enum.proxy, requestOrigin: originOf(`${req.protocol}://${req.host}`) }
    : MAIN_CONNECTION,
  readOnly,
});

export const registerMcpRoute = (
  app: FastifyInstance,
  tenancy: Tenancy,
  version: string,
  options: McpRouteOptions = {},
): void => {
  const scopeGuard = { gate: authInfoGate };
  // Built once, only to learn which scope each tool needs; the per-request server below is identical.
  const catalog = buildMcpServer(tenancy, version, scopeGuard);
  const toolScopes = toolScopesOf(catalog);

  app.post(
    MCP_PATH,
    {
      config: { scope: READ_SCOPE },
      preHandler: scopeCheck(toolScopes, options),
    },
    async (req, reply) => {
      const instance = await instanceForInitialize(tenancy, req.body);
      const server = buildMcpServer(tenancy, version, scopeGuard, instance, hostingOf(req, options));
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      // The SDK reads the caller's AuthInfo from `req.auth` and passes it to every tool as `extra.authInfo`.
      const principal = toolPrincipal(req.principal, options.readOnly ?? false);
      if (principal) (req.raw as IncomingMessage & { auth?: AuthInfo }).auth = authInfoOf(principal);
      reply.hijack();
      await server.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
      reply.raw.on('close', () => {
        void transport.close();
        void server.close();
      });
    },
  );

  // Stateless mode: no SSE stream or session to manage.
  app.get(MCP_PATH, async (_req, reply) => reply.status(405).send({ error: 'method_not_allowed' }));
  app.delete(MCP_PATH, async (_req, reply) => reply.status(405).send({ error: 'method_not_allowed' }));
};
