import { describe, expect, it } from 'vitest';
import {
  errorForLog,
  loggedMessageOf,
  redactSecretQuery,
  withoutQueryParameters,
} from '../../../../src/logic/auth/redact.js';
import { MAX_LOGGED_CAUSES, REDACTED, SECRET_QUERY_PARAMS } from '../../../../src/models/auth/redact.js';

describe('redactSecretQuery', () => {
  it('names the invite code parameter as a secret', () => {
    expect(SECRET_QUERY_PARAMS).toContain('code');
  });

  it.each([
    ['/ui/access/invite?code=ABCD-EFGH', `/ui/access/invite?code=${REDACTED}`],
    ['/ui/access/invite?x=1&code=ABCD-EFGH&y=2', `/ui/access/invite?x=1&code=${REDACTED}&y=2`],
    ['/ui/access/invite?CODE=abcd', `/ui/access/invite?CODE=${REDACTED}`],
    ['/ui/access/invite?code=a%20b#frag', `/ui/access/invite?code=${REDACTED}#frag`],
    ['/ui/access/invite?code=', `/ui/access/invite?code=${REDACTED}`],
    ['/ui/access/invite?%63ode=SECRET', `/ui/access/invite?%63ode=${REDACTED}`],
    ['/ui/access/invite?x=1&%43%6F%64%65=SECRET&y=2', `/ui/access/invite?x=1&%43%6F%64%65=${REDACTED}&y=2`],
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

describe('withoutQueryParameters', () => {
  const failure = 'Failed query: select * from "users" where "username" = ?\nparams: ana@example.com,1';

  it('drops the bound values of a failed statement and keeps the statement', () => {
    expect(withoutQueryParameters(failure)).toBe(
      `Failed query: select * from "users" where "username" = ?\nparams: ${REDACTED}`,
    );
  });

  it('drops them from a stack too, keeping its frames and what follows', () => {
    const stack = `Error: ${failure}\n    at run (session.js:1:1)\ncaused by: Error: ${failure}`;

    const clean = withoutQueryParameters(stack);

    expect(clean).not.toContain('ana@example.com');
    expect(clean).toContain('    at run (session.js:1:1)\ncaused by: Error: Failed query');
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
