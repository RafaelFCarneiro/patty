import { describe, expect, it } from 'vitest';
import {
  EXCLUDED_READS,
  FRAME_API_RULES,
  FRAME_SANDBOX_TOKENS,
  FRAME_STORAGE_CAP_BYTES,
  READ_ALLOWLIST,
  READ_ROUTE_METHOD,
} from '../../../src/models/dashboard-bridge.js';
import { setupHttpTest } from './setup.js';

const { inject } = setupHttpTest();

const OPENAPI_GET = 'get';
const API_PREFIX = '/api/';

const documentedGetRoutes = async (): Promise<string[]> => {
  const { paths } = (await inject({ method: 'GET', url: '/api/openapi.json' })).json() as {
    paths: Record<string, Record<string, unknown>>;
  };
  return Object.entries(paths)
    .filter(([, item]) => OPENAPI_GET in item)
    .map(([path]) => path);
};

describe('the read allowlist of a dashboard in a frame', () => {
  it('ships the prefix of the frame route, which the route serves', async () => {
    const config = (await inject({ method: 'GET', url: '/ui/assets/bridge-allowlist.json' })).json() as {
      framePathPrefix: string;
    };
    const name = 'prefix-check';
    await inject({ method: 'POST', url: '/api/dashboards', payload: { name, html: '<section>x</section>' } });
    const res = await inject({
      method: 'GET',
      url: `${config.framePathPrefix}${name}`,
      headers: { host: '127.0.0.1:3001' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });

  it('classifies every GET route of the OpenAPI document as allowed or excluded, by name, and none twice', async () => {
    const classified = [...READ_ALLOWLIST.map(({ path }) => path), ...Object.keys(EXCLUDED_READS)];
    expect(new Set(classified).size).toBe(classified.length);
    expect([...classified].sort()).toEqual([...(await documentedGetRoutes())].sort());
  });

  it('allows only GET', () => {
    expect(READ_ALLOWLIST.map(({ method }) => method)).toEqual(READ_ALLOWLIST.map(() => READ_ROUTE_METHOD));
  });

  it('lists only /api routes, and never the content of another dashboard', () => {
    const allowed = READ_ALLOWLIST.map(({ path }) => path);
    expect(allowed.filter((path) => !path.startsWith(API_PREFIX))).toEqual([]);
    expect(allowed).not.toContain('/api/dashboards/{name}');
    expect(allowed).toContain('/api/dashboards');
  });

  it('is rendered for the shell as GET /ui/assets/bridge-allowlist.json, the one copy', async () => {
    const res = await inject({ method: 'GET', url: '/ui/assets/bridge-allowlist.json' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const config = res.json() as Record<string, unknown> & { unsupportedApis: Array<{ api: string }> };
    expect(Object.keys(config).sort()).toEqual(
      ['framePathPrefix', 'reads', 'sandbox', 'storageCapBytes', 'unsupportedApis'].sort(),
    );
    expect(config['reads']).toEqual(READ_ALLOWLIST);
    expect(config['sandbox']).toBe(FRAME_SANDBOX_TOKENS);
    expect(config['storageCapBytes']).toBe(FRAME_STORAGE_CAP_BYTES);
    expect(config.unsupportedApis).toEqual(
      FRAME_API_RULES.map(({ api, pattern, replacement }) => ({ api, pattern: pattern.source, replacement })),
    );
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
