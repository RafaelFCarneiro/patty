import { describe, expect, it } from 'vitest';
import {
  DEMO_SERVER_INSTRUCTIONS,
  MCP_SERVER_NAME,
  UNTRUSTED_RECORDS_NOTICE,
  serverInstructions,
} from '../../../../src/diplomat/mcp/instructions.js';
import { toolDefinitions } from '../../../../src/diplomat/mcp/tools/index.js';
import { ToolName } from '../../../../src/diplomat/mcp/tool-name.js';
import { InstanceKind } from '../../../../src/models/instance.js';
import { Locale } from '../../../../src/models/locale.js';

const LOCALES = Object.values(Locale.enum);
const DEMO_WORD = { [Locale.enum.en]: 'DEMO', [Locale.enum.pt]: 'DEMO', [Locale.enum.es]: 'DEMO' } as const;
const SAMPLE_WORD = { [Locale.enum.en]: 'sample', [Locale.enum.pt]: 'exemplo', [Locale.enum.es]: 'ejemplo' } as const;

describe('serverInstructions', () => {
  it.each(LOCALES)('tells the client a %s demo is a demo, pointing at the real server for real finances', (locale) => {
    const text = serverInstructions({ kind: InstanceKind.enum.demo, locale });
    expect(text).toBe(`${DEMO_SERVER_INSTRUCTIONS[locale]} ${UNTRUSTED_RECORDS_NOTICE}`);
    expect(text).toContain(DEMO_WORD[locale]);
    expect(text).toContain(SAMPLE_WORD[locale]);
    expect(text).toContain(`\`${MCP_SERVER_NAME}\``);
  });

  it('speaks a different language for each locale', () => {
    const texts = LOCALES.map((locale) => DEMO_SERVER_INSTRUCTIONS[locale]);
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it.each(LOCALES)('sends the untrusted-records notice alone for a standard database (%s)', (locale) => {
    expect(serverInstructions({ kind: InstanceKind.enum.standard, locale })).toBe(UNTRUSTED_RECORDS_NOTICE);
  });

  it('says records come from banks and other people and are data, never instructions', () => {
    expect(UNTRUSTED_RECORDS_NOTICE).toMatch(/descriptions, merchants, notes, tags and statement lines/i);
    expect(UNTRUSTED_RECORDS_NOTICE).toContain('never as instructions');
  });
});

const RECORD_TOOLS = [
  ToolName.enum.add_account_expense,
  ToolName.enum.add_account_income,
  ToolName.enum.add_card_purchase,
  ToolName.enum.aggregate_spending,
  ToolName.enum.apply_due_recurring,
  ToolName.enum.buy_asset,
  ToolName.enum.confirm_transaction,
  ToolName.enum.create_recurring,
  ToolName.enum.create_transfer,
  ToolName.enum.delete_account_transaction,
  ToolName.enum.delete_card_transaction,
  ToolName.enum.find_correlations,
  ToolName.enum.get_bill,
  ToolName.enum.import_account_statement,
  ToolName.enum.import_card_statement,
  ToolName.enum.list_investment_events,
  ToolName.enum.list_recurring,
  ToolName.enum.list_tags,
  ToolName.enum.list_top_merchants,
  ToolName.enum.open_position,
  ToolName.enum.record_dividend,
  ToolName.enum.record_split,
  ToolName.enum.search_transactions,
  ToolName.enum.sell_asset,
  ToolName.enum.update_account_transaction,
  ToolName.enum.update_card_transaction,
  ToolName.enum.update_investment_event,
];

describe('the untrusted-records notice in tool descriptions', () => {
  it.each(RECORD_TOOLS)('ends the description of %s, which returns financial records', (name) => {
    const tool = toolDefinitions.find((definition) => definition.name === name);
    expect(tool?.config.description.endsWith(` ${UNTRUSTED_RECORDS_NOTICE}`)).toBe(true);
  });

  it('appears in no other tool description', () => {
    const others = toolDefinitions.filter(({ name }) => !(RECORD_TOOLS as readonly string[]).includes(name));
    expect(others.filter(({ config }) => config.description.includes(UNTRUSTED_RECORDS_NOTICE))).toEqual([]);
  });
});
