import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES } from '../../../../src/models/auth/message.js';
import { DEFAULT_LANDING_PATH } from '../../../../src/models/auth/origin.js';
import {
  normalizeUsername,
  EMAIL_CHARACTERS_MESSAGE,
  EMAIL_INVALID_MESSAGE,
  EMAIL_TOO_LONG_MESSAGE,
} from '../../../../src/models/auth/password.js';
import {
  ClaimedCodeEchoSchema,
  ClaimInviteFormSchema,
  CreateTokenFormSchema,
  InviteQuerySchema,
  InviteUserFormSchema,
  LoginFormSchema,
  NextQuerySchema,
  safeNextPath,
  SetRoleFormSchema,
  SetupFormSchema,
  SetupOpenedFieldsSchema,
  SignInCapFormSchema,
  StepUpFormSchema,
  UserParamsSchema,
} from '../../../../src/wire/in/auth.js';

describe('normalizeUsername', () => {
  it('trims and lower-cases so the UNIQUE index is case-insensitive', () => {
    expect(normalizeUsername('  RaFaEl ')).toBe('rafael');
  });

  it('folds compatibility forms (NFKC), so a lookalike full-width name collides with the plain one', () => {
    expect(normalizeUsername('ＲＡＦＡＥＬ')).toBe('rafael');
  });
});

describe('safeNextPath — open-redirect guard', () => {
  it.each(['/ui', '/ui/overview', '/ui/budget?month=3&year=2026', '/ui/a%20b'])(
    'keeps the same-origin path %s',
    (next) => {
      expect(safeNextPath(next)).toBe(next);
    },
  );

  it.each([
    undefined,
    '',
    'https://evil.example',
    'http://evil.example/ui',
    '//evil.example',
    '//evil.example/ui',
    '/\\evil.example',
    '\\\\evil.example',
    '/ui\\..\\evil',
    'javascript:alert(1)',
    'ui/overview',
    '/api/accounts',
    '/uix',
    '/ui/../api/accounts',
    '/ui/%2e%2e/%2e%2e/api',
    '/ui\r\nLocation: https://evil.example',
    '/ui\u0000',
    `/ui/${'a'.repeat(3000)}`,
  ])('falls back to the default for %j', (next) => {
    expect(safeNextPath(next)).toBe(DEFAULT_LANDING_PATH);
  });
});

describe('LoginFormSchema', () => {
  it('normalizes the username and validates next in one parse', () => {
    expect(LoginFormSchema.parse({ username: '  RaFaEl ', password: 'x', next: '/ui/budget' })).toEqual({
      username: 'rafael',
      password: 'x',
      next: '/ui/budget',
    });
  });

  it.each([
    ['padded with spaces', `  ${'a'.repeat(242)}@example.com  `],
    ['with far more spaces than letters', 'ana@example.com'.padEnd(2000)],
  ])('takes every e-mail setup takes, typed the same way: %s', (_label, typed) => {
    const setup = SetupFormSchema.safeParse({
      code: 'ABCD',
      username: typed,
      password: 'a long enough passphrase',
      passwordConfirm: 'a long enough passphrase',
    });
    expect(setup.data?.username).toBeDefined();
    expect(LoginFormSchema.safeParse({ username: typed, password: 'x' }).data?.username).toBe(setup.data?.username);
  });

  it('bounds the size of the name', () => {
    expect(LoginFormSchema.safeParse({ username: 'a'.repeat(2000), password: 'x' }).success).toBe(false);
  });

  it('turns an off-site next into the default rather than failing the form', () => {
    expect(LoginFormSchema.parse({ username: 'a', password: 'x', next: '//evil.example' }).next).toBe(
      DEFAULT_LANDING_PATH,
    );
    expect(LoginFormSchema.parse({ username: 'a', password: 'x' }).next).toBe(DEFAULT_LANDING_PATH);
  });

  it('accepts a password of any content (an unknown name must fail like a wrong password) but bounds its size', () => {
    expect(LoginFormSchema.safeParse({ username: 'a', password: 'short' }).success).toBe(true);
    expect(LoginFormSchema.safeParse({ username: 'a', password: 'x'.repeat(2000) }).success).toBe(false);
    expect(LoginFormSchema.safeParse({ username: '', password: 'x' }).success).toBe(false);
  });
});

describe('SetupOpenedFieldsSchema', () => {
  it('keeps the setup code and drops an empty or oversized request code', () => {
    expect(SetupOpenedFieldsSchema.parse({ code: 'ABCD', connect: 'WXYZ-1234' })).toEqual({
      code: 'ABCD',
      connect: 'WXYZ-1234',
    });
    expect(SetupOpenedFieldsSchema.parse({ code: 'ABCD', connect: '' })).toEqual({ code: 'ABCD' });
    expect(SetupOpenedFieldsSchema.parse({ code: 'ABCD', connect: 'x'.repeat(33) })).toEqual({ code: 'ABCD' });
    expect(SetupOpenedFieldsSchema.safeParse({ connect: 'WXYZ-1234' }).success).toBe(false);
  });
});

