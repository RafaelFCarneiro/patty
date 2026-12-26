import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import type { Tenancy } from '../../../../src/controllers/deps.js';
import { ownerGate } from '../../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../../src/diplomat/mcp/server.js';
import { ToolName } from '../../../../src/diplomat/mcp/tool-name.js';

const listSurface = async () => {
  const server = buildMcpServer({} as Tenancy, '0.0.0-test', { gate: ownerGate });
  const client = new Client({ name: 'surface-contract', version: '0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const surface = {
    tools: (await client.listTools()).tools,
    resources: (await client.listResources()).resources,
    resourceTemplates: (await client.listResourceTemplates()).resourceTemplates,
    prompts: (await client.listPrompts()).prompts,
  };
  await client.close();
  return surface;
};

// Freezes the MCP contract: any diff here is a behavior change, not a refactor.
describe('MCP surface contract', () => {
  it('lists exactly the committed tools, resources, templates and prompts', async () => {
    await expect(JSON.stringify(await listSurface(), null, 2)).toMatchFileSnapshot('__snapshots__/surface.json');
  });
});

// An agent reads only the descriptions, and the id is its way out where two names cannot be told apart.
const REFERENCE_PROPERTIES = new Set([
  'account',
  'card',
  'category',
  'subCategory',
  'paymentAccount',
  'cashAccount',
  'from',
  'to',
]);
// Elsewhere `name` creates something or has no id form.
const TOOLS_REFERENCING_BY_NAME = new Set<string>([
  ToolName.enum.update_account,
  ToolName.enum.delete_account,
  ToolName.enum.update_credit_card,
  ToolName.enum.delete_category,
  ToolName.enum.delete_sub_category,
]);
const NOT_A_REFERENCE = [
  // always rejected: a card's account is not changeable
  'update_card_transaction.account',
  // currency codes
  'set_exchange_rate.from',
  'set_exchange_rate.to',
  'set_exchange_rates.rates.from',
  'set_exchange_rates.rates.to',
  // date ranges
  'search_transactions.from',
  'search_transactions.to',
  'aggregate_spending.from',
  'aggregate_spending.to',
];

type SchemaNode = { description?: string; properties?: Record<string, SchemaNode>; items?: SchemaNode };
type Property = { tool: string; path: string; name: string; description: string };

const listProperties = (tool: string, node: SchemaNode, prefix = tool): Property[] =>
  Object.entries(node.properties ?? {}).flatMap(([name, child]) => {
    const path = `${prefix}.${name}`;
    return [
      { tool, path, name, description: child.description ?? '' },
      ...listProperties(tool, child.items ?? child, path),
    ];
  });

const isReference = ({ tool, name }: Property): boolean =>
  REFERENCE_PROPERTIES.has(name) || (name === 'name' && TOOLS_REFERENCING_BY_NAME.has(tool));

describe('MCP input references', () => {
  it('says that an id works on every input that takes an account, card, category or sub-category', async () => {
    const { tools } = await listSurface();
    const silent = tools
      .flatMap((tool) => listProperties(tool.name, tool.inputSchema as SchemaNode))
      .filter((property) => isReference(property) && !/\bid\b/.test(property.description))
      .map((property) => property.path);

    expect(silent.sort()).toEqual([...NOT_A_REFERENCE].sort());
  });
});
