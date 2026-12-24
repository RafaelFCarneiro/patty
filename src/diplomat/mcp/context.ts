import type { OpenAPIObject } from 'openapi3-ts/oas30';
import { scopedFor, type Scoped, type Tenancy } from '../../controllers/deps.js';
import type { Principal } from '../../models/auth/principal.js';
import type { HostingConnection, HostingSetup } from '../../models/hosting.js';
import { LOG_PREFIX } from '../../models/package.js';

/** Shared MCP edge context (ADR-025) — built once in `server.ts`, passed to every register module
 *  so a domain's tools/resources/prompts don't each carry the full parameter list. */
export type McpContext = {
  version: string;
  openApiDocument: OpenAPIObject;
  dashboardGuide: () => Promise<string>;
  as: (extra: unknown) => Scoped;
  /** Instance-wide facts the hosting check and status read; no principal is needed to ask. */
  tenancy: Pick<Tenancy, 'ownerClaimed' | 'service' | 'webPage'>;
  hosting: McpHosting;
};

/** How this server is reached: the configured setup, the connection asking, and whether it lists read tools only. */
export type McpHosting = { setup: HostingSetup; connection: HostingConnection; readOnly: boolean };

export type CallerExtra = { principal: Principal };

export const MISSING_CALLER_MESSAGE = `${LOG_PREFIX} an MCP callback reached user data without an authenticated principal`;

/** Throws without a principal rather than defaulting to anyone. */
export const callerOf = (extra: unknown): Principal => {
  const principal = (extra as Partial<CallerExtra> | undefined)?.principal;
  if (principal === undefined) throw new Error(MISSING_CALLER_MESSAGE);
  return principal;
};

export const createMcpContext = (
  tenancy: Tenancy,
  version: string,
  openApiDocument: OpenAPIObject,
  dashboardGuide: McpContext['dashboardGuide'],
  hosting: McpHosting,
): McpContext => ({
  version,
  openApiDocument,
  dashboardGuide,
  tenancy,
  hosting,
  as: (extra) => scopedFor(tenancy, callerOf(extra)),
});
