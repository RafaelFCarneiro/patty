import { describe, expect, it } from 'vitest';
import {
  errorForLog,
  loggedMessageOf,
  redactSecretQuery,
  withoutQueryParameters,
} from '../../../../src/logic/auth/redact.js';
import {
  MAX_LOGGED_CAUSES,
  MAX_NESTED_URLS,
  REDACTED,
  REDACTED_QUERY_PARAMS,
} from '../../../../src/models/auth/redact.js';

describe('redactSecretQuery', () => {
  it('names the invite code parameter as a secret', () => {
    expect(REDACTED_QUERY_PARAMS).toContain('code');
  });

  it.each([
    ['/ui/access/invite?code=ABCD-EFGH', `/ui/access/invite?code=${REDACTED}`],
    ['/ui/access/invite?x=1&code=ABCD-EFGH&y=2', `/ui/access/invite?x=1&code=${REDACTED}&y=2`],
    ['/ui/access/invite?CODE=abcd', `/ui/access/invite?CODE=${REDACTED}`],
    ['/ui/access/invite?code=a%20b#frag', `/ui/access/invite?code=${REDACTED}#frag`],
    ['/ui/access/invite?code=', `/ui/access/invite?code=${REDACTED}`],
    ['/ui/access/invite?%63ode=SECRET', `/ui/access/invite?%63ode=${REDACTED}`],
    ['/ui/access/invite?x=1&%43%6F%64%65=SECRET&y=2', `/ui/access/invite?x=1&%43%6F%64%65=${REDACTED}&y=2`],
    ['/api/changes?who=ana%40example.com&limit=5', `/api/changes?who=${REDACTED}&limit=5`],
    ['/ui/access/invite?code=a&code=b', `/ui/access/invite?code=${REDACTED}&code=${REDACTED}`],
  ])('redacts the value in %s', (url, expected) => {
    expect(redactSecretQuery(url)).toBe(expected);
  });

  it.each(['/ui/access/invite', '/api/accounts?name=code', '/ui/x?barcode=123', '/ui/overview?month=9'])(
    'leaves %s alone',
    (url) => {
      expect(redactSecretQuery(url)).toBe(url);
    },
  );
});

describe('redactSecretQuery on a URL carried in `next`', () => {
  const next = (url: string): string => `next=${encodeURIComponent(url)}`;
  const carried = (url: string): string => next(url).replaceAll(encodeURIComponent(REDACTED), REDACTED);
  const secret = '/ui/connect?code=ABCD-EFGH';
  const clean = `/ui/connect?code=${REDACTED}`;

  it('redacts one level and leaves the other parameters as they were', () => {
    expect(redactSecretQuery(`/ui/access/email?x=a%20b&${next(secret)}&y=2#f`)).toBe(
      `/ui/access/email?x=a%20b&${carried(clean)}&y=2#f`,
    );
  });

  it('redacts two levels', () => {
    const inner = (url: string) => `/ui/access/email?${next(url)}`;
    const outer = redactSecretQuery(`/ui/login?${next(inner(secret))}`);

    expect(outer).not.toContain('ABCD');
    expect(decodeURIComponent(decodeURIComponent(outer))).toBe(`/ui/login?next=/ui/access/email?next=${clean}`);
  });

  it('redacts a value written without percent-encoding', () => {
    expect(redactSecretQuery(`/ui/login?next=/ui/access/email?next=${secret}`)).not.toContain('ABCD');
  });

  it.each(['%zz', '%2Fui%2Fconnect%3Fcode%3DABCD-EFGH%', '%E0%A4%A'])(
    'redacts the whole of a malformed value, %s',
    (value) => {
      expect(redactSecretQuery(`/ui/login?next=${value}&x=1`)).toBe(`/ui/login?next=${REDACTED}&x=1`);
    },
  );

  it('redacts the whole value beyond the deepest level it follows', () => {
    const nested = Array.from({ length: MAX_NESTED_URLS + 1 }).reduce<string>(
      (url) => `/ui/login?${next(url)}`,
      secret,
    );

    expect(redactSecretQuery(nested)).not.toContain('ABCD');
    expect(() => redactSecretQuery(`/ui/login?${'next=?'.repeat(5000)}`)).not.toThrow();
  });

  it.each(['/ui/login?next=%2Fui%2Foverview%3Fmonth%3D9', '/ui/login?next=/ui', '/ui/login?next='])(
    'leaves %s alone',
    (url) => {
      expect(redactSecretQuery(url)).toBe(url);
    },
  );
});

