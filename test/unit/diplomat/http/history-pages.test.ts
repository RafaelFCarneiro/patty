import { describe, expect, it } from 'vitest';
import { renderHistoryClearingPage } from '../../../../src/diplomat/http/history-pages.js';
import { HISTORY_TEXT, historyText } from '../../../../src/diplomat/http/history-text.js';
import { Locale } from '../../../../src/models/locale.js';

describe('the history-clearing page text', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

  it('has every key in every language, with the same placeholders', () => {
    for (const locale of Locale.options) {
      expect(Object.keys(HISTORY_TEXT[locale]).sort()).toEqual(Object.keys(HISTORY_TEXT.en).sort());
      for (const [key, text] of Object.entries(HISTORY_TEXT[locale])) {
        expect(placeholders(text), `${locale}.${key}`).toEqual(
          placeholders(HISTORY_TEXT.en[key as keyof typeof HISTORY_TEXT.en]),
        );
      }
    }
  });

  it('leaves an unknown placeholder as written', () => {
    expect(historyText('en', 'title')).toBe('{product} — change history');
  });

  it('escapes what goes into the form', async () => {
    const html = await renderHistoryClearingPage({
      locale: 'en',
      extent: { count: 2, since: '2026-12-01T12:00:00.000Z', lastId: '"><script>' },
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('value="&quot;&gt;&lt;script&gt;"');
  });
});
