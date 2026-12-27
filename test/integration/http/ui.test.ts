import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { setupHttpTest } from './setup.js';

const { inject } = setupHttpTest();

describe('GET /ui', () => {
  it('serves the app shell — menu container, content container, and asset links', async () => {
    const res = await inject({ method: 'GET', url: '/ui' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['cache-control']).toContain('no-cache');
    expect(res.body).toContain('id="dashboard-menu"');
    expect(res.body).toContain('id="content"');
    expect(res.body).toContain('/ui/assets/app.css');
    expect(res.body).toContain('/ui/assets/money.js');
    expect(res.body).toContain('/ui/assets/app.js');
  });
});

describe('GET /ui/:name', () => {
  it('serves the same shell regardless of whether the name exists (client resolves it)', async () => {
    const known = await inject({ method: 'GET', url: '/ui/overview' });
    const unknown = await inject({ method: 'GET', url: '/ui/does-not-exist' });
    expect(known.statusCode).toBe(200);
    expect(unknown.statusCode).toBe(200);
    expect(known.body).toBe(unknown.body);
    expect(known.body).toContain('id="content"');
  });
});

describe('GET /ui/assets/app.css', () => {
  it('serves the shared stylesheet', async () => {
    const res = await inject({ method: 'GET', url: '/ui/assets/app.css' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/css');
    expect(res.body).toContain(':root');
    expect(res.body).toContain('.sidebar-menu');
  });
});

describe('GET /ui/assets/app.js', () => {
  it('serves the shell client', async () => {
    const res = await inject({ method: 'GET', url: '/ui/assets/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('javascript');
    expect(res.body).toContain('/api/dashboards');
  });
});

describe('GET /ui/assets/dashboards/:file', () => {
  it.each([
    'overview',
    'pending',
    'accounts',
    'cards',
    'tags',
    'dashboards',
    'categories',
    'comparative',
    'projections',
    'budget',
    'activity',
  ])('serves the script of %s with the type and caching of the shell client', async (name) => {
    const res = await inject({ method: 'GET', url: `/ui/assets/dashboards/${name}.js` });
    const shell = await inject({ method: 'GET', url: '/ui/assets/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe(shell.headers['content-type']);
    expect(res.headers['cache-control']).toBe(shell.headers['cache-control']);
    expect(res.body).toContain(`window.PATTY.definePage('${name}'`);
  });

  it.each([
    'unknown.js',
    'overview.html',
    'tags.html',
    'tags',
    '..%2Fapp.js',
    '%2e%2e%2fapp.js',
    '..%2F..%2Fpackage.json',
    'sub/tags.js',
    'tags.js%00.html',
  ])('is 404 for %s', async (file) => {
    const res = await inject({ method: 'GET', url: `/ui/assets/dashboards/${file}` });
    expect(res.statusCode).toBe(404);
  });
});

describe('GET /ui/assets/money.js', () => {
  it('serves the shared crypto-aware money formatter', async () => {
    const res = await inject({ method: 'GET', url: '/ui/assets/money.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('javascript');
    expect(res.body).toContain('window.formatMoney');
  });
});

describe('GET the icons', () => {
  it.each([
    ['favicon.ico', 'image/x-icon'],
    ['patty-icon-180.png', 'image/png'],
  ])('serves %s as it is shipped, with the caching of the stylesheet', async (file, type) => {
    const res = await inject({ method: 'GET', url: `/ui/assets/${file}` });
    const css = await inject({ method: 'GET', url: '/ui/assets/app.css' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe(type);
    expect(res.headers['cache-control']).toBe(css.headers['cache-control']);
    expect(res.rawPayload.equals(readFileSync(`ui/icons/${file}`))).toBe(true);
  });
});

describe('UI asset in-memory cache', () => {
  it('serves identical content on a repeat request (the cached path)', async () => {
    const first = await inject({ method: 'GET', url: '/ui/assets/app.css' });
    const second = await inject({ method: 'GET', url: '/ui/assets/app.css' });
    expect(second.statusCode).toBe(200);
    expect(second.body).toBe(first.body);
  });
});
