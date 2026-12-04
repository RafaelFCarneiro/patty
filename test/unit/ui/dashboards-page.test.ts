import { describe, expect, it } from 'vitest';
import { SHARED_DEFAULT_READ_ONLY_MESSAGE } from '../../../src/models/tenancy.js';
import { contract } from './api-contract.js';
import { DASHBOARD, DASHBOARD_LIST_ITEM } from './api-examples.js';
import { LANGUAGES, loadFragment } from './fragment-sandbox.js';

// ui/dashboards/dashboards.html against the API: what it sends, what it reads, and how it words each refusal.
type Fragment = ReturnType<typeof loadFragment>;

const submit = { preventDefault() {} };
const DASHBOARDS = '/api/dashboards';
const DASHBOARD_BY_NAME = '/api/dashboards/:name';
const BY_NAME_URL = `/api/dashboards/${DASHBOARD.name}`;
const FRAGMENT_HTML = DASHBOARD.html;

const tableOf = (fragment: Fragment, key: string) => fragment.scope.TRANSLATIONS[key] as Record<string, string>;
const messagesOf = (fragment: Fragment) => fragment.toasts.map((toast) => toast.message);
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, () => value), template);

const pageWith = (locale: string, api = contract().serve('GET', DASHBOARDS, [DASHBOARD_LIST_ITEM])) => {
  const fragment = loadFragment('dashboards', { locale });
  fragment.sandbox.fetch = api.fetch;
  fragment.sandbox.confirm = () => true;
  return { fragment, api };
};

// The file the user chose is read into the page's own state before the form is sent.
const upload = (fragment: Fragment, name = ' Weekly ') => {
  fragment.scope.uploadedHtmlContent = FRAGMENT_HTML;
  fragment.document.getElementById('dash-name').value = name;
  return fragment.sandbox.dashboardsPage.handleUploadDashboard(submit);
};
const viewCode = (fragment: Fragment) => fragment.sandbox.dashboardsPage.viewDashboardHtml(DASHBOARD.name);
const download = (fragment: Fragment) => {
  fragment.sandbox.Blob = class {};
  fragment.sandbox.URL = { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined };
  return fragment.sandbox.dashboardsPage.downloadDashboard(DASHBOARD.name);
};
const remove = (fragment: Fragment) => fragment.sandbox.dashboardsPage.deleteDashboard(DASHBOARD.name);

describe('dashboards.html talks to the API in its real shapes', () => {
  it('loads the list through fields of the list item schema, and draws each name', async () => {
    const { fragment, api } = pageWith('en-US');
    await fragment.scope.loadDashboards();
    expect(fragment.document.getElementById('dashboard-list').innerHTML).toContain(DASHBOARD.name);
    expect(api.violations()).toEqual([]);
  });

  it('uploads the lowercased, trimmed name with the file content and nothing else', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('POST', DASHBOARDS, DASHBOARD);
    await upload(fragment);
    expect(api.writes).toEqual([{ method: 'POST', url: DASHBOARDS, body: { name: 'weekly', html: FRAGMENT_HTML } }]);
    expect(api.violations()).toEqual([]);
  });

  it('reads the html of one dashboard to show its code, and to download it', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('GET', DASHBOARD_BY_NAME, DASHBOARD);
    await viewCode(fragment);
    await download(fragment);
    expect(fragment.document.getElementById('modal-code-viewer').textContent).toBe(FRAGMENT_HTML);
    expect(api.sent.map((request) => request.url)).toEqual(
      [DASHBOARDS.concat(`/${DASHBOARD.name}`)].concat(BY_NAME_URL),
    );
    expect(api.violations()).toEqual([]);
  });

  it('deletes by name, in the path', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('DELETE', DASHBOARD_BY_NAME, { deleted: true });
    await remove(fragment);
    expect(api.writes).toEqual([{ method: 'DELETE', url: BY_NAME_URL }]);
    expect(api.violations()).toEqual([]);
  });
});

describe.each(LANGUAGES)('dashboards.html in %s words every refusal the API sends', (tag, key) => {
  const refused = async (
    run: (fragment: Fragment) => Promise<unknown>,
    method: string,
    path: string,
    status: number,
    error: unknown,
  ) => {
    const { fragment, api } = pageWith(tag);
    api.refuse(method, path, status, error);
    await run(fragment);
    return { fragment, messages: messagesOf(fragment), api };
  };
  const unknownDashboard = { code: 'unknown_dashboard', query: DASHBOARD.name, candidates: [] };

  it('an upload the server finds invalid shows the reasons it gives', async () => {
    const issues = ['no external <script src> allowed in a fragment', 'a fragment is not a full document'];
    const { messages, api } = await refused(upload, 'POST', DASHBOARDS, 422, { code: 'validation', issues });
    expect(messages).toEqual([issues.join(' ')]);
    expect(api.violations()).toEqual([]);
  });

  it('an upload that met a concurrent update asks to try again', async () => {
    const { fragment, messages } = await refused(upload, 'POST', DASHBOARDS, 409, { code: 'conflict' });
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it('deleting a default dashboard says it is read-only, in the page language', async () => {
    const { fragment, messages } = await refused(remove, 'DELETE', DASHBOARD_BY_NAME, 422, {
      code: 'validation',
      issues: [SHARED_DEFAULT_READ_ONLY_MESSAGE],
    });
    expect(messages).toEqual([tableOf(fragment, key).error_default_read_only]);
  });

  it('deleting under a concurrent update asks to try again', async () => {
    const { fragment, messages } = await refused(remove, 'DELETE', DASHBOARD_BY_NAME, 409, { code: 'conflict' });
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it.each([
    ['viewing the code', viewCode],
    ['downloading', download],
  ])('%s a dashboard that is gone says so, by name', async (_action, run) => {
    const { fragment, messages } = await refused(run, 'GET', DASHBOARD_BY_NAME, 404, unknownDashboard);
    expect(messages).toEqual([
      fill(tableOf(fragment, key).error_unknown_dashboard as string, { name: DASHBOARD.name }),
    ]);
  });

  it('a refusal it has no better words for reads as its generic words', async () => {
    const { fragment, messages } = await refused(upload, 'POST', DASHBOARDS, 422, { code: 'validation', issues: [] });
    expect(messages).toEqual([tableOf(fragment, key).toast_upload_error]);
  });
});
