import { describe, expect, it } from 'vitest';
import { setupHttpTest } from './setup.js';
import { version } from '../../../src/common/build-version.js';
import { WEB_PAGE_BY_CAUSE } from '../../../src/models/web-page.js';

const { inject } = setupHttpTest();

describe('GET /api/health', () => {
  it('returns ok, with the version it runs', async () => {
    const res = await inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'ok', version });
  });
});

describe('GET /api/status', () => {
  it('returns version, db status, and locale', async () => {
    const res = await inject({ method: 'GET', url: '/api/status' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveProperty('version');
    expect(body).toHaveProperty('db', 'ok');
    expect(body).toHaveProperty('locale');
    expect(body).toHaveProperty('demo', false);
    // This app is built with no page holder, so it reports what get_status would say of it.
    expect(body).toHaveProperty('webPage', WEB_PAGE_BY_CAUSE.turned_off);
  });
});
