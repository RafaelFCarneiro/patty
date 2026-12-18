import * as R from 'remeda';
import { CurrencyCode } from '../models/money.js';
import {
  Locale,
  LocaleSource,
  type Preferences,
  type SetLocaleSource,
  type UserSettingsEntity,
} from '../models/locale.js';

export const canAutoSwitchLocale = (
  source: SetLocaleSource,
  current: { localeSource: LocaleSource } | null | undefined,
  wouldChange: boolean,
): boolean =>
  !(source === LocaleSource.enum.inferred && current?.localeSource === LocaleSource.enum.explicit && wouldChange);

export const localeToBaseCurrency = (locale: Locale): CurrencyCode =>
  locale === Locale.enum.pt ? CurrencyCode.enum.BRL : CurrencyCode.enum.USD;

export const resolveBaseCurrency = (stored: CurrencyCode | null | undefined, locale: Locale): CurrencyCode =>
  stored ?? localeToBaseCurrency(locale);

const isLocale = (tag: string): tag is Locale => Locale.safeParse(tag).success;
const primaryLanguage = (range: string): string =>
  (range.split(';')[0] ?? '').trim().split('-')[0]?.toLowerCase() ?? '';

/** The first language of an `Accept-Language` list that the UI speaks, or English; the list is taken in its order. */
export const fromAcceptLanguage = (acceptLanguage: string | undefined): Locale =>
  R.pipe((acceptLanguage ?? '').split(','), R.map(primaryLanguage), R.find(isLocale)) ?? Locale.enum.en;

export const preferencesOf = (row: UserSettingsEntity | null | undefined): Preferences => {
  const locale = row?.locale ?? Locale.enum.en;
  return {
    locale,
    localeSource: row?.localeSource ?? LocaleSource.enum.default,
    baseCurrency: resolveBaseCurrency(row?.baseCurrency, locale),
  };
};