describe('SetupFormSchema', () => {
  const valid = {
    code: 'ABCD-EFGH',
    username: '  Ana@Example.COM ',
    password: 'correct horse battery',
    passwordConfirm: 'correct horse battery',
  };
  const withPassword = (password: string) => ({ ...valid, password, passwordConfirm: password });

  it('normalizes the e-mail', () => {
    expect(SetupFormSchema.parse(valid).username).toBe('ana@example.com');
  });

  it('enforces the password policy: at least 12 characters, no composition rules', () => {
    expect(SetupFormSchema.safeParse(withPassword('a'.repeat(11))).success).toBe(false);
    expect(SetupFormSchema.safeParse(withPassword('a'.repeat(12))).success).toBe(true);
    expect(SetupFormSchema.safeParse(withPassword('a'.repeat(1025))).success).toBe(false);
  });

  it('refuses two passwords that differ, on the confirmation field', () => {
    const parsed = SetupFormSchema.safeParse({ ...valid, passwordConfirm: 'correct horse battery!' });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(['passwordConfirm']);
  });

  it('takes the consent of an opened page: the request, a ticked box, access and duration', () => {
    const opened = { ...valid, intent: 'opened', connect: 'ABCD-EFGH', approve: 'on', access: 'read', duration: '7d' };
    expect(SetupFormSchema.parse(opened)).toMatchObject({ connect: 'ABCD-EFGH', approve: 'on', duration: '7d' });
    expect(SetupFormSchema.safeParse({ ...opened, approve: 'yes' }).success).toBe(false);
    expect(SetupFormSchema.safeParse({ ...opened, intent: 'launch' }).success).toBe(false);
  });

  it.each(['ana', 'ana@example', 'ana example@example.com', 'ana@@example.com', '<ana@example.com>'])(
    'refuses %j, which is not an e-mail',
    (username) => {
      const parsed = SetupFormSchema.safeParse({ ...valid, username });
      expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([EMAIL_INVALID_MESSAGE]);
      expect(EMAIL_INVALID_MESSAGE).toBe('Enter a valid e-mail address, in the format name@example.com.');
    },
  );

  it.each([
    'aná@example.com',
    'ana@exámple.com',
    'ana@xn--exmple-cua.example.com',
    'aná',
    '安娜@example.com',
    'a#b@example.com',
  ])('says that the characters of %j are not accepted yet, and the format', (username) => {
    const parsed = SetupFormSchema.safeParse({ ...valid, username });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([EMAIL_CHARACTERS_MESSAGE]);
    expect(EMAIL_CHARACTERS_MESSAGE).toMatch(/^PATTY does not accept .* accents.* yet\. .*name@example\.com\.$/);
  });

  it('says that an address is too long, and how long one may be', () => {
    const parsed = SetupFormSchema.safeParse({ ...valid, username: `${'a'.repeat(250)}@example.com` });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([EMAIL_TOO_LONG_MESSAGE]);
    expect(EMAIL_TOO_LONG_MESSAGE).toContain('at most 254 characters');
  });

  it('validates the NORMALIZED e-mail, so an expanding character cannot slip past the length limit', () => {
    // NFKC turns each 'ﬃ' into 'ffi': the raw value is under the limit, the stored one is not.
    expect(SetupFormSchema.safeParse({ ...valid, username: `${'ﬃ'.repeat(100)}@example.com` }).success).toBe(false);
    expect(SetupFormSchema.parse({ ...valid, username: 'ﬃ@example.com' }).username).toBe('ffi@example.com');
  });

  it('refuses the same name in an invitation', () => {
    expect(InviteUserFormSchema.safeParse({ username: 'ana', role: 'member', password: 'x' }).success).toBe(false);
    expect(InviteUserFormSchema.parse({ username: ' Ana@Example.com ', role: 'member', password: 'x' }).username).toBe(
      'ana@example.com',
    );
  });

  it('requires a code', () => {
    expect(SetupFormSchema.safeParse({ ...valid, code: '' }).success).toBe(false);
  });
});

describe('NextQuerySchema', () => {
  it('validates the next query parameter and defaults a missing or non-object query', () => {
    expect(NextQuerySchema.parse({ next: '/ui/budget' }).next).toBe('/ui/budget');
    expect(NextQuerySchema.parse({}).next).toBe(DEFAULT_LANDING_PATH);
    expect(NextQuerySchema.parse({ next: 'https://evil.example' }).next).toBe(DEFAULT_LANDING_PATH);
  });
});

