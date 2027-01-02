import { describe, expect, it } from 'vitest';
import { notSignedInMessage, setupBanner } from '../../../../src/logic/auth/message.js';
import { connectUrl } from '../../../../src/logic/auth/origin.js';
import { STDIO_MESSAGES, TERMINAL_SETUP_HINT } from '../../../../src/models/auth/message.js';
import { NPX_COMMAND } from '../../../../src/models/package.js';

describe('setupBanner', () => {
  it('shows the code, where to use it and when it expires', () => {
    const banner = setupBanner({
      code: 'ABCD-EFGH-JKMN-PQRS-TVWX',
      setupUrl: 'http://127.0.0.1:51737/ui/setup',
      expiresAt: '2026-10-07T12:30:00.000Z',
    });
    expect(banner).toContain('ABCD-EFGH-JKMN-PQRS-TVWX');
    expect(banner).toContain('http://127.0.0.1:51737/ui/setup');
    expect(banner).toContain('2026-10-07T12:30:00.000Z');
  });

  it('also names the terminal route, from the shared constant', () => {
    const banner = setupBanner({ code: 'ABCD', setupUrl: 'http://127.0.0.1:51737/ui/setup', expiresAt: 'later' });
    expect(banner).toContain(TERMINAL_SETUP_HINT);
    expect(TERMINAL_SETUP_HINT).toBe('or run `npx @rfc0/patty@latest auth setup` in a terminal');
  });
});

describe('notSignedInMessage', () => {
  const ORIGIN = 'http://127.0.0.1:51737';

  it('names the link and the code, and nothing but the user code travels in the URL', () => {
    const message = notSignedInMessage({ origin: ORIGIN, userCode: 'ABCD-EFGH', ownerUnclaimed: false });
    expect(message).toBe(
      'PATTY: not signed in. Open http://127.0.0.1:51737/ui/connect?code=ABCD-EFGH and confirm the code ABCD-EFGH.',
    );
    expect(connectUrl(ORIGIN, 'ABCD-EFGH')).toBe('http://127.0.0.1:51737/ui/connect?code=ABCD-EFGH');
  });

  it('points an unclaimed owner at the pinned setup command', () => {
    const message = notSignedInMessage({ origin: ORIGIN, userCode: 'ABCD-EFGH', ownerUnclaimed: true });
    expect(message).toContain(`Owner not set up yet? Run \`${NPX_COMMAND} auth setup\`.`);
    expect(NPX_COMMAND).toBe('npx @rfc0/patty@latest');
  });

  it('without an HTTP server says to log in from a terminal or set PATTY_TOKEN, with no link', () => {
    const message = notSignedInMessage({ origin: null, userCode: null, ownerUnclaimed: false });
    expect(message).toBe(STDIO_MESSAGES.notSignedInWithoutHttp);
    expect(message).toContain(`${NPX_COMMAND} login`);
    expect(message).toContain('PATTY_TOKEN');
    expect(message).not.toContain('/ui/connect');
  });

  it('has no unpinned npx command in any of its wording', () => {
    const wording = [
      STDIO_MESSAGES.notSignedInWithoutHttp,
      STDIO_MESSAGES.ownerUnclaimedHint,
      STDIO_MESSAGES.invalidEnvToken,
    ].join('\n');
    for (const [command] of wording.matchAll(/npx [^\s`]+/g)) expect(command).toBe('npx @rfc0/patty@latest');
  });
});

// ADR-039 §2: the setup code never enters the conversation. No stdio message takes it, and none has room for one.
describe('STDIO_MESSAGES never carry a setup code', () => {
  const SETUP_CODE_SHAPE = /[0-9A-Z]{4}(-[0-9A-Z]{4}){4}/;
  const rendered = Object.entries(STDIO_MESSAGES).map(([name, message]) => [
    name,
    typeof message === 'function' ? message('http://127.0.0.1:51737/ui/connect?code=WXYZ-1234', 'WXYZ-1234') : message,
  ]);

  it.each(rendered)('%s', (_name, text) => {
    expect(text).not.toMatch(SETUP_CODE_SHAPE);
    expect(text).not.toContain('/ui/setup');
  });

  it('takes nothing but a link and a user code, whatever the message', () => {
    Object.values(STDIO_MESSAGES)
      .filter((message) => typeof message === 'function')
      .forEach((message) => expect(message.length).toBeLessThanOrEqual(2));
  });

  it('says the page opened, with neither a link nor a code in it', () => {
    expect(STDIO_MESSAGES.setupOpened).toBe(
      "PATTY: let's create your login. A page opened in your browser: enter your e-mail and choose a password " +
        'there, then ask me again.',
    );
    expect(STDIO_MESSAGES.setupOpened).not.toMatch(/https?:|code/i);
  });
});
