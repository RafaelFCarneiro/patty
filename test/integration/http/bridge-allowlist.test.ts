import { describe, expect, it } from 'vitest';
import { EXCLUDED_READS, READ_ALLOWLIST, READ_ROUTE_METHOD } from '../../../src/models/dashboard-bridge.js';
import { setupHttpTest } from './setup.js';

const { inject } = setupHttpTest();

const OPENAPI_GET = 'get';
const SENSITIVE_PREFIXES = ['/api/auth', '/api/users', '/api/tokens', '/api/sessions', '/api/invites', '/api/setup'];

const documentedGetRoutes = async (): Promise<string[]> => {
  const { paths } = (await inject({ method: 'GET', url: '/api/openapi.json' })).json() as {
    paths: Record<string, Record<string, unknown>>;
  };
  return Object.entries(paths)
    .filter(([, item]) => OPENAPI_GET in item)
    .map(([path]) => path);
};

describe('the read allowlist of a dashboard in a frame (ADR-041 §3, Feature Design 029 §4)', () => {
  it('classifies every GET route of the OpenAPI document as allowed or excluded, by name, and none twice', async () => {
    const classified = [...READ_ALLOWLIST.map(({ path }) => path), ...Object.keys(EXCLUDED_READS)];
    expect(new Set(classified).size).toBe(classified.length);
    expect([...classified].sort()).toEqual([...(await documentedGetRoutes())].sort());
  });

  it('allows only GET', () => {
    expect(READ_ALLOWLIST.map(({ method }) => method)).toEqual(READ_ALLOWLIST.map(() => READ_ROUTE_METHOD));
  });

  it('never allows auth, users, tokens, sessions or the content of another dashboard', () => {
    const allowed = READ_ALLOWLIST.map(({ path }) => path);
    expect(allowed.filter((path) => SENSITIVE_PREFIXES.some((prefix) => path.startsWith(prefix)))).toEqual([]);
    expect(allowed).not.toContain('/api/dashboards/{name}');
    expect(allowed).toContain('/api/dashboards');
  });

  it('is rendered for the shell as GET /ui/assets/bridge-allowlist.json, the one copy', async () => {
    const res = await inject({ method: 'GET', url: '/ui/assets/bridge-allowlist.json' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const config = res.json() as { reads: unknown; unsupportedApis: Array<{ api: string }> };
    expect(config.reads).toEqual(READ_ALLOWLIST);
    expect(config.unsupportedApis.map(({ api }) => api)).toEqual(
      expect.arrayContaining([
        'fetch',
        'XMLHttpRequest',
        'EventSource',
        'WebSocket',
        'sessionStorage',
        'parent',
        'top',
      ]),
    );
  });
});
