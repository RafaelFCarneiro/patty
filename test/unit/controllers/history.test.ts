import { describe, expect, it } from 'vitest';
import { clear } from '../../../src/controllers/history.js';
import type { HistoryClearingDeps } from '../../../src/controllers/deps.js';
import { authErrors } from '../../../src/models/auth/errors.js';
import { OWNER_PRINCIPAL, PrincipalVia } from '../../../src/models/auth/principal.js';

/** Refused before anything is read: these dependencies answer nothing. */
const unreachable = {} as HistoryClearingDeps;

describe('clearing the history', () => {
  it.each([PrincipalVia.enum.token, PrincipalVia.enum.stdio, PrincipalVia.enum.owner])(
    'is for a signed-in browser session, not for %s',
    async (via) => {
      const result = await clear(
        unreachable,
        { ...OWNER_PRINCIPAL, via },
        {
          account: OWNER_PRINCIPAL.userId,
          password: 'right',
          upTo: 1,
        },
      );

      expect(result._unsafeUnwrapErr()).toEqual(authErrors.sessionRequired);
    },
  );
});
