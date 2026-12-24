import { describe, expect, it } from 'vitest';
import {
  canAutoSwitchLocale,
  fromAcceptLanguage,
  localeToBaseCurrency,
  preferencesOf,
  resolveBaseCurrency,
} from '../../../src/logic/locale.js';
import { localeErrors, Locale, LocaleSource } from '../../../src/models/locale.js';
import { CurrencyCode } from '../../../src/models/money.js';

describe('canAutoSwitchLocale', () => {
  it('allows inferred change when current source is default', () => {
    expect(canAutoSwitchLocale('inferred', { localeSource: LocaleSource.enum.default }, true)).toBe(true);
  });

  it('allows inferred change when current source is inferred', () => {
    expect(canAutoSwitchLocale('inferred', { localeSource: LocaleSource.enum.inferred }, true)).toBe(true);
  });

  it('blocks inferred change when current source is explicit and locale would change', () => {
    expect(canAutoSwitchLocale('inferred', { localeSource: LocaleSource.enum.explicit }, true)).toBe(false);
  });

  it('allows inferred when explicit but locale would not change (no-op)', () => {
    expect(canAutoSwitchLocale('inferred', { localeSource: LocaleSource.enum.explicit }, false)).toBe(true);
  });

  it('allows explicit change regardless of current source', () => {
    expect(canAutoSwitchLocale('explicit', { localeSource: LocaleSource.enum.explicit }, true)).toBe(true);
  });

  it('allows when current is null (first-time set)', () => {
    expect(canAutoSwitchLocale('inferred', null, true)).toBe(true);
  });
});

describe('localeErrors', () => {
  it('explicitLocaleBlock is a validation error', () => {
    expect(localeErrors.explicitLocaleBlock.code).toBe('validation');
    expect(localeErrors.explicitLocaleBlock.issues[0]).toContain('explicit');
  });
});

describe('localeToBaseCurrency', () => {
  it('maps pt to BRL', () => {
    expect(localeToBaseCurrency(Locale.enum.pt)).toBe(CurrencyCode.enum.BRL);
  });

  it('maps en to USD', () => {
    expect(localeToBaseCurrency(Locale.enum.en)).toBe(CurrencyCode.enum.USD);
  });

  it('maps es to USD', () => {
    expect(localeToBaseCurrency(Locale.enum.es)).toBe(CurrencyCode.enum.USD);
  });
});

describe('resolveBaseCurrency', () => {
  it('prefers the stored explicit override over the locale-derived default', () => {
    expect(resolveBaseCurrency(CurrencyCode.enum.USDC, Locale.enum.pt)).toBe(CurrencyCode.enum.USDC);
  });

  it('derives from locale when stored is null', () => {
    expect(resolveBaseCurrency(null, Locale.enum.pt)).toBe(CurrencyCode.enum.BRL);
  });

  it('derives from locale when stored is undefined', () => {
    expect(resolveBaseCurrency(undefined, Locale.enum.en)).toBe(CurrencyCode.enum.USD);
  });
});

describe('fromAcceptLanguage — the language a page served before any login is written in', () => {
  it.each([
    ['pt-BR,pt;q=0.9,en;q=0.8', Locale.enum.pt],
    ['es-AR', Locale.enum.es],
    ['fr-FR,es;q=0.7,en;q=0.5', Locale.enum.es],
    ['EN-us', Locale.enum.en],
    ['de-DE,fr', Locale.enum.en],
    ['', Locale.enum.en],
    [undefined, Locale.enum.en],
  ])('%j → %s', (header, locale) => {
    expect(fromAcceptLanguage(header)).toBe(locale);
  });
});

describe('preferencesOf', () => {
  const row = { locale: Locale.enum.pt, localeSource: LocaleSource.enum.explicit, baseCurrency: null, version: 1 };

  it.each([undefined, null])('is English, the default source and USD without a settings row (%s)', (missing) => {
    expect(preferencesOf(missing)).toEqual({
      locale: Locale.enum.en,
      localeSource: LocaleSource.enum.default,
      baseCurrency: CurrencyCode.enum.USD,
    });
  });

  it('takes the base currency from the locale when the row has none', () => {
    expect(preferencesOf(row)).toEqual({
      locale: Locale.enum.pt,
      localeSource: LocaleSource.enum.explicit,
      baseCurrency: CurrencyCode.enum.BRL,
    });
  });

  it('keeps the locale and source of a row, and a stored currency over the locale default', () => {
    const spanish = { ...row, locale: Locale.enum.es, localeSource: LocaleSource.enum.inferred };
    expect(preferencesOf({ ...spanish, baseCurrency: CurrencyCode.enum.MXN })).toEqual({
      locale: Locale.enum.es,
      localeSource: LocaleSource.enum.inferred,
      baseCurrency: CurrencyCode.enum.MXN,
    });
    expect(preferencesOf({ ...row, locale: Locale.enum.en }).baseCurrency).toBe(CurrencyCode.enum.USD);
  });

  it('keeps every field of a full row', () => {
    expect(preferencesOf({ ...row, baseCurrency: CurrencyCode.enum.USDC })).toEqual({
      locale: Locale.enum.pt,
      localeSource: LocaleSource.enum.explicit,
      baseCurrency: CurrencyCode.enum.USDC,
    });
  });
});
