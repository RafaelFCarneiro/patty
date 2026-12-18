import { describe, expect, it } from 'vitest';
import * as confirmations from '../../../../src/diplomat/auth/confirmations.js';
import { OWNER_PRINCIPAL, PrincipalVia, type Principal } from '../../../../src/models/auth/principal.js';
import { DeleteTarget, OpenedConfirmationKind, type ConfirmationClaims } from '../../../../src/models/deletion.js';

const KEY = Buffer.alloc(32, 1);
const OTHER_KEY = Buffer.alloc(32, 2);
const CLAIMS: ConfirmationClaims = {
  target: DeleteTarget.enum.tag,
  id: 'tag-1',
  version: 4,
  digest: 'abc',
  expiresAt: '2026-06-01T12:05:00.000Z',
};
const viaToken = (tokenId: string, userId = 'user-1'): Principal => ({
  ...OWNER_PRINCIPAL,
  userId,
  via: PrincipalVia.enum.token,
  tokenId,
});
const viaSession = (sessionId: string): Principal => ({
  ...OWNER_PRINCIPAL,
  userId: 'user-1',
  via: PrincipalVia.enum.session,
  sessionId,
});
const sealed = (principal: Principal, key = KEY) => confirmations.forCaller(async () => key, principal).seal(CLAIMS);
const openedBy = async (principal: Principal, value: string, key = KEY) =>
  confirmations.forCaller(async () => key, principal).open(value);

describe('credentialOf', () => {
  it('names the user, how the request came in and the credential it presented', () => {
    expect(confirmations.credentialOf(viaToken('token-1'))).toEqual(['user-1', PrincipalVia.enum.token, 'token-1']);
    expect(confirmations.credentialOf(viaSession('session-1'))).toEqual([
      'user-1',
      PrincipalVia.enum.session,
      'session-1',
    ]);
    expect(confirmations.credentialOf(OWNER_PRINCIPAL)).toEqual([
      OWNER_PRINCIPAL.userId,
      PrincipalVia.enum.owner,
      null,
    ]);
  });
});

describe('forCaller', () => {
  it('opens what it sealed for the same caller, its claims intact', async () => {
    const value = await sealed(viaToken('token-1'));
    expect(await openedBy(viaToken('token-1'), value)).toEqual({
      kind: OpenedConfirmationKind.enum.opened,
      claims: CLAIMS,
      signedForCaller: true,
    });
  });

  it('does not take a value sealed for another credential, another kind of credential or another user', async () => {
    const value = await sealed(viaToken('token-1'));
    expect(await openedBy(viaToken('token-2'), value)).toMatchObject({ signedForCaller: false });
    expect(await openedBy(viaToken('token-1', 'user-2'), value)).toMatchObject({ signedForCaller: false });
    expect(await openedBy(viaSession('token-1'), value)).toMatchObject({ signedForCaller: false });
  });

  it('accepts a value another process sealed with the same key, and none sealed with another key', async () => {
    const value = await sealed(viaToken('token-1'));
    expect(await openedBy(viaToken('token-1'), value, KEY)).toMatchObject({ signedForCaller: true });
    expect(await openedBy(viaToken('token-1'), value, OTHER_KEY)).toMatchObject({ signedForCaller: false });
  });

  it('does not accept claims changed after sealing, such as a later expiry', async () => {
    const [, signature] = (await sealed(viaToken('token-1'))).split('.');
    const forged = Buffer.from(JSON.stringify({ ...CLAIMS, expiresAt: '2099-01-01T00:00:00.000Z' })).toString(
      'base64url',
    );
    expect(await openedBy(viaToken('token-1'), `${forged}.${signature}`)).toMatchObject({ signedForCaller: false });
  });

  it.each([
    ['no separator', 'abc'],
    ['too many parts', 'a.b.c'],
    ['claims that are not JSON', `${Buffer.from('nope').toString('base64url')}.sig`],
    ['claims missing a field', `${Buffer.from(JSON.stringify({ id: 'x' })).toString('base64url')}.sig`],
    ['claims with an extra field', `${Buffer.from(JSON.stringify({ ...CLAIMS, extra: 1 })).toString('base64url')}.sig`],
  ])('reads a value with %s as unreadable', async (_case, value) => {
    expect(await openedBy(viaToken('token-1'), value)).toEqual({ kind: OpenedConfirmationKind.enum.unreadable });
  });

  it('never puts the key in the value it seals', async () => {
    const value = await sealed(viaToken('token-1'));
    expect(value).not.toContain(KEY.toString('hex'));
    expect(value).not.toContain(KEY.toString('base64url'));
  });
});
