import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UI_FAVICON_PATH, UI_TOUCH_ICON_PATH } from '../../../src/diplomat/http/auth-paths.js';

const INCLUDED_PARTIALS = ['setup-connect.html'];

const PAGES = readdirSync('ui')
  .filter((file) => file.endsWith('.html') && !INCLUDED_PARTIALS.includes(file))
  .map((file) => ({ file, html: readFileSync(`ui/${file}`, 'utf-8').replace(/<!--[\s\S]*?-->/g, '') }));

const ICON_TAGS = [
  `<link rel="icon" href="${UI_FAVICON_PATH}" />`,
  `<link rel="apple-touch-icon" href="${UI_TOUCH_ICON_PATH}" />`,
];

describe('brand icons', () => {
  it('finds the pages to check', () => {
    expect(PAGES.map(({ file }) => file)).toEqual(expect.arrayContaining(['shell.html', 'login.html', 'setup.html']));
  });

  it.each(PAGES)('$file names both icons in its head', ({ html }) => {
    const head = html.slice(0, html.indexOf('</head>'));
    for (const tag of ICON_TAGS) expect(head).toContain(tag);
  });

  it.each(['favicon.ico', 'patty-icon-180.png'])('ships %s as the brand original', (file) => {
    expect(readFileSync(`ui/icons/${file}`).equals(readFileSync(`docs/assets/brand/${file}`))).toBe(true);
  });

  it('shows the symbol, named PATTY, as the sidebar mark', () => {
    const shell = readFileSync('ui/shell.html', 'utf-8');
    expect(shell).toContain(`<img src="${UI_TOUCH_ICON_PATH}" alt="PATTY" />`);
    expect(shell).not.toContain('fa-wallet');
  });

  it('fixes the size and rounds the corners of the mark, a 180 px file with a square background', () => {
    expect(readFileSync('ui/app.css', 'utf-8')).toMatch(
      /\.sidebar-brand img \{\s*width: 40px;\s*height: 40px;\s*border-radius: 10px;/,
    );
  });
});
