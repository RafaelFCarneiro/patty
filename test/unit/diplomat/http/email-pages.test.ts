import { describe, expect, it } from 'vitest';
import { renderEmailPage } from '../../../../src/diplomat/http/email-pages.js';
import { EMAIL_TEXT } from '../../../../src/diplomat/http/email-text.js';
import { Locale } from '../../../../src/models/locale.js';

describe('the e-mail page text', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

  it('has every key in every language, with the same placeholders', () => {
    for (const locale of Locale.options) {
      expect(Object.keys(EMAIL_TEXT[locale]).sort()).toEqual(Object.keys(EMAIL_TEXT.en).sort());
      for (const [key, text] of Object.entries(EMAIL_TEXT[locale])) {
        expect(placeholders(text), `${locale}.${key}`).toEqual(
          placeholders(EMAIL_TEXT.en[key as keyof typeof EMAIL_TEXT.en]),
        );
      }
    }
  });

  it('escapes the name and the destination it was given', async () => {
    const html = await renderEmailPage({
      notice: { locale: 'en', username: '<script>', needsEmail: true },
      account: 'user-1',
      next: '/ui/a"b',
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('value="/ui/a&quot;b"');
  });
});

describe('the refusal of characters', () => {
  it.each(Locale.options)('names the domains it refuses though they look plain: %s', (locale) => {
    expect(EMAIL_TEXT[locale].emailCharacters).toContain('xn--');
  });
});
