import { z } from 'zod';
import { ConfirmationValue, type Deletion } from './deletion.js';
import { READ_WITH_PATTY_GET } from './dashboard-bridge.js';
import { Id } from './id.js';
import { withPersistenceMeta } from '@rfc0/effect-runner';
import { validation, type DuplicateName, type NotFound, type ValidationError } from './error.js';

// A generous ceiling for a data-less dashboard fragment (the baseline template is ~20KB, down from
// ~30KB pre-ADR-027 now that shared chrome/CSS/Chart.js moved to the shell) — bounds worst-case DB
// growth and the cost of the render-ability check's vm.Script compile step (logic/dashboard.ts)
// against an oversized save, without constraining realistic dashboard sizes.
export const DASHBOARD_HTML_MAX_LENGTH = 500_000;

// What a saved dashboard is, worded once for every agent-facing description (the html field, the
// save_dashboard tool); the dashboard guide carries the rules behind it.
export const FRAGMENT_SHAPE =
  'a content fragment: <section>s, one inline <script> and, only if needed, one short <style> for layout ' +
  'specific to this dashboard; no <!doctype>/<html>/<head>/<body> — the app shell provides them, plus shared ' +
  'classes and window.PATTY';

// ADR-027 Phase 2: `source` is the sole default/custom discriminator (no separate `kind` column).
// `file` — content resolved from a repo-relative .html file under ui/dashboards/ at read time;
// only bootstrap ever registers one (never save_dashboard — see dashboardErrors/saveDashboard).
// `inline` — content stored in the `dashboards.html` column, as before Phase 2.
export const DashboardSource = z.enum(['inline', 'file']);
export type DashboardSourceType = z.infer<typeof DashboardSource>;

export const DashboardSchema = z.object({
  name: z.string().min(1).describe('Dashboard identifier, used as the /ui/:name path segment (e.g. "overview")'),
  html: z
    .string()
    .max(DASHBOARD_HTML_MAX_LENGTH)
    .describe(`${FRAGMENT_SHAPE}. Must ${READ_WITH_PATTY_GET} on load — never embeds financial data`),
  updatedAt: z.string().describe('ISO 8601 timestamp of the last save'),
  source: DashboardSource.describe(
    'inline: DB-stored, editable via save_dashboard. file: a bundled default read from ui/dashboards/, ' +
      'read-only at the install location (ADR-027 Phase 2)',
  ),
});
export type Dashboard = z.infer<typeof DashboardSchema>;

export const DashboardListItemSchema = DashboardSchema.omit({ html: true });
export type DashboardListItem = z.infer<typeof DashboardListItemSchema>;

export const SaveDashboardSchema = DashboardSchema.pick({ name: true, html: true });
export type SaveDashboard = z.infer<typeof SaveDashboardSchema>;

export const RenameDashboardSchema = z.object({
  name: DashboardSchema.shape.name.describe('Current dashboard name'),
  newName: DashboardSchema.shape.name.describe('New dashboard name'),
});
export type RenameDashboard = z.infer<typeof RenameDashboardSchema>;

export const DASHBOARD_ENTITY_TAG = 'dashboard';

export const DashboardEntitySchema = withPersistenceMeta(DashboardSchema).extend({
  id: Id.describe('internal; never on wire/out'),
  path: z
    .string()
    .nullable()
    .describe(
      'internal; never on wire/out. Repo-relative filename under ui/dashboards/ for source: file rows, ' +
        'always null for source: inline (ADR-027 Phase 2)',
    ),
  shared: z
    .boolean()
    .describe('internal; never on wire/out. One of the bundled defaults every user sees — nobody may change it'),
});
export type DashboardEntity = z.infer<typeof DashboardEntitySchema>;

export type DashboardError = NotFound<'dashboard'> | DuplicateName<'dashboard'> | ValidationError;

export const dashboardErrors = {
  notFound: (name: string): DashboardError => ({ code: 'unknown_dashboard', query: name, candidates: [] }),
  invalidHtml: (issues: string[]): DashboardError => validation(issues),
  duplicateName: (name: string): DashboardError => ({ code: 'duplicate_name', entity: 'dashboard', name }),
};

export const HTML_DOCUMENT_ROOT_PATTERN = /^\s*<!doctype html|<html[\s>]/i;

export const SKIPPED_SCRIPT_TYPES = ['application/json', 'application/ld+json', 'importmap', 'module'];

export const SCRIPT_TAG_PATTERN = /<script((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script>/gi;

export const ATTRIBUTE_PATTERN = /([a-zA-Z][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

export type ScriptTag = { attributes: string; body: string };

export const EXTERNAL_SCRIPT_ISSUE = `no external <script src> allowed in a fragment — the shell already loads Chart.js once; ${READ_WITH_PATTY_GET} instead`;

// The attribute a bundled page's markup carries to name its script file. A saved dashboard carrying it is a copy of
// that page, which would run without the script.
export const BUILT_IN_PAGE_ATTRIBUTE = 'data-patty-page';

export const BUILT_IN_PAGE_ISSUE = `this is a built-in page saved without its script (it carries ${BUILT_IN_PAGE_ATTRIBUTE}): build a new one from the dashboard guide`;

// A comment or a raw-text element is consumed whole, so only the attributes of real start tags are captured. A tag
// left unfinished runs to the end of the text, so a match never fails part way and rescans it.
export const START_TAG_PATTERN =
  /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title)(?![-\w])((?:[^>"']|"[^"]*"|'[^']*')*)>[\s\S]*?(?:<\/\1\s*>|$)|<[a-z][^\s/>]*(?![^\s/>])((?:[^>"']|"[^"]*(?:"|$)|'[^']*(?:'|$))*)(?:>|$)/gi;

/** What deleting a dashboard removes: the saved dashboard, by name. */
export const DashboardDeletionPreviewSchema = z.object({ dashboard: z.string() });
export type DashboardDeletionPreview = z.infer<typeof DashboardDeletionPreviewSchema>;

export const DeleteDashboardInputSchema = z.strictObject({
  name: z.string().min(1).describe('Dashboard name'),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteDashboardInput = z.infer<typeof DeleteDashboardInputSchema>;
export type DashboardDeletion = Deletion<DashboardDeletionPreview, { deleted: boolean }>;
