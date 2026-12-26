import { describe, expect, it } from 'vitest';
import { sharedDefaultErrors } from '../../../src/models/tenancy.js';
import { conflict, validation } from '../../../src/models/error.js';
import { findHtmlValidationIssues } from '../../../src/logic/dashboard.js';
import { dashboardErrors } from '../../../src/models/dashboard.js';
import { contract, PATH, STATUS, TEST_CONFIRMATION } from './api-contract.js';
import { DASHBOARD, DASHBOARD_LIST_ITEM } from './api-examples.js';
import { markupOf } from './dashboard-sources.js';
import { LANGUAGES, loadPage, submit, tableOf, messagesOf, fill, type Fragment } from './fragment-sandbox.js';

// ui/dashboards/dashboards.html against the API: what it sends, what it reads, and how it words each refusal.

const BY_NAME_URL = `/api/dashboards/${DASHBOARD.name}`;
const FRAGMENT_HTML = DASHBOARD.html;

const pageWith = (locale: string, api = contract().serve('GET', PATH.dashboards, [DASHBOARD_LIST_ITEM])) => {
  const { fragment } = loadPage('dashboards', locale, api);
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
    api.serve('POST', PATH.dashboards, DASHBOARD);
    await upload(fragment);
    expect(api.writes).toEqual([
      { method: 'POST', url: PATH.dashboards, body: { name: 'weekly', html: FRAGMENT_HTML } },
    ]);
    expect(api.violations()).toEqual([]);
  });

  it('reads the html of one dashboard to show its code, and to download it', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('GET', PATH.dashboardByName, DASHBOARD);
    await viewCode(fragment);
    await download(fragment);
    expect(fragment.document.getElementById('modal-code-viewer').textContent).toBe(FRAGMENT_HTML);
    expect(api.sent.map((request) => request.url)).toEqual([BY_NAME_URL, BY_NAME_URL]);
    expect(api.violations()).toEqual([]);
  });

  it('deletes by name, in the path, in two steps: the preview, then the confirmation it issued', async () => {
    const { fragment, api } = pageWith('en-US');
    api
      .previewFirst('DELETE', PATH.dashboardByName, { dashboard: 'overview' })
      .serve('DELETE', PATH.dashboardByName, { deleted: true });
    await remove(fragment);
    expect(api.writes).toEqual([
      { method: 'DELETE', url: BY_NAME_URL, body: {} },
      { method: 'DELETE', url: BY_NAME_URL, body: { confirmation: TEST_CONFIRMATION } },
    ]);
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
    expect(api.violations()).toEqual([]);
    return { fragment, messages: messagesOf(fragment), api };
  };
  const unknownDashboard = dashboardErrors.notFound(DASHBOARD.name);

  it('an upload the server finds invalid shows the reasons it gives', async () => {
    const issues = ['no external <script src> allowed in a fragment', 'a fragment is not a full document'];
    const { messages } = await refused(upload, 'POST', PATH.dashboards, STATUS.unprocessable, validation(issues));
    expect(messages).toEqual([issues.join(' ')]);
  });

  it('an upload of a built-in page saved without its script says so, in the page language', async () => {
    const issues = findHtmlValidationIssues(markupOf('budget'));
    const { fragment, messages } = await refused(
      upload,
      'POST',
      PATH.dashboards,
      STATUS.unprocessable,
      validation(issues),
    );
    expect(issues).toHaveLength(1);
    expect(messages).toEqual([tableOf(fragment, key).error_upload_built_in]);
  });

  it('an upload of a built-in page refused for another reason too shows every reason', async () => {
    const issues = findHtmlValidationIssues(`${markupOf('budget')}<script src="https://x.test/a.js"></script>`);
    const { messages } = await refused(upload, 'POST', PATH.dashboards, STATUS.unprocessable, validation(issues));
    expect(issues).toHaveLength(2);
    expect(messages).toEqual([issues.join(' ')]);
  });

  it('an upload that met a concurrent update asks to try again', async () => {
    const { fragment, messages } = await refused(upload, 'POST', PATH.dashboards, STATUS.conflict, conflict);
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it('deleting a default dashboard says it is read-only, in the page language', async () => {
    const { fragment, messages } = await refused(
      remove,
      'DELETE',
      PATH.dashboardByName,
      STATUS.unprocessable,
      sharedDefaultErrors.readOnly,
    );
    expect(messages).toEqual([tableOf(fragment, key).error_default_read_only]);
  });

  it('deleting under a concurrent update asks to try again', async () => {
    const { fragment, messages } = await refused(remove, 'DELETE', PATH.dashboardByName, STATUS.conflict, conflict);
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it.each([
    ['viewing the code', viewCode],
    ['downloading', download],
  ])('%s a dashboard that is gone says so, by name', async (_action, run) => {
    const { fragment, messages } = await refused(run, 'GET', PATH.dashboardByName, STATUS.notFound, unknownDashboard);
    expect(messages).toEqual([
      fill(tableOf(fragment, key).error_unknown_dashboard as string, { name: DASHBOARD.name }),
    ]);
  });

  it('a refusal it has no better words for reads as its generic words', async () => {
    const { fragment, messages } = await refused(upload, 'POST', PATH.dashboards, STATUS.unprocessable, validation([]));
    expect(messages).toEqual([tableOf(fragment, key).toast_upload_error]);
  });
});