describe('CreateTokenFormSchema', () => {
  it('accepts a named token with an access level and an expiry, trimming the name', () => {
    expect(CreateTokenFormSchema.parse({ name: '  laptop ', access: 'write', expiry: '90', password: 'pw' })).toEqual({
      name: 'laptop',
      access: 'write',
      expiry: '90',
      password: 'pw',
    });
  });

  it('has no "never": a token without an expiry cannot be created (ADR-034 §6)', () => {
    expect(
      CreateTokenFormSchema.safeParse({ name: 'ci', access: 'read', expiry: 'none', password: 'pw' }).success,
    ).toBe(false);
    expect(CreateTokenFormSchema.shape.expiry.options).toEqual(['30', '90', '365']);
  });

  it.each([
    [{ name: '', access: 'read', expiry: '30', password: 'pw' }],
    [{ name: '   ', access: 'read', expiry: '30', password: 'pw' }],
    [{ name: 'x'.repeat(81), access: 'read', expiry: '30', password: 'pw' }],
    [{ name: 'x', access: 'admin', expiry: '30', password: 'pw' }],
    [{ name: 'x', access: 'read', expiry: '7', password: 'pw' }],
    [{ name: 'x', access: 'read' }],
    [{ name: 'x', access: 'read', expiry: '30' }], // no password
    [{ name: 'x', access: 'read', expiry: '30', password: '' }],
  ])('rejects %j', (body) => {
    expect(CreateTokenFormSchema.safeParse(body).success).toBe(false);
  });
});

describe('the user-management forms', () => {
  const PASSWORD = 'correct horse battery staple';

  it('normalizes the invited e-mail like every other login, and takes a role from the enum', () => {
    const invite = { username: '  Ana@Example.com ', role: 'member', password: PASSWORD };
    expect(InviteUserFormSchema.parse(invite)).toEqual({ ...invite, username: 'ana@example.com' });
    expect(InviteUserFormSchema.safeParse({ ...invite, role: 'owner' }).success).toBe(false);
    expect(InviteUserFormSchema.safeParse({ ...invite, username: 'a b c' }).success).toBe(false);
  });

  it.each([
    [
      'InviteUserFormSchema',
      (password?: string) => InviteUserFormSchema.safeParse({ username: 'ana@example.com', role: 'admin', password }),
    ],
    ['StepUpFormSchema', (password?: string) => StepUpFormSchema.safeParse({ password })],
    ['SetRoleFormSchema', (password?: string) => SetRoleFormSchema.safeParse({ role: 'member', password })],
    [
      'SignInCapFormSchema',
      (password?: string) => SignInCapFormSchema.safeParse({ maxSignInDuration: '7d', password }),
    ],
  ])('%s asks for the admin’s password again: absent or empty is refused', (_name, parse) => {
    expect(parse(PASSWORD).success).toBe(true);
    expect(parse(undefined).success).toBe(false);
    expect(parse('').success).toBe(false);
    expect(parse('x'.repeat(2000)).success).toBe(false);
  });

  it('offers only the saved durations as a cap', () => {
    for (const maxSignInDuration of ['24h', '7d', '30d']) {
      expect(SignInCapFormSchema.safeParse({ maxSignInDuration, password: PASSWORD }).success).toBe(true);
    }
    for (const maxSignInDuration of ['session', '1h', '90d', '']) {
      expect(SignInCapFormSchema.safeParse({ maxSignInDuration, password: PASSWORD }).success).toBe(false);
    }
  });

  it('applies the setup password rule to a claim: 12 characters, no other rules', () => {
    expect(ClaimInviteFormSchema.safeParse({ code: 'ABCD', password: 'short' }).success).toBe(false);
    expect(ClaimInviteFormSchema.safeParse({ code: 'ABCD', password: 'a'.repeat(12) }).success).toBe(true);
    expect(ClaimInviteFormSchema.safeParse({ code: '', password: PASSWORD }).success).toBe(false);
    const longCode = ClaimInviteFormSchema.safeParse({ code: 'x'.repeat(65), password: PASSWORD });
    expect(longCode.error?.issues.map((issue) => issue.message)).toEqual([AUTH_MESSAGES.invalidInvite]);
  });

  it('echoes back only what a person could have typed into the code field', () => {
    expect(ClaimedCodeEchoSchema.parse({ code: 'ABCD-EFGH' })).toEqual({ code: 'ABCD-EFGH' });
    for (const hostile of [{ code: 42 }, { code: 'x'.repeat(65) }, {}, null, 'text', []]) {
      expect(ClaimedCodeEchoSchema.parse(hostile)).toEqual({ code: '' });
    }
  });

  it('reads the invite code from the link, ignoring anything that is not text', () => {
    expect(InviteQuerySchema.parse({ code: 'ABCD' })).toEqual({ code: 'ABCD' });
    expect(InviteQuerySchema.parse({ code: ['a', 'b'] })).toEqual({});
    expect(InviteQuerySchema.parse({})).toEqual({});
  });

  it('takes a user id from the path', () => {
    expect(UserParamsSchema.safeParse({ id: 'user-1' }).success).toBe(true);
    expect(UserParamsSchema.safeParse({ id: '' }).success).toBe(false);
  });
});
