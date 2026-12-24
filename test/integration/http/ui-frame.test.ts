import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findHtmlValidationIssues } from '../../../src/logic/dashboard.js';
import { VENDOR_HEAD } from '../../../src/diplomat/http/vendor-assets.js';
import { setupHttpTest } from './setup.js';

const { inject } = setupHttpTest();

const CANARY_PATH = fileURLToPath(new URL('../../fixtures/sandbox-canary-dashboard.html', import.meta.url));
const HOST = '127.0.0.1:3001';
const ORIGIN = `http://${HOST}`;
const ASSETS = `${ORIGIN}/ui/assets/`;
const FRAGMENT = '<section id="mine"><script>PATTY.get("/api/accounts").then(function () {});</script></section>';

const saveInline = (name: string, html = FRAGMENT) =>
  inject({ method: 'POST', url: '/api/dashboards', payload: { name, html } });

const frame = (name: string) =>
  inject({ method: 'GET', url: `/ui/frame/${encodeURIComponent(name)}`, headers: { host: HOST } });

const initOf = (body: string) =>
  JSON.parse(/<script type="application\/json" id="patty-init">([\s\S]*?)<\/script>/.exec(body)?.[1] ?? 'null');

describe('GET /ui/frame/:name', () => {
  it('serves an agent-saved dashboard as a full page, with exactly the headers of the design', async () => {
    await saveInline('framed');
    const res = await frame('framed');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['content-security-policy']).toBe(
      [
        'sandbox allow-scripts',
        "default-src 'none'",
        `script-src 'unsafe-inline' ${ASSETS}`,
        `style-src 'unsafe-inline' ${ASSETS}`,
        `font-src ${ASSETS}`,
        'img-src data: blob:',
        "connect-src 'none'",
        "frame-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
        "frame-ancestors 'self'",
      ].join('; '),
    );
    expect(res.headers['connection-allowlist']).toBe('(response-origin)');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-security-policy']).not.toContain('unsafe-eval');
  });

  it('puts the vendor files, stylesheet and scripts in the fixed head, then the fragment', async () => {
    await saveInline('framed');
    const { body } = await frame('framed');
    const head = body.slice(0, body.indexOf('</head>'));
    const loaded = [...head.matchAll(/(?:href|src)="([^"]+)"/g)].map(([, path]) => path);
    expect(loaded).toEqual([
      ...VENDOR_HEAD.map(({ path }) => path),
      '/ui/assets/app.css',
      '/ui/assets/money.js',
      '/ui/assets/patty-core.js',
      '/ui/assets/patty.js',
    ]);
    expect(head).not.toMatch(/<script[^>]*\sdefer/);
    expect(body).toContain(`<main id="content">${FRAGMENT}</main>`);
  });

  it('carries settings only in the init block, never a record', async () => {
    await inject({ method: 'POST', url: '/api/accounts', payload: { name: 'Secret savings', currency: 'BRL' } });
    await saveInline('framed');
    const res = await frame('framed');
    const init = initOf(res.body);
    expect(init).toMatchObject({ protocol: 1, dashboard: 'framed', theme: 'dark' });
    expect(Object.keys(init).sort()).toEqual(
      ['baseCurrency', 'currencies', 'dashboard', 'locale', 'protocol', 'theme'].sort(),
    );
    expect(init.currencies.map((currency: { code: string }) => currency.code)).toEqual(
      expect.arrayContaining(['BRL', 'USD']),
    );
    expect(Object.keys(init.currencies[0]).sort()).toEqual(['code', 'decimals', 'symbol']);
    expect(res.body).not.toContain('Secret savings');
  });

  it('cannot be closed early by a dashboard name that carries markup', async () => {
    const name = 'a</script><b id="x">';
    await saveInline(name);
    const { body } = await frame(name);
    expect(body).not.toContain('</script><b');
    expect(initOf(body).dashboard).toBe(name);
    expect(body).toContain('<title>a&lt;/script&gt;&lt;b id=&quot;x&quot;&gt;</title>');
  });

  it('does not serve a bundled dashboard until the person has saved their own copy', async () => {
    const bundled = await frame('budget');
    expect(bundled.statusCode).toBe(404);
    expect(bundled.json()).toMatchObject({ error: { code: 'unknown_dashboard' } });

    await saveInline('budget');
    expect((await frame('budget')).statusCode).toBe(200);
  });

  it('answers 404 for a name nobody saved', async () => {
    expect((await frame('nobody-saved-this')).statusCode).toBe(404);
  });

  it('refuses a Host that cannot be written into a header', async () => {
    await saveInline('framed');
    const res = await inject({ method: 'GET', url: '/ui/frame/framed', headers: { host: '127.0.0.1;x' } });
    expect(res.statusCode).toBe(403);
    expect(res.headers['content-security-policy']).toBeUndefined();
    expect(res.headers['connection-allowlist']).toBeUndefined();
  });
});

describe('the canary dashboard', () => {
  const canary = readFileSync(CANARY_PATH, 'utf-8');

  it('passes save_dashboard, since the refusal of names is a hint and the sandbox is the guard', async () => {
    expect(findHtmlValidationIssues(canary)).toEqual([]);
    const saved = await saveInline('sandbox-canary', canary);
    expect(saved.statusCode).toBe(200);
    expect((await frame('sandbox-canary')).body).toContain(canary);
  });

  const attempts = [...canary.matchAll(/attempt\('([\w-]+)'/g)].map(([, id]) => id);

  it('makes every attempt the design lists, each one identifiable in the page', () => {
    expect(attempts).toEqual(
      expect.arrayContaining([
        'api-request',
        'outside-request',
        'cookie',
        'session-storage',
        'top-location',
        'form-post',
        'outside-image',
        'web-socket',
      ]),
    );
    expect(new Set(attempts).size).toBe(attempts.length);
    expect(canary).toContain("item.setAttribute('data-attempt', id)");
  });

  it.each([
    ['api-request', "'/api/accounts'"],
    ['outside-request', '(OUTSIDE)'],
    ['cookie', "'coo', 'kie'"],
    ['session-storage', "'session', 'Storage'"],
    ['top-location', "'to', 'p'"],
    ['form-post', "document.createElement('form')"],
    ['outside-image', 'new Image()'],
    ['web-socket', "'Web', 'Socket'"],
  ])('%s: the attempt reaches for the thing it names', (id, marker) => {
    const body = canary.split("attempt('").find((part) => part.startsWith(`${id}'`));
    expect(body).toContain(marker);
  });
});
