import { describe, expect, it } from 'vitest';
import { canOpenBrowser, isOpenFor, isReopenDue, pageUrl } from '../../../../src/logic/auth/setup-launch.js';
import { SETUP_REOPEN_INTERVAL_MS, type BrowserFacts } from '../../../../src/models/auth/setup-launch.js';

const ORIGIN = 'http://127.0.0.1:51737';

describe('pageUrl — the setup page with both codes in the fragment (ADR-039 §2)', () => {
  it('puts the setup code and the user code after `#`, never in the path or the query', () => {
    const url = new URL(pageUrl(ORIGIN, 'ABCD-EFGH-JKLM', 'WXYZ-1234'));
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe('/ui/setup');
    expect(url.search).toBe('');
    expect(Object.fromEntries(new URLSearchParams(url.hash.slice(1)))).toEqual({
      code: 'ABCD-EFGH-JKLM',
      connect: 'WXYZ-1234',
    });
  });

  it('encodes the values, so nothing in them can add a parameter', () => {
    const url = new URL(pageUrl(ORIGIN, 'A&connect=EVIL', 'B C'));
    expect(new URLSearchParams(url.hash.slice(1)).getAll('connect')).toEqual(['B C']);
  });
});

describe('canOpenBrowser — the "cannot open" cases (ADR-039 §4)', () => {
  const desktop: BrowserFacts = {
    httpEnabled: true,
    publicUrl: undefined,
    platform: 'darwin',
    display: undefined,
    waylandDisplay: undefined,
  };

  it.each([
    ['macOS', desktop, true],
    ['Windows', { ...desktop, platform: 'win32' }, true],
    ['Linux with X11', { ...desktop, platform: 'linux', display: ':0' }, true],
    ['Linux with Wayland', { ...desktop, platform: 'linux', waylandDisplay: 'wayland-0' }, true],
    ['no HTTP page (PATTY_HTTP=false)', { ...desktop, httpEnabled: false }, false],
    ['not on this machine (PUBLIC_URL set)', { ...desktop, publicUrl: 'https://patty.example.com' }, false],
    ['Linux with no display', { ...desktop, platform: 'linux' }, false],
    ['Linux with an empty DISPLAY', { ...desktop, platform: 'linux', display: '' }, false],
  ])('%s → %s', (_name, facts, expected) => {
    expect(canOpenBrowser(facts as BrowserFacts)).toBe(expected);
  });
});

describe('isReopenDue — at most once a minute (ADR-039 §5)', () => {
  const opened = new Date('2026-12-11T12:00:00.000Z');
  const after = (ms: number) => new Date(opened.getTime() + ms);

  it('is due when nothing was opened yet', () => {
    expect(isReopenDue(null, opened)).toBe(true);
  });

  it('is not due within the minute, and due from the minute on', () => {
    expect(isReopenDue(opened, after(SETUP_REOPEN_INTERVAL_MS - 1))).toBe(false);
    expect(isReopenDue(opened, after(SETUP_REOPEN_INTERVAL_MS))).toBe(true);
  });
});

describe('isOpenFor — the open page serves only the request and origin it was opened for', () => {
  const opened = { at: new Date(), origin: 'http://127.0.0.1:51737', userCode: 'WXYZ-1234' };

  it('is the same page for the same request on the same origin', () => {
    expect(isOpenFor(opened, opened.origin, opened.userCode)).toBe(true);
  });

  it('is not for a new request or another origin', () => {
    expect(isOpenFor(opened, opened.origin, 'ABCD-5678')).toBe(false);
    expect(isOpenFor(opened, 'http://127.0.0.1:40000', opened.userCode)).toBe(false);
  });
});