describe('withoutQueryParameters', () => {
  const failure = 'Failed query: select * from "users" where "username" = ?\nparams: ana@example.com,1';

  it('drops the bound values of a failed statement and keeps the statement', () => {
    expect(withoutQueryParameters(failure)).toBe(
      `Failed query: select * from "users" where "username" = ?\nparams: ${REDACTED}`,
    );
  });

  it('drops a bound value that looks like a stack frame', () => {
    expect(withoutQueryParameters('select ?\nparams: login\n    at ana@example.com')).toBe(
      `select ?\nparams: ${REDACTED}`,
    );
  });

  it('leaves any other message as it is', () => {
    expect(withoutQueryParameters('connect ECONNREFUSED')).toBe('connect ECONNREFUSED');
  });
});

describe('errorForLog', () => {
  const failed = (message: string, cause?: Error) =>
    Object.assign(new TypeError(message, { cause }), { params: ['ana@example.com'], code: 'E_DB' });

  it('keeps the type, the code and every cause, without any bound value', () => {
    const error = failed('Failed query: select ?\nparams: ana@example.com', new Error('constraint\nparams: bo@x.co'));

    const logged = errorForLog(error);

    expect(logged).toMatchObject({ type: 'TypeError', code: 'E_DB' });
    expect(logged.message).toBe(`Failed query: select ?\nparams: ${REDACTED}: constraint\nparams: ${REDACTED}`);
    expect(logged.stack).toContain('caused by: Error: constraint');
    expect(JSON.stringify(logged)).not.toMatch(/ana@|bo@/);
  });

  it('keeps the frames of the stack, and nothing of a bound value that looks like one', () => {
    const error = failed('select ?\nparams: login\n    at ana@example.com,$&');
    const frames = error.stack?.slice(error.stack.indexOf('$&') + 2);

    expect(frames).toContain('\n    at ');
    expect(errorForLog(error)).toMatchObject({
      message: `select ?\nparams: ${REDACTED}`,
      stack: `TypeError: select ?\nparams: ${REDACTED}${frames}`,
    });
  });

  it.each(['rewritten', ''])('drops the bound values from a stack that no longer holds its message, %j', (message) => {
    const error = failed('select ?\nparams: login\n    at ana@example.com');
    const { stack } = error;
    Object.assign(error, { message, stack });

    expect(errorForLog(error).stack).toBe(`TypeError: select ?\nparams: ${REDACTED}`);
  });

  it('ends on a cause chain that loops', () => {
    const loop = new Error('again');
    loop.cause = loop;

    expect(errorForLog(loop).message.split(': ')).toHaveLength(MAX_LOGGED_CAUSES);
  });

  it('names what was thrown when it is no Error', () => {
    expect(errorForLog('boom')).toMatchObject({ type: 'string', message: '', stack: '' });
  });
});

describe('loggedMessageOf', () => {
  const error = new Error('Failed query: select ?\nparams: ana@example.com');
  const clean = `Failed query: select ?\nparams: ${REDACTED}`;

  it('takes the message of an error given alone or as `err`', () => {
    expect(loggedMessageOf(error)).toBe(clean);
    expect(loggedMessageOf({ err: error })).toBe(clean);
  });

  it.each([undefined, null, 'text', { err: 'text' }, {}])('has none for %j', (first) => {
    expect(loggedMessageOf(first)).toBeUndefined();
  });
});
