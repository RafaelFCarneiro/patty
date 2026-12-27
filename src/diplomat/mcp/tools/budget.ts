import { DeleteBudgetInputSchema } from '../../../models/budget.js';
import { ToolName } from '../tool-name.js';
import {
  createBudget,
  deleteBudget,
  getBudgetStatus,
  listBudgets,
  updateBudget,
} from '../../../controllers/budgets.js';
import { PeriodSchema } from '../../../models/date.js';
import { CurrencyCode } from '../../../models/money.js';
import { CreateBudgetSchema, UpdateBudgetSchema } from '../../../wire/in/budgets.js';
import * as budgetAdapters from '../../../adapters/budgets.js';
import { defineTool } from '../definition.js';
import { withPreviewSteps } from '../deletion.js';
import { fromResult, json } from '../respond.js';
import { MUTATING, READ_ONLY } from '../annotations.js';

const createBudgetDescription =
  'Set a monthly spending limit on a category or sub-category (exactly one), in one currency. It applies every ' +
  'month from startMonth (default: this month) with no end (ongoing); with endMonth it is for those months only ' +
  'and wins over an ongoing one there ("December only": both YYYY-12). A new ongoing budget ends the running one ' +
  'the month before. To change a limit use update_budget. A category budget includes its sub-categories; income ' +
  'categories are refused.';

const createBudgetTool = defineTool({
  name: ToolName.enum.create_budget,
  config: {
    annotations: MUTATING,
    title: 'Create budget',
    description: createBudgetDescription,
    inputSchema: CreateBudgetSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => createBudget(deps, args).map(budgetAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const updateBudgetTool = defineTool({
  name: ToolName.enum.update_budget,
  config: {
    annotations: MUTATING,
    title: 'Update budget',
    description:
      'Change a budget by id. A new limit applies from fromMonth (default: this month) and past months keep the ' +
      'old one; the answer is the budget holding the new limit, which may have a new id. endMonth stops it ' +
      '("stop in June": YYYY-06), null removes the end (ongoing only); startMonth says since when it applies. ' +
      'A later budget of the same target stays: delete it separately.',
    inputSchema: UpdateBudgetSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => updateBudget(deps, args).map(budgetAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const deleteBudgetTool = defineTool({
  name: ToolName.enum.delete_budget,
  config: {
    annotations: MUTATING,
    title: 'Delete budget',
    description: withPreviewSteps(
      'Delete one budget by id, past months included. To stop a budget and keep its history, set endMonth with ' +
        'update_budget instead. Idempotent: an absent id is not an error.',
    ),
    inputSchema: DeleteBudgetInputSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => deleteBudget(deps, args).map(budgetAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const listBudgetsTool = defineTool({
  name: ToolName.enum.list_budgets,
  config: {
    annotations: READ_ONLY,
    title: 'List budgets',
    description:
      'List all budgets with their months and whether each is upcoming, active or ended (no spend: use ' +
      'get_budget_status).',
    inputSchema: {},
  },
  handle: async (_args, { deps }) => {
    return json(await listBudgets(deps));
  },
});

const getBudgetStatusDescription =
  'Spend-vs-limit for a month: at most one budget per target and currency, the one that applies then, grouped ' +
  "by top-level category so a category's own budget and each of its " +
  "sub-categories' own budgets read as one coherent unit; no cross-currency total on the per-currency " +
  'lines themselves (BRL and USD never mixed there). Reports two measures against each limit: ' +
  '`effective` (cleared spend only) and `committed` (effective + pending — the earmark-aware view of ' +
  "what's already spoken for); `pending` (committed - effective) is derived for convenience. Each " +
  'measure carries `amount` and `pct` (amount / limit); both sums are expense-only, same-currency ' +
  '(income and transfers never count, even on a both-kind category); a category budget rolls up its ' +
  "sub-categories' spend, a sub-category budget measures only its own (and also counts toward its " +
  "parent's, if the parent has a budget too). `remaining` (limit - committed.amount) can go negative " +
  'when over budget — over-budget is reported, never an error. Optional displayCurrency adds a ' +
  'top-level converted block: a read-time grand total of committed spend across every budgeted ' +
  "category's currency, converted against currency_rates (as_of-stamped, stale-flagged; a currency " +
  'with no rate to displayCurrency is listed in converted.excluded and left out of the total, never ' +
  'fabricated). A spend row counted toward both a sub-category budget and its rolled-up parent budget ' +
  'contributes to this total once, not twice. Per-currency/per-category lines are unaffected either way.';

const getBudgetStatusTool = defineTool({
  name: ToolName.enum.get_budget_status,
  config: {
    annotations: READ_ONLY,
    title: 'Get budget status',
    description: getBudgetStatusDescription,
    inputSchema: {
      ...PeriodSchema.shape,
      displayCurrency: CurrencyCode.optional().describe(
        'Also return a converted grand total of committed spend in this currency',
      ),
    },
  },
  handle: async (args, { deps }) => {
    return json(await getBudgetStatus(deps, args, args.displayCurrency));
  },
});

export const budgetTools = [createBudgetTool, updateBudgetTool, deleteBudgetTool, listBudgetsTool, getBudgetStatusTool];
