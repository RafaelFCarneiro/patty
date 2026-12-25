import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { SETUP_TEXT } from '../../../src/diplomat/http/setup-text.js';
import { Locale } from '../../../src/models/locale.js';

const uiFile = (name: string) => readFileSync(fileURLToPath(new URL(`../../../ui/${name}`, import.meta.url)), 'utf-8');

const LETTER = /\p{L}/u;
// What a reader sees of a template once its placeholders are taken out: tags, attributes and `{{…}}` go.
const visibleText = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\{\{\w+\}\}/g, ' ')
    .replace(/&[#\w]+;/g, ' ');

// Every word of these pages comes from a table, in each language (CLAUDE.md § Product surface).
describe.each(['setup.html', 'setup-connect.html', 'setup-done.html', 'sign-out-failed.html'])('%s', (name) => {
  it('holds no text of its own: every word is a placeholder filled from the table', () => {
    expect(visibleText(uiFile(name)).trim()).not.toMatch(LETTER);
  });

  it('carries no translatable attribute text', () => {
    expect(uiFile(name)).not.toMatch(/(placeholder|title|aria-label|alt)="[^"{]*\p{L}/u);
  });
});

describe('the setup page table', () => {
  const keysOf = (locale: Locale) => Object.keys(SETUP_TEXT[locale]).sort();

  it('has the same keys in every language', () => {
    Locale.options.forEach((locale) => expect(keysOf(locale)).toEqual(keysOf(Locale.enum.en)));
  });

  it('is translated: Portuguese and Spanish differ from English wherever there are words to translate', () => {
    const sameAsEnglish = (locale: Locale) =>
      keysOf(locale).filter(
        (key) =>
          SETUP_TEXT[locale][key as keyof (typeof SETUP_TEXT)['en']] ===
          SETUP_TEXT.en[key as keyof (typeof SETUP_TEXT)['en']],
      );
    expect(sameAsEnglish(Locale.enum.pt)).toEqual([]);
    expect(sameAsEnglish(Locale.enum.es)).toEqual([]);
  });
});

type Field = { value: string };

/** Runs ui/setup.js on a page whose address ends in `hash`, and reports what it did. */
const runSetupScript = (hash: string, withForm = true) => {
  const fields: Record<string, Field> = { code: { value: '' }, connect: { value: '' } };
  const form = { elements: { namedItem: (name: string) => fields[name] }, submit: vi.fn() };
  const replaceState = vi.fn();
  runInNewContext(uiFile('setup.js'), {
    URLSearchParams,
    window: { location: { hash, pathname: '/ui/setup', search: '' }, history: { replaceState } },
    document: { getElementById: (id: string) => (withForm && id === 'setup-launch' ? form : null) },
  });
  return { fields, form, replaceState };
};

describe('ui/setup.js — the fragment the stdio process opened the page with (ADR-039)', () => {
  it('moves both codes into the launch form, clears the address bar, and posts the form', () => {
    const { fields, form, replaceState } = runSetupScript('#code=ABCD-EFGH-JKMN-PQRS-TVWX&connect=WXYZ-1234');
    expect(fields.code?.value).toBe('ABCD-EFGH-JKMN-PQRS-TVWX');
    expect(fields.connect?.value).toBe('WXYZ-1234');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/ui/setup');
    expect(replaceState.mock.invocationCallOrder[0]).toBeLessThan(form.submit.mock.invocationCallOrder[0] ?? 0);
  });

  it('posts a setup code with no request as such', () => {
    const { fields, form } = runSetupScript('#code=ABCD');
    expect(fields.connect?.value).toBe('');
    expect(form.submit).toHaveBeenCalledOnce();
  });

  it('leaves the page where the code is typed alone when there is no fragment', () => {
    const { form, replaceState } = runSetupScript('');
    expect(form.submit).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('does nothing on a page without the launch form', () => {
    expect(() => runSetupScript('#code=ABCD', false)).not.toThrow();
  });
});
