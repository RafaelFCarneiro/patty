import { describe, expect, it } from 'vitest';
import * as authAdapters from '../../../src/adapters/auth.js';
import { SignInDuration } from '../../../src/models/auth/grant.js';
import { TokenAccess } from '../../../src/models/auth/token.js';
import { CHECKBOX_ON, SetupFormSchema } from '../../../src/wire/in/auth.js';

const PASSWORD = 'correct horse battery';
const claim = { code: 'ABCD-EFGH', username: 'ana@example.com', password: PASSWORD };
const form = (fields: Record<string, string>) =>
  SetupFormSchema.parse({ ...claim, passwordConfirm: PASSWORD, ...fields });
const consent = {
  connect: 'WXYZ-1234',
  approve: CHECKBOX_ON,
  access: TokenAccess.enum.write,
  duration: SignInDuration.enum['7d'],
};

describe('setupFormToModel — the setup form as a claim', () => {
  it('approves the opened page’s request when the consent stayed ticked', () => {
    expect(authAdapters.setupFormToModel(form(consent))).toEqual({
      ...claim,
      approval: { userCode: 'WXYZ-1234', access: TokenAccess.enum.write, duration: SignInDuration.enum['7d'] },
    });
  });

  it.each([
    ['the box unticked', 'approve'],
    ['no request named', 'connect'],
    ['no access chosen', 'access'],
    ['no duration chosen', 'duration'],
  ])('claims only, with %s', (_case, missing) => {
    const { [missing as keyof typeof consent]: _dropped, ...rest } = consent;
    expect(authAdapters.setupFormToModel(form(rest))).toEqual({ ...claim, approval: null });
  });
});
