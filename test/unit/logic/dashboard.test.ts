import { describe, expect, it } from 'vitest';
import {
  buildFrameInit,
  findFrameApiIssues,
  findHtmlValidationIssues,
  isFramed,
} from '../../../src/logic/dashboard.js';
import {
  BUILT_IN_PAGE_ATTRIBUTE,
  BUILT_IN_PAGE_ISSUE,
  DASHBOARD_HTML_MAX_LENGTH,
  DashboardSource,
} from '../../../src/models/dashboard.js';
import { DASHBOARDS, markupOf } from '../ui/dashboard-sources.js';

const FRAGMENT_ROOT_ISSUE =
  'content must be a fragment (sections + script) — remove the <!doctype>/<html> root; ' +
  'the shell (GET /ui) now provides it';

describe('findHtmlValidationIssues', () => {
  it('accepts a well-formed data-less fragment with an inline script', () => {
    const html = '<section><script>PATTY.get("/api/summary");</script></section>';
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it('rejects an empty string', () => {
    expect(findHtmlValidationIssues('')).toContain('content must not be empty');
  });

  it('rejects a string that is only whitespace', () => {
    expect(findHtmlValidationIssues('   \n  ')).toContain('content must not be empty');
  });

  it('accepts plain text with no markup at all (not a structural fragment validator)', () => {
    expect(findHtmlValidationIssues('just some text, not a dashboard')).toEqual([]);
  });

  it('rejects an <html> root, even without a doctype — the shell now owns that root', () => {
    expect(findHtmlValidationIssues('<html><body>ok</body></html>')).toContain(FRAGMENT_ROOT_ISSUE);
  });

  it('rejects a broken inline <script>', () => {
    const html = '<script>function( { broken</script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('syntax error'))).toBe(true);
  });

  it('reports both a stray document root and a broken script together', () => {
    const issues = findHtmlValidationIssues('<!doctype html><html><script>{{{</script></html>');
    expect(issues).toHaveLength(2);
  });

  it('rejects an external <script src="..."> tag — fragments carry zero external references now', () => {
    const html = '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('no external <script src>'))).toBe(true);
  });

  it('does not also run a syntax check on a rejected external script (no inline body to check)', () => {
    const html = '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>';
    expect(findHtmlValidationIssues(html)).toHaveLength(1);
  });

  it('ignores script types that are not classic-script syntax (JSON-LD, import maps, modules)', () => {
    const html = '<script type="application/ld+json">{ this is not valid JS, but that is fine }</script>';
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it('still validates an inline script carrying a custom data-src attribute (not the real src)', () => {
    const html = '<script data-src="not-a-real-src">function( { broken</script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('syntax error'))).toBe(true);
  });

  it('recognizes a skipped script type even with MIME parameters and stray whitespace', () => {
    const html = '<script type=" application/json; charset=utf-8 ">{ this is not valid JS, but that is fine }</script>';
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it('recognizes an unquoted type=module attribute (valid HTML) and skips module-only syntax', () => {
    const html = '<script type=module>import { render } from "/chart.js"; render();</script>';
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it('still validates a classic inline script with an unquoted type attribute', () => {
    const html = '<script type=text/javascript>function( { broken</script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('syntax error'))).toBe(true);
  });

  it('recognizes a skipped type regardless of the attribute name’s casing', () => {
    const html = '<script TYPE="module">import { render } from "/chart.js";</script>';
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it('uses the first type attribute when duplicated, matching how browsers parse attributes', () => {
    const html = '<script type="module" type="text/javascript">import { render } from "/chart.js";</script>';
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it('still validates a classic inline script carrying a custom data-type attribute (not the real type)', () => {
    const html = '<script data-type="module">function( { broken</script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('syntax error'))).toBe(true);
  });

  it('treats the first literal "</script>" as the tag end, matching real browser parsing', () => {
    // An unescaped "</script>" inside a JS string breaks out of the element in real browsers too
    // — this is why such literals must be authored as "<\/script>". The validator mirrors that
    // boundary: it stops extracting the body at the same point a browser's HTML parser would, so
    // an unescaped occurrence surfaces as a syntax error (an unterminated string here) instead of
    // being silently missed.
    const html = '<script>var s = "</script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('syntax error'))).toBe(true);
  });

  it('does not flag a stray doctype-like substring that never leads the content as a real root', () => {
    // A doctype only does anything as the very first thing in the document — a substring further
    // in, with no real <html> tag anywhere, must not be mistaken for a document root that needs
    // rejecting.
    const issues = findHtmlValidationIssues('some preamble text <!doctype html> and more text after');
    expect(issues).toEqual([]);
  });

  it('rejects a doctype preceded only by leading whitespace', () => {
    expect(findHtmlValidationIssues('\n  <!doctype html><html></html>')).toContain(FRAGMENT_ROOT_ISSUE);
  });

  it('does not let a > inside a quoted attribute value prematurely close the <script> tag', () => {
    // A naive [^>]* attribute matcher would stop at the ">" inside "a>b", splitting this single
    // tag into a bogus "closed" tag plus garbage "body" text that fails to compile as JS — even
    // though the actual script content (a plain fetch call) is completely valid.
    const html = '<script data-note="a>b" type="text/javascript">PATTY.get("/api/summary");</script>';
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it('does not treat a "src=" substring inside another attribute\'s quoted value as the real src', () => {
    // Scanning for "src=" against the raw, unparsed attribute-list string (rather than tokenizing
    // attributes one at a time) would find this substring inside data-note's value and wrongly
    // treat the script as external, skipping the syntax check on a body that is actually broken.
    const html = '<script data-note="foo src=bar">function( { broken</script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('syntax error'))).toBe(true);
  });

  it('does not treat a "type=" substring inside another attribute\'s quoted value as the real type', () => {
    const html = '<script data-note=" type=module ">function( { broken</script>';
    const issues = findHtmlValidationIssues(html);
    expect(issues.some((issue) => issue.includes('syntax error'))).toBe(true);
  });
});

describe('findFrameApiIssues', () => {
  it('names each blocked API a script uses, with its replacement', () => {
    const issues = findFrameApiIssues('<script>fetch("/api/x"); sessionStorage.a</script>');
    expect(issues).toHaveLength(2);
    expect(issues[0]).toContain('PATTY.get');
  });

  it('is empty for a script that reads through PATTY, and for blocked names in markup only', () => {
    expect(findFrameApiIssues('<script>PATTY.get("/api/x")</script>')).toEqual([]);
    expect(findFrameApiIssues('<p>fetch the top parent.top</p>')).toEqual([]);
  });

  it('is part of what refuses a save', () => {
    expect(findHtmlValidationIssues('<script>fetch("/api/x")</script>')).toHaveLength(1);
  });
});

describe('isFramed', () => {
  const base = { name: 'a', html: '', updatedAt: '2026-01-01T00:00:00.000Z' };
  it('frames an agent-saved dashboard and not a bundled one', () => {
    expect(isFramed({ ...base, source: DashboardSource.enum.inline })).toBe(true);
    expect(isFramed({ ...base, source: DashboardSource.enum.file })).toBe(false);
  });
});

describe('buildFrameInit', () => {
  it('carries settings and each currency’s code, symbol and decimals only', () => {
    const init = buildFrameInit({
      dashboard: 'a',
      locale: 'pt',
      baseCurrency: 'BRL',
      currencies: [{ code: 'BRL', symbol: 'R$', name: 'Real', decimals: 2 }],
    });
    expect(init.currencies).toEqual([{ code: 'BRL', symbol: 'R$', decimals: 2 }]);
    expect(init).toMatchObject({ dashboard: 'a', locale: 'pt', baseCurrency: 'BRL', theme: 'dark' });
  });
});

describe('findHtmlValidationIssues on a copy of a built-in page', () => {
  it.each([
    ['as the page is written', '<style data-patty-page="budget">a {}</style><section></section>'],
    ['with the attribute moved', '<section id="x" data-patty-page="budget"></section>'],
    ['with single quotes', "<header data-patty-page = 'budget'></header>"],
    ['with no quotes', '<header data-patty-page=budget></header>'],
    ['with no value', '<header data-patty-page></header>'],
    ['in uppercase', '<HEADER DATA-PATTY-PAGE="budget"></HEADER>'],
    ['after a quoted value holding ">"', '<div title="a > b" data-patty-page="budget"></div>'],
    ['after a comment that was never a tag', '<!-- <p> --><p data-patty-page="budget"></p>'],
    ['after an unquoted value holding "="', '<p title=a=b data-patty-page=budget></p>'],
    ['after a noscript', '<noscript><p></p></noscript><p data-patty-page="budget"></p>'],
    ['on a script element', '<script data-patty-page="budget"></script>'],
  ])('refuses it %s', (_case, html) => {
    expect(findHtmlValidationIssues(html)).toContain(BUILT_IN_PAGE_ISSUE);
  });

  it.each([
    ['text', '<p>data-patty-page="budget"</p>'],
    ['a comment', '<!-- <style data-patty-page="budget"> -->'],
    ['another attribute value', '<p title="data-patty-page"></p>'],
    ['a string of its script', '<script>const s = \'<p data-patty-page="x">\';</script>'],
    ['the text of its style', '<style>/* <p data-patty-page> */</style>'],
    ...['textarea', 'title', 'noscript', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext'].map((tag) => [
      `the text of a ${tag}`,
      `<${tag}><p data-patty-page="x"></p></${tag}>`,
    ]),
    ['an unquoted value holding "="', '<p title=x=data-patty-page></p>'],
    ['its own paging with data-page', '<section data-page="2"><button data-page="3">3</button></section>'],
    ['a prefixed attribute name', '<p _data-patty-page="x" @data-patty-page="x"></p>'],
    ['a longer attribute name', '<p data-patty-page-size="3"></p>'],
  ])('accepts the words in %s', (_case, html) => {
    expect(findHtmlValidationIssues(html)).toEqual([]);
  });

  it.each(DASHBOARDS)('refuses the %s page as it is bundled, for that reason alone', (name) => {
    expect(findHtmlValidationIssues(markupOf(name))).toEqual([BUILT_IN_PAGE_ISSUE]);
  });

  // Linear in the length of the text: a backtracking pattern would run past the test's timeout here.
  it.each(['<a', '<a "', '<a b="', '<style '])('reads a page of unfinished "%s" tags at the size limit', (piece) => {
    const html = piece.repeat(Math.floor(DASHBOARD_HTML_MAX_LENGTH / piece.length));
    expect(findHtmlValidationIssues(html)).not.toContain(BUILT_IN_PAGE_ISSUE);
  });

  it('names the attribute in its issue, which the Dashboards page reads, and no tool, route or command', () => {
    expect(BUILT_IN_PAGE_ISSUE).toContain(BUILT_IN_PAGE_ATTRIBUTE);
    expect(BUILT_IN_PAGE_ISSUE).not.toMatch(/save_dashboard|get_dashboard_guide|\/api\/|npx/);
  });
});
