import { describe, expect, it } from 'vitest';
import { DASHBOARDS, INLINE_SCRIPT_DASHBOARDS, markupOf, scriptFileOf } from './dashboard-sources.js';

// A bundled dashboard has to work with inline code blocked (design 029 section 8): its script is a file, and no
// element it writes, in its markup or in the HTML its script builds, carries code.
const EVENTS =
  'abort|blur|change|click|contextmenu|dblclick|drag\\w*|drop|error|focus\\w*|input|invalid|key\\w+|load|mouse\\w+|' +
  'paste|pointer\\w+|reset|scroll|select|submit|toggle|touch\\w+|transition\\w+|animation\\w+|wheel';

// A handler attribute: `onclick=` after a space, a quote or a tag. `reader.onload =` sets a property, not an attribute.
const INLINE_CODE = {
  'a <script> element': /<script\b/i,
  'a handler attribute': new RegExp(`(?<![\\w.$-])on(?:${EVENTS})\\s*=`, 'i'),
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
    ['<div\nonkeydown=go()>', 'a handler attribute'],
    ['el.innerHTML = `<form onsubmit="${x}">`;', 'a handler attribute'],
    ["el.setAttribute('onclick', 'go()');", 'a handler set by name'],
    ['<a href="javascript:go()">', 'a javascript: URL'],
  ])('flags %s', (source, what) => {
    expect(inlineCodeIn(source)).toContain(what);
  });

  it('accepts a property handler and a data attribute', () => {
    expect(inlineCodeIn('reader.onload = read; <a data-action="go">; chart = { onClick: null };')).toEqual([]);
  });
});
