import { describe, expect, it } from 'vitest';
import { frameHeaders, isSafeOrigin, renderFramePage } from '../../../../src/diplomat/http/frame-page.js';
import type { DashboardFrame } from '../../../../src/models/dashboard-bridge.js';

const frame: DashboardFrame = {
  html: '<section>mine</section>',
  init: {
    protocol: 1,
    dashboard: 'a</script><b>',
    locale: 'en',
    baseCurrency: 'USD',
    currencies: [],
    theme: 'dark',
  },
};

describe('renderFramePage', () => {
  const page = renderFramePage(frame);

  it('puts the fixed head before the fragment, the fragment inside the content area', () => {
    expect(page.indexOf('patty.js')).toBeLessThan(page.indexOf('<section>mine</section>'));
    expect(page).toContain('<main id="content"><section>mine</section></main>');
  });

  it('cannot be closed early by a setting', () => {
    expect(page).not.toContain('a</script><b>');
    expect(page).toContain('a\\u003c/script>\\u003cb>');
  });
});

describe('frameHeaders', () => {
  const headers = frameHeaders(['http://127.0.0.1:3000']);
  const csp = headers['content-security-policy']!;

  it('sandboxes the page itself and allows no network', () => {
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("default-src 'none'");
  });

  it('limits every connection of the frame to PATTY’s own origin', () => {
    expect(headers['connection-allowlist']).toBe('(response-origin)');
  });

  it('names PATTY’s asset folder, written out, for scripts, styles and fonts', () => {
    expect(csp).toContain("script-src 'unsafe-inline' http://127.0.0.1:3000/ui/assets/");
    expect(csp).toContain('font-src http://127.0.0.1:3000/ui/assets/');
  });

  it('lists a second origin once, and the same one only once', () => {
    const twice = frameHeaders(['http://127.0.0.1:3000', 'https://patty.example.com', 'http://127.0.0.1:3000']);
    expect(twice['content-security-policy']).toContain(
      'font-src http://127.0.0.1:3000/ui/assets/ https://patty.example.com/ui/assets/;',
    );
  });

  it('is never cached and sends no referrer', () => {
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('isSafeOrigin', () => {
  it.each(['http://127.0.0.1:3000', 'https://patty.example.com', 'http://[::1]:3000'])('accepts %s', (origin) => {
    expect(isSafeOrigin(origin)).toBe(true);
  });

  it.each(['http://a.com; script-src *', 'http://a.com\r\nx: y', 'ftp://a.com', 'http://a b'])(
    'refuses %s',
    (origin) => {
      expect(isSafeOrigin(origin)).toBe(false);
    },
  );
});
