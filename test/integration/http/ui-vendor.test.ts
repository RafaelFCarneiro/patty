import { describe, expect, it } from 'vitest';
import { VENDOR_ASSETS_PATH } from '../../../src/diplomat/http/vendor-assets.js';
import { setupHttpTest } from './setup.js';

const { inject } = setupHttpTest();

const FONT_AWESOME = `${VENDOR_ASSETS_PATH}/fontawesome`;
const PLUS_JAKARTA_SANS = `${VENDOR_ASSETS_PATH}/plus-jakarta-sans`;
const FONT_WEIGHTS = [300, 400, 500, 600, 700];
const CSS_ORIGIN = 'http://vendor.invalid';
const CORS_HEADER = 'access-control-allow-origin';
const URL_FUNCTION = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;

describe('vendor font files', () => {
  it.each([
    [`${FONT_AWESOME}/webfonts/nope.woff2`],
    [`${FONT_AWESOME}/webfonts/FA-SOLID-900.woff2`],
    [`${FONT_AWESOME}/webfonts/fa-solid-900.map`],
    [`${PLUS_JAKARTA_SANS}/files/..%2f..%2fpackage.json`],
  ])('answers 404 with no body and no CORS header for %s', async (url) => {
    const res = await inject({ method: 'GET', url });
    expect(res.statusCode).toBe(404);
    expect(res.body).toBe('');
    expect(res.headers[CORS_HEADER]).toBeUndefined();
  });

  const stylesheets = [
    `${FONT_AWESOME}/css/all.min.css`,
    ...FONT_WEIGHTS.map((weight) => `${PLUS_JAKARTA_SANS}/${weight}.css`),
  ];

  it.each(stylesheets)('serves every file that %s points at', async (stylesheet) => {
    const css = (await inject({ method: 'GET', url: stylesheet })).body;
    const referenced = [...css.matchAll(URL_FUNCTION)]
      .map(([, , reference]) => reference ?? '')
      .filter((reference) => !reference.startsWith('data:'))
      .map((reference) => new URL(reference, `${CSS_ORIGIN}${stylesheet}`).pathname);
    expect(referenced.length).toBeGreaterThan(0);
    for (const path of referenced) {
      const res = await inject({ method: 'GET', url: path });
      expect(res.statusCode, path).toBe(200);
      expect(res.headers[CORS_HEADER], path).toBe('*');
    }
  });
});
