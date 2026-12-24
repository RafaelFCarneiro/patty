import { describe, expect, it } from 'vitest';
import { DASHBOARDS, INLINE_SCRIPT_DASHBOARDS, markupOf, scriptFileOf } from './dashboard-sources.js';

// A bundled dashboard has to work with inline code blocked: its script is a file, and no element it writes, in its
// markup or in the HTML its script builds, carries code.
const INLINE_CODE = {
  'a <script> element': /<script\b/i,
  // Not a property (`reader.onload =`), not a declared variable (`const online =`), not a comparison.
  'a handler attribute': /(?<![\w.$-])(?<!\b(?:const|let|var)\s+)on[a-z]+\s*=(?!=)/i,
  'a handler set by name': /setAttribute(?:NS)?\(\s*(?:[^,()]+,\s*)?['"`]on/i,
  'a javascript: URL': /javascript:/i,
};

const inlineCodeIn = (source: string) =>
  Object.entries(INLINE_CODE)
    .filter(([, pattern]) => pattern.test(source))
    .map(([what]) => what);

describe.each(DASHBOARDS.filter((name) => !INLINE_SCRIPT_DASHBOARDS.includes(name)))('%s', (name) => {
  it('has a script file', () => {
    expect(scriptFileOf(name)).not.toBeNull();
  });

  it('has no inline code in its markup or in what its script builds', () => {
    expect(inlineCodeIn(markupOf(name))).toEqual([]);
    expect(inlineCodeIn(scriptFileOf(name) ?? '')).toEqual([]);
  });
});

describe('the inline code guard', () => {
  it.each([
    ['<script>go()</script>', 'a <script> element'],
    ['<a onclick="go()">', 'a handler attribute'],
    ['<a onauxclick="go()">', 'a handler attribute'],
    ['<div\nonkeydown=go()>', 'a handler attribute'],
    ['el.innerHTML = `<form onsubmit="${x}">`;', 'a handler attribute'],
    ["el.setAttribute('onclick', 'go()');", 'a handler set by name'],
    ['<a href="javascript:go()">', 'a javascript: URL'],
  ])('flags %s', (source, what) => {
    expect(inlineCodeIn(source)).toContain(what);
  });

  it('accepts a property handler and a data attribute', () => {
    const source = 'reader.onload = read; const online = navigator.onLine; if (only === 1) go(); <a data-action="go">';
    expect(inlineCodeIn(`${source} chart = { onClick: null };`)).toEqual([]);
  });
});
