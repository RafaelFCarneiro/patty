import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Tenancy } from '../../controllers/deps.js';
import { DEFAULT_INSTANCE, type InstanceFacts } from '../../models/instance.js';
import { documentationContext } from '../http/context.js';
import { buildOpenApiDocument } from '../http/openapi.js';
import { DASHBOARD_GUIDE_PATH, readCached } from '../http/ui-files.js';
import { buildRouteDefinitions } from '../http/routes.js';
import { createMcpContext, type McpHosting } from './context.js';
import { LOCAL_CONNECTION, LOCAL_HOSTING_SETUP } from '../../models/hosting.js';
import { MCP_SERVER_NAME, serverInstructions } from './instructions.js';
import { promptDefinitions } from './prompts.js';
import { registerDefinitions } from './register.js';
import { resourceDefinitions } from './resources.js';
import { guardScopes, type ScopeGuardOptions } from './scopes.js';
import { toolDefinitions } from './tools/index.js';
import type { ToolDefinition } from './definition.js';
import { isReadOnlyAllowed, scopeOfTool } from '../../logic/auth/scope.js';

/** Thin diplomat: MCP tools delegate to the same controllers as HTTP. Aggregation only (ADR-025) — each domain
 *  module exports its definitions, and the one generic registrar (`register.ts`) registers them. */

const LOCAL_HOSTING: McpHosting = { setup: LOCAL_HOSTING_SETUP, connection: LOCAL_CONNECTION, readOnly: false };

const isReadOnlyTool = (tool: ToolDefinition): boolean =>
  isReadOnlyAllowed(scopeOfTool(tool.config.annotations.readOnlyHint));

export const buildMcpServer = (
  tenancy: Tenancy,
  version: string,
  scopeGuard: ScopeGuardOptions,
  instance: InstanceFacts = DEFAULT_INSTANCE,
  hosting: McpHosting = LOCAL_HOSTING,
): McpServer => {
  const server = new McpServer({ name: MCP_SERVER_NAME, version }, { instructions: serverInstructions(instance) });
  guardScopes(server, scopeGuard);
  const openApiDocument = buildOpenApiDocument(buildRouteDefinitions(documentationContext(version)), version);
  const ctx = createMcpContext(tenancy, version, openApiDocument, () => readCached(DASHBOARD_GUIDE_PATH), hosting);
  registerDefinitions(server, ctx, {
    prompts: promptDefinitions,
    resources: resourceDefinitions(openApiDocument),
    tools: hosting.readOnly ? toolDefinitions.filter(isReadOnlyTool) : toolDefinitions,
  });

  return server;
};
