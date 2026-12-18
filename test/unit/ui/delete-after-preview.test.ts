import { describe, expect, it } from 'vitest';
import { ConfirmationErrorCode } from '../../../src/models/deletion.js';
import { bootShellHelpers } from './fragment-sandbox.js';

// window.PATTY.deleteAfterPreview, from the real ui/app.js: the two steps of a delete, and the shell's own words for a
// refused confirmation in every language.
const PRECONDITION_REQUIRED = 428;
const LANGUAGES = ['en', 'pt', 'es'] as const;
const URL = '/api/tags/t1';
const WOULD_DELETE = { tag: 'travel', transactions: 2 };

type Sent = { url: string; method: string; headers: Record<string, string>; body: unknown };
type Reply = { status: number; ok: boolean; json: () => Promise<unknown> };

const replyOf = (status: number, body: unknown): Reply => ({
  status,
  ok: status < 300,
  json: () => Promise.resolve(body),
});

const shellWith = async (replies: Reply[], language = 'en') => {
  const sent: Sent[] = [];
  const fetch = (url: string, init?: { method: string; headers: Record<string, string>; body: string }) => {
    if (url.startsWith('/api/status')) return Promise.resolve(replyOf(200, { locale: language }));
    if (url !== URL) return Promise.resolve(replyOf(200, []));
    sent.push({
      url,
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: JSON.parse(init?.body ?? 'null'),
    });
    return Promise.resolve(replies.shift() ?? replyOf(500, {}));
  };
  const shell = await bootShellHelpers(language, { fetch: fetch as (url: string, init?: unknown) => unknown });
  return { shell, sent };
};

const preview = replyOf(PRECONDITION_REQUIRED, { wouldDelete: WOULD_DELETE, confirmation: 'value-1' });

describe('deleteAfterPreview', () => {
  it('sends the request, asks about what would go, then sends it again with the confirmation', async () => {
    const { shell, sent } = await shellWith([preview, replyOf(200, { deleted: true })]);
    const asked: unknown[] = [];
    const res = (await shell.deleteAfterPreview(URL, { method: 'POST', body: { card: 'Visa' } }, (wouldDelete) => {
      asked.push(wouldDelete);
      return true;
    })) as Reply;
    expect(res.status).toBe(200);
    expect(asked).toEqual([WOULD_DELETE]);
    expect(sent.map(({ method, body }) => ({ method, body }))).toEqual([
      { method: 'POST', body: { card: 'Visa' } },
      { method: 'POST', body: { card: 'Visa', confirmation: 'value-1' } },
    ]);
    expect(sent.every(({ headers }) => headers['Content-Type'] === 'application/json')).toBe(true);
  });

  it('answers null and sends nothing more on a no', async () => {
    const { shell, sent } = await shellWith([preview]);
    expect(await shell.deleteAfterPreview(URL, { method: 'DELETE' }, () => false)).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it.each([
    [true, 2],
    [false, 1],
  ])('waits for an approval that answers later (%s) before sending the confirmation', async (answer, requests) => {
    const { shell, sent } = await shellWith([preview, replyOf(200, { deleted: true })]);
    await shell.deleteAfterPreview(URL, { method: 'DELETE' }, () => Promise.resolve(answer));
    expect(sent).toHaveLength(requests);
  });

  it('previews first even when the body already carries a confirmation, so only a yes deletes', async () => {
    const { shell, sent } = await shellWith([preview]);
    const request = { method: 'DELETE', body: { confirmation: 'value-0' } };
    expect(await shell.deleteAfterPreview(URL, request, () => false)).toBeNull();
    expect(sent.map(({ body }) => body)).toEqual([{}]);
  });

  it('hands back a reply that is not a preview without asking', async () => {
    const { shell, sent } = await shellWith([replyOf(200, { deleted: false })]);
    let asked = false;
    const res = (await shell.deleteAfterPreview(URL, { method: 'DELETE' }, () => (asked = true))) as Reply;
    expect(res.status).toBe(200);
    expect(asked).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe('a refused confirmation, in the shell’s words', () => {
  it.each(LANGUAGES.flatMap((language) => ConfirmationErrorCode.options.map((code) => [language, code] as const)))(
    '%s: %s says nothing was deleted, in the page language, over the server’s English',
    async (language, code) => {
      const { shell } = await shellWith([], language);
      const refused = replyOf(422, { error: { code, message: 'server words', hint: 'use DELETE /api/tags/:id' } });
      const words = await shell.refusal(refused, { fallback: 'fallback' });
      expect(words).not.toContain('server words');
      expect(words).not.toContain('use DELETE');
      expect(words).not.toBe('fallback');
    },
  );

  it('says it differently in each language', async () => {
    const texts = await Promise.all(
      LANGUAGES.map(async (language) => {
        const { shell } = await shellWith([], language);
        return shell.refusal(replyOf(409, { error: { code: ConfirmationErrorCode.enum.record_changed } }), {
          fallback: 'fallback',
        });
      }),
    );
    expect(new Set(texts).size).toBe(LANGUAGES.length);
  });

  it('gives way to the page’s own words for the code', async () => {
    const { shell } = await shellWith([]);
    const code = ConfirmationErrorCode.enum.confirmation_expired;
    const words = await shell.refusal(replyOf(422, { error: { code } }), {
      words: { [code]: () => 'page words' },
      fallback: 'fallback',
    });
    expect(words).toBe('page words');
  });
});
