import { z } from 'zod';

/** How the MCP server is reached: stdio (the default, one client per process) or HTTP (Docker, the service). */
export const McpTransport = z.enum(['stdio', 'http']);
export type McpTransport = z.infer<typeof McpTransport>;
