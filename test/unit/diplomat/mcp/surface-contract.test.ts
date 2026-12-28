import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as R from 'remeda';
import { describe, expect, it } from 'vitest';
import type { Tenancy } from '../../../../src/controllers/deps.js';
import { ownerGate } from '../../../../src/diplomat/mcp/gate.js';
import { buildMcpServer } from '../../../../src/diplomat/mcp/server.js';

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
// Candidates go by the shape of their name, so a new input is caught without being listed here.
const REFERENCE_NAME = /(accounts?|cards?|category|categories)(names?)?$|^(names?|from|to)$/i;
const SAYS_ID_WORKS = /\bor id\b/i;
const NOT_A_REFERENCE = [
  // creates something, or sets its display name
  'create_account.name',
  'create_credit_card.name',
  'create_category.name',
  'create_sub_category.name',
  'create_tag.name',
  'register_asset.name',
  'update_asset.name',
  // no id form
  'save_dashboard.name',
  'delete_dashboard.name',
  'rename_dashboard.name',
  'get_workflow.name',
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
  'list_changes.from',
  'list_changes.to',
  // always rejected: a card's account is not changeable
  'update_card_transaction.account',
];

type SchemaNode = {
  description?: string;
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode | SchemaNode[];
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  allOf?: SchemaNode[];
  additionalProperties?: SchemaNode | boolean;
  $ref?: string;
  $defs?: Record<string, SchemaNode>;
};
type Visit = { node: SchemaNode; followed: string[] };
type Property = { path: string; name: string; description: string };
type ToolSchema = { name: string; inputSchema: unknown };

const resolveRef = (root: SchemaNode, ref: string): SchemaNode =>
  ref
    .split('/')
    .slice(1)
    .reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], root) as SchemaNode;

// The node and every schema describing the same value; a ref already followed on this branch ends a cycle.
const listSameValue = (root: SchemaNode, { node, followed }: Visit): Visit[] => {
  const inline = [node.items, node.anyOf, node.oneOf, node.allOf, node.additionalProperties]
    .flat()
    .filter((child) => typeof child === 'object')
    .map((child) => ({ node: child, followed }));
  const { $ref } = node;
  const referenced =
    $ref && !followed.includes($ref) ? [{ node: resolveRef(root, $ref), followed: [...followed, $ref] }] : [];
  return [{ node, followed }, ...[...inline, ...referenced].flatMap((visit) => listSameValue(root, visit))];
};

const listProperties = (root: SchemaNode, visit: Visit, prefix: string): Property[] =>
  listSameValue(root, visit).flatMap(({ node, followed }) =>
    Object.entries(node.properties ?? {}).flatMap(([name, child]) => {
      const path = `${prefix}.${name}`;
      const childVisit = { node: child, followed };
      const description = listSameValue(root, childVisit)
        .map((same) => same.node.description)
        .join(' ');
      return [{ path, name, description }, ...listProperties(root, childVisit, path)];
    }),
  );

const listSilentReferences = (tools: ToolSchema[]): string[] =>
  R.pipe(
    tools,
    R.flatMap(({ name, inputSchema }) => {
      const root = inputSchema as SchemaNode;
      return listProperties(root, { node: root, followed: [] }, name);
    }),
    R.filter(({ name, description }) => REFERENCE_NAME.test(name) && !SAYS_ID_WORKS.test(description)),
    R.map(({ path }) => path),
    R.unique(),
    R.sortBy(R.identity()),
  );

const madeUpTool = (name: string, properties: Record<string, SchemaNode>, $defs?: SchemaNode['$defs']): ToolSchema => ({
  name,
  inputSchema: { properties, $defs },
});

describe('MCP input references', () => {
  it('says that an id works on every input that takes an account, card, category or sub-category', async () => {
    const { tools } = await listSurface();

    expect(listSilentReferences(tools)).toEqual([...NOT_A_REFERENCE].sort());
  });

  it('reports a new input that leaves the id out, wherever the schema puts it', () => {
    const silent = { description: 'Account name' };
    const tools = [
      madeUpTool('new_parent', { parentCategory: silent }),
      madeUpTool('new_union', { target: { anyOf: [{ properties: { destinationAccount: silent } }, {}] } }),
      madeUpTool(
        'new_batch',
        { rows: { items: [{ items: { $ref: '#/$defs/row' } }] } },
        { row: { properties: { account: silent, children: { items: { $ref: '#/$defs/row' } } } } },
      ),
      madeUpTool('delete_something', { name: silent }),
      madeUpTool('named_after', {
        accountName: silent,
        categoryNames: { items: {}, description: 'Category names' },
        names: { items: {}, description: 'Names' },
      }),
      madeUpTool('negated', { card: { description: 'Card name, not an id' } }),
      madeUpTool('correct', {
        account: { anyOf: [{ description: 'Account name or id' }, {}] },
        accountId: { description: 'Account id' },
      }),
    ];

    expect(listSilentReferences(tools)).toEqual([
      'delete_something.name',
      'named_after.accountName',
      'named_after.categoryNames',
      'named_after.names',
      'negated.card',
      'new_batch.rows.account',
      'new_parent.parentCategory',
      'new_union.target.destinationAccount',
    ]);
  });
});
