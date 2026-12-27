import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_PROTOCOL_VERSION,
  EXCLUDED_READS,
  FRAME_API_RULES,
  FrameInitSchema,
  READ_ALLOWLIST,
  frameApiIssue,
} from '../../../src/models/dashboard-bridge.js';

const namesIn = (code: string): string[] =>
  FRAME_API_RULES.filter((rule) => rule.pattern.test(code)).map((rule) => rule.api);

describe('READ_ALLOWLIST', () => {
  it('lists only GET routes under /api, once each', () => {
    const keys = READ_ALLOWLIST.map((route) => `${route.method} ${route.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    READ_ALLOWLIST.forEach((route) => {
      expect(route.method).toBe('GET');
      expect(route.path.startsWith('/api/')).toBe(true);
    });
  });

  it('never lists an excluded read', () => {
    const listed = READ_ALLOWLIST.map((route) => route.path);
    Object.keys(EXCLUDED_READS).forEach((path) => expect(listed).not.toContain(path));
  });
});

describe('FRAME_API_RULES', () => {
  it.each([
    ['fetch("/api/x")', 'fetch'],
    ['new XMLHttpRequest()', 'XMLHttpRequest'],
    ['new EventSource("/e")', 'EventSource'],
    ['new WebSocket(u)', 'WebSocket'],
    ['sessionStorage.getItem("a")', 'sessionStorage'],
    ['localStorage.setItem("a","b")', 'localStorage'],
    ['document.cookie', 'document.cookie'],
    ['window.parent.postMessage(1)', 'parent'],
    ['top.location = u', 'top'],
    ['window.top["location"]', 'top'],
    ['self.top.location.href', 'top'],
    ['const w = window.parent', 'parent'],
    ['top.document.body', 'top'],
    ['top["location"] = u', 'top'],
    ["parent['postMessage'](1)", 'parent'],
    ['window["top"].location', 'top'],
    ["self['parent']", 'parent'],
    ['parent.postMessage(1, "*")', 'parent'],
    ['if (top !== self) { top.location = self.location }', 'top'],
  ])('names %s', (code, api) => {
    expect(namesIn(code)).toContain(api);
  });

  it.each([
    'rect.top + 4',
    'el.parentElement.remove()',
    'const top = 3; box.style.top = top + "px"',
    'node.parent.name',
    'prefetch(x)',
    'topSpending.map(f)',
    'const top = rows.slice(0, 5); top.forEach(f)',
    'const parent = cats[0]; parent.name',
    'items.forEach(function (top) { top.name })',
    'parent.children.map(f)',
    'const top = rows; top[0]',
    'top[i].total',
    'parent["name"]',
    'const { top, parent } = pick(x); top.total + parent.total',
  ])('leaves %s alone', (code) => {
    expect(namesIn(code)).toEqual([]);
  });

  it('words an issue with the blocked name and its replacement', () => {
    const rule = FRAME_API_RULES[0]!;
    expect(frameApiIssue(rule)).toContain(rule.api);
    expect(frameApiIssue(rule)).toContain(rule.replacement);
  });
});

describe('FrameInitSchema', () => {
  const init = {
    protocol: 1,
    dashboard: 'x',
    locale: 'en',
    baseCurrency: 'USD',
    currencies: [{ code: 'USD', symbol: '$', decimals: 2 }],
    theme: 'dark',
  };

  it('takes settings only', () => {
    expect(FrameInitSchema.safeParse(init).success).toBe(true);
  });

  it('refuses a currency that carries more than its code, symbol and decimals', () => {
    expect(
      FrameInitSchema.safeParse({
        ...init,
        currencies: [{ code: 'USD', symbol: '$', decimals: 2, name: 'US Dollar' }],
      }).success,
    ).toBe(false);
  });

  it('refuses a key at the top level that it does not name', () => {
    expect(FrameInitSchema.safeParse({ ...init, token: 'secret' }).success).toBe(false);
  });

  it('refuses a protocol other than the current one, a locale it does not know and a missing theme', () => {
    expect(FrameInitSchema.safeParse({ ...init, protocol: 2 }).success).toBe(false);
    expect(FrameInitSchema.safeParse({ ...init, locale: 'fr' }).success).toBe(false);
    const { theme: _theme, ...withoutTheme } = init;
    expect(FrameInitSchema.safeParse(withoutTheme).success).toBe(false);
  });
});

describe('BRIDGE_PROTOCOL_VERSION', () => {
  it('is the version ui/patty-core.js declares', () => {
    const core = readFileSync(fileURLToPath(new URL('../../../ui/patty-core.js', import.meta.url)), 'utf8');
    expect(Number(/var PROTOCOL_VERSION = (\d+);/.exec(core)?.[1])).toBe(BRIDGE_PROTOCOL_VERSION);
  });
});

it('lets a framed dashboard read the change history', () => {
  expect(READ_ALLOWLIST.map((route) => route.path)).toContain('/api/changes');
});
