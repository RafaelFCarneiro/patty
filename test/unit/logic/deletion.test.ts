import { describe, expect, it } from 'vitest';
import { boundTo, claimsFor, previewOf, verifyConfirmation } from '../../../src/logic/deletion.js';
import {
  ConfirmationErrorCode,
  confirmationError,
  DELETE_CONFIRMATION_TTL_MS,
  DELETE_PREVIEW_HINT,
  DeletePreviewStatus,
  DeleteTarget,
  OpenedConfirmationKind,
  type BoundSubject,
  type ConfirmationClaims,
  type OpenedConfirmation,
} from '../../../src/models/deletion.js';
import { Remedy } from '../../../src/models/remedy.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');
const WOULD_DELETE = { tag: 'work', transactions: 3 };
const subject = boundTo({ target: DeleteTarget.enum.tag, id: 'tag-1', version: 4 }, WOULD_DELETE);
const claims = claimsFor(subject, NOW);
const opened = (overrides: Partial<ConfirmationClaims> = {}, signedForCaller = true): OpenedConfirmation => ({
  kind: OpenedConfirmationKind.enum.opened,
  claims: { ...claims, ...overrides },
  signedForCaller,
});
const refusalOf = (presented: OpenedConfirmation, current: BoundSubject = subject, now = NOW) =>
  verifyConfirmation(presented, current, now)._unsafeUnwrapErr().code;

describe('boundTo', () => {
  it('binds a value the preview does not show, and leaves the digest alone without one', () => {
    const bound = boundTo(subject, WOULD_DELETE, ['a']).digest;
    expect(bound).not.toBe(subject.digest);
    expect(boundTo(subject, WOULD_DELETE, ['b']).digest).not.toBe(bound);
    expect(boundTo(subject, WOULD_DELETE, undefined).digest).toBe(subject.digest);
  });

  it('binds the same preview to the same digest, and any change of it to another', () => {
    expect(boundTo(subject, WOULD_DELETE).digest).toBe(subject.digest);
    expect(boundTo(subject, { ...WOULD_DELETE, transactions: 4 }).digest).not.toBe(subject.digest);
  });
});

describe('claimsFor and previewOf', () => {
  it('lets a confirmation live for the named lifetime from the preview', () => {
    expect(Date.parse(claims.expiresAt) - NOW.getTime()).toBe(DELETE_CONFIRMATION_TTL_MS);
    expect(DELETE_CONFIRMATION_TTL_MS).toBe(5 * 60_000);
  });

  it('answers the dry-run shape plus the status, the value and when it expires', () => {
    expect(previewOf(WOULD_DELETE, 'value', claims.expiresAt)).toEqual({
      status: DeletePreviewStatus.enum.needs_confirmation,
      deleted: false,
      dryRun: true,
      wouldDelete: WOULD_DELETE,
      confirmation: 'value',
      expiresAt: claims.expiresAt,
      hint: DELETE_PREVIEW_HINT,
    });
  });
});

describe('verifyConfirmation', () => {
  it('confirms the value issued for this caller, record, version and preview, before it expires', () => {
    expect(verifyConfirmation(opened(), subject, NOW).isOk()).toBe(true);
    expect(verifyConfirmation(opened(), subject, new Date(Date.parse(claims.expiresAt) - 1)).isOk()).toBe(true);
  });

  it('refuses a value it cannot read, and one signed for another caller, alike', () => {
    expect(refusalOf({ kind: OpenedConfirmationKind.enum.unreadable })).toBe(
      ConfirmationErrorCode.enum.confirmation_invalid,
    );
    expect(refusalOf(opened({}, false))).toBe(ConfirmationErrorCode.enum.confirmation_invalid);
  });

  it('refuses a value for another record, or the same id under another delete', () => {
    expect(refusalOf(opened({ id: 'tag-2' }))).toBe(ConfirmationErrorCode.enum.confirmation_other_record);
    expect(refusalOf(opened({ target: DeleteTarget.enum.dashboard }))).toBe(
      ConfirmationErrorCode.enum.confirmation_other_record,
    );
  });

  it('refuses a value at or past its expiry', () => {
    expect(refusalOf(opened(), subject, new Date(claims.expiresAt))).toBe(
      ConfirmationErrorCode.enum.confirmation_expired,
    );
  });

  it('refuses a record edited since the preview, or whose preview now shows something else', () => {
    expect(refusalOf(opened(), { ...subject, version: 5 })).toBe(ConfirmationErrorCode.enum.record_changed);
    expect(refusalOf(opened(), boundTo(subject, { ...WOULD_DELETE, transactions: 4 }))).toBe(
      ConfirmationErrorCode.enum.record_changed,
    );
  });

  it('says another record before it says expired', () => {
    expect(refusalOf(opened({ id: 'tag-2' }), subject, new Date(claims.expiresAt))).toBe(
      ConfirmationErrorCode.enum.confirmation_other_record,
    );
  });

  it('answers each refusal with its neutral message and the delete to preview again', () => {
    const error = verifyConfirmation(opened({}, false), subject, NOW)._unsafeUnwrapErr();
    expect(error).toEqual({
      code: ConfirmationErrorCode.enum.confirmation_invalid,
      message: confirmationError(ConfirmationErrorCode.enum.confirmation_invalid, DeleteTarget.enum.tag).message,
      remedy: Remedy.enum.delete_tag,
    });
  });
});
