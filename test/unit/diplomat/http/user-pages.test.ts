import { describe, expect, it } from 'vitest';
import { takenInviteHint } from '../../../../src/diplomat/http/user-pages.js';
import { LOGIN_JUST_CHANGED } from '../../../../src/models/auth/message.js';

describe('takenInviteHint', () => {
  it('claims nothing about a person who no longer holds the e-mail', () => {
    expect(takenInviteHint([], { username: 'ana@example.com', actingUserId: 'owner' })).toBe(LOGIN_JUST_CHANGED);
  });
});
