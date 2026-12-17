import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DeleteConfirmations } from '../../controllers/deps.js';
import type { Principal } from '../../models/auth/principal.js';
import {
  type ConfirmationClaims,
  ConfirmationClaimsSchema,
  type OpenedConfirmation,
  OpenedConfirmationKind,
} from '../../models/deletion.js';

const MAC_ALGORITHM = 'sha256';
const ENCODING = 'base64url';
const SEPARATOR = '.';
const UNREADABLE: OpenedConfirmation = { kind: OpenedConfirmationKind.enum.unreadable };

/** Who asked: the user, and the credential the request presented (a token, a browser session, or how it came in). */
export const callerOf = (principal: Principal): readonly [string, string] => [
  principal.userId,
  principal.tokenId ?? principal.sessionId ?? principal.via,
];

const macOf = (key: Buffer, claims: ConfirmationClaims, caller: readonly [string, string]): Buffer =>
  createHmac(MAC_ALGORITHM, key)
    .update(JSON.stringify([claims.target, claims.id, claims.version, claims.digest, claims.expiresAt, ...caller]))
    .digest();

const decodeClaims = (payload: string): ConfirmationClaims | null => {
  try {
    const decoded = ConfirmationClaimsSchema.strict().safeParse(JSON.parse(Buffer.from(payload, ENCODING).toString()));
    return decoded.success ? decoded.data : null;
  } catch {
    return null;
  }
};

const isSameMac = (expected: Buffer, presented: Buffer): boolean =>
  expected.length === presented.length && timingSafeEqual(expected, presented);

/** `<claims>.<signature>`: the claims readable, the caller bound only by the signature, which only `key` makes. */
export const confirmationsFor = (key: () => Promise<Buffer>, principal: Principal): DeleteConfirmations => {
  const caller = callerOf(principal);
  return {
    seal: async (claims) => {
      const payload = Buffer.from(JSON.stringify(claims)).toString(ENCODING);
      return `${payload}${SEPARATOR}${macOf(await key(), claims, caller).toString(ENCODING)}`;
    },
    open: async (value) => {
      const [payload, signature, ...rest] = value.split(SEPARATOR);
      const claims = payload === undefined || rest.length > 0 ? null : decodeClaims(payload);
      if (claims === null || signature === undefined) return UNREADABLE;
      const signedForCaller = isSameMac(macOf(await key(), claims, caller), Buffer.from(signature, ENCODING));
      return { kind: OpenedConfirmationKind.enum.opened, claims, signedForCaller };
    },
  };
};
