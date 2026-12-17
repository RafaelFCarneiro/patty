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

type Credential = readonly [userId: string, via: string, id: string | null];

/** Who asked: the user, how the request came in, and the credential it presented (a token or a browser session). */
export const credentialOf = (principal: Principal): Credential => [
  principal.userId,
  principal.via,
  principal.tokenId ?? principal.sessionId ?? null,
];

const macOf = (key: Buffer, claims: ConfirmationClaims, caller: Credential): Buffer =>
  createHmac(MAC_ALGORITHM, key)
    .update(JSON.stringify([claims.target, claims.id, claims.version, claims.digest, claims.expiresAt, ...caller]))
    .digest();

const decodeClaims = (payload: string): ConfirmationClaims | null => {
  try {
    const decoded = ConfirmationClaimsSchema.safeParse(JSON.parse(Buffer.from(payload, ENCODING).toString()));
    return decoded.success ? decoded.data : null;
  } catch {
    return null;
  }
};

const isSameMac = (expected: Buffer, presented: Buffer): boolean =>
  expected.length === presented.length && timingSafeEqual(expected, presented);

/** `<claims>.<signature>`: the claims readable, the caller bound only by the signature, which only `key` makes. */
export const forCaller = (key: () => Promise<Buffer>, principal: Principal): DeleteConfirmations => {
  const caller = credentialOf(principal);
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
