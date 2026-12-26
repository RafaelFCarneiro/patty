import * as R from 'remeda';
import { ToolName } from '../tool-name.js';
import { deleteDashboard, listDashboards, renameDashboard, saveDashboard } from '../../../controllers/dashboards.js';
import {
  DeleteDashboardInputSchema,
  FRAGMENT_SHAPE,
  RenameDashboardSchema,
  SaveDashboardSchema,
  BUILT_IN_PAGE_ATTRIBUTE,
} from '../../../models/dashboard.js';
import { FRAME_API_RULES, READ_WITH_PATTY_GET } from '../../../models/dashboard-bridge.js';
import * as dashboardAdapters from '../../../adapters/dashboards.js';
import { defineTool } from '../definition.js';
import { withPreviewSteps } from '../deletion.js';
import { fromResult, json } from '../respond.js';
import { MUTATING, READ_ONLY } from '../annotations.js';

const blockedNames = FRAME_API_RULES.map(({ api }) => api).join(', ');
const replacementCalls = R.unique(FRAME_API_RULES.map(({ replacement }) => replacement)).join('; ');

const saveDashboardDescription =
  `Call ${ToolName.enum.get_dashboard_guide} and ${ToolName.enum.get_api_contract} first: the guide holds the rules, ` +
  'the contract the routes to read from. ' +
  `Create or override a named dashboard as ${FRAGMENT_SHAPE}. It renders at GET /ui/:name. ` +
  'Upsert semantics — saving to an existing name replaces it immediately, no rebuild or restart ' +
  'needed. CRITICAL: the fragment must NEVER embed financial data, secrets, or tokens inline — ' +
  `render layout/styling only and ${READ_WITH_PATTY_GET}(path, query) from the documented /api ` +
  'endpoints on load, so the dashboard is always live and safe to share. A saved dashboard runs in a sandboxed ' +
  `frame with no network, cookie or storage of its own: ${blockedNames} do not work there; ` +
  `use ${replacementCalls} instead. Rejected (validation error) if the content is empty, still ` +
  'carries a full <!doctype>/<html> document root, an external <script src> reference (the shell already loads ' +
  'Chart.js once — a fragment carries zero external references of its own), is a copy of a built-in page (a tag ' +
  `carrying ${BUILT_IN_PAGE_ATTRIBUTE}), an inline <script> has a syntax ` +
  'error, or a script visibly uses one of the names above (the error names the call that replaces it) — fix the ' +
  'reported issue and save again.';

const saveDashboardTool = defineTool({
  name: ToolName.enum.save_dashboard,
  config: {
    annotations: MUTATING,
    title: 'Save dashboard',
    description: saveDashboardDescription,
    inputSchema: SaveDashboardSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => saveDashboard(deps, args.name, args.html).map(dashboardAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const listDashboardsTool = defineTool({
  name: ToolName.enum.list_dashboards,
  config: {
    annotations: READ_ONLY,
    title: 'List dashboards',
    description: 'List saved dashboards by name and last-updated time (HTML content omitted).',
    inputSchema: {},
  },
  handle: async (_args, { deps }) => {
    return json(await listDashboards(deps));
  },
});

const deleteDashboardTool = defineTool({
  name: ToolName.enum.delete_dashboard,
  config: {
    annotations: MUTATING,
    title: 'Delete dashboard',
    description: withPreviewSteps(
      'Delete a dashboard by name. Idempotent — deleting an already-absent name is not an error.',
    ),
    inputSchema: DeleteDashboardInputSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => deleteDashboard(deps, args).map(dashboardAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const renameDashboardDescription =
  'Rename a dashboard, preserving its content and identity. GET /api/dashboards/:newName serves it ' +
  'afterward; GET /api/dashboards/:name (the old name) 404s. GET /ui/:name always serves the app ' +
  'shell regardless of name, so it does not reflect this — the shell resolves the dashboard ' +
  'client-side.';

const renameDashboardTool = defineTool({
  name: ToolName.enum.rename_dashboard,
  config: {
    annotations: MUTATING,
    title: 'Rename dashboard',
    description: renameDashboardDescription,
    inputSchema: RenameDashboardSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => renameDashboard(deps, args.name, args.newName).map(dashboardAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

export const dashboardTools = [saveDashboardTool, listDashboardsTool, deleteDashboardTool, renameDashboardTool];
