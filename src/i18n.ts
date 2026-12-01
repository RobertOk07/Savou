import { en, type MessageKey } from './locales/en.ts';
import { fr } from './locales/fr.ts';
import { mfe } from './locales/mfe.ts';

export const languages = ['en', 'fr', 'mfe'] as const;
export type Language = typeof languages[number];
export const languageNames = { en: 'English', fr: 'Français', mfe: 'Kreol Morisien' } satisfies Record<Language, string>;
export const catalogs = { en, fr, mfe } as const;

export type { MessageKey };
type Placeholders<Template extends string> =
  Template extends `${infer _Before}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;
type Values = Record<string, string | number>;
export type Translate = <Key extends MessageKey>(
  key: Key, ...args: Placeholders<(typeof en)[Key]> extends never ? [] : [Record<Placeholders<(typeof en)[Key]>, string | number>]
) => string;

export function isLanguage(value: string | null): value is Language {
  return languages.some((language) => language === value);
}

export function initialLanguage(saved: string | null, deviceLanguages: readonly string[]): Language {
  if (isLanguage(saved)) return saved;
  for (const tag of deviceLanguages) {
    const code = tag.toLowerCase().split(/[-_]/)[0];
    if (isLanguage(code)) return code;
  }
  return 'en';
}

const localeTags = { en: 'en-MU', fr: 'fr-MU', mfe: 'en-MU' } as const;
const kreolMonths = ['zanvie', 'fevriye', 'mars', 'avril', 'me', 'zin', 'zilye', 'out', 'septam', 'oktob', 'novam', 'desam'];

export function localeTools(language: Language) {
  const t: Translate = <Key extends MessageKey>(key: Key, ...args: Values[]) => {
    const template: string = catalogs[language][key];
    return template.replace(/\{(\w+)\}/g, (_, token: string) => String(args[0]?.[token] ?? ''));
  };
  const tag = localeTags[language];
  const fallback = language === 'mfe' ? 'en-MU' : language;
  const numberLocale = [tag, fallback];
  const number = (digits: number, notation: 'standard' | 'compact' = 'standard') =>
    new Intl.NumberFormat(numberLocale, { maximumFractionDigits: digits, notation });
  const standard = number(3);
  const currency = number(2);
  const preciseCurrency = new Intl.NumberFormat(numberLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const axis = number(1);
  const compact = number(1, 'compact');
  const rs = (value: string) => `Rs\u00a0${value}`;
  // Kreol uses English-Mauritius decimal notation with space-separated groups.
  // Use format() since the iOS runtime does not expose formatToParts().
  const format = (formatter: Intl.NumberFormat, value: number) => {
    const formatted = formatter.format(value);
    return language === 'mfe' ? formatted.replace(/,/g, '\u00a0') : formatted;
  };
  const formatValue = (value: number) => format(standard, value);
  const period = (value: number, short = false) => t(
    short ? value === 1 ? 'shortOneYear' : 'shortYears' : value === 1 ? 'oneYear' : 'years',
    { value: formatValue(value) },
  );
  const date = (iso: string) => {
    const value = new Date(iso);
    if (language === 'mfe') return `${value.getUTCDate()} ${kreolMonths[value.getUTCMonth()]} ${value.getUTCFullYear()}`;
    return new Intl.DateTimeFormat(numberLocale, { dateStyle: 'long', timeZone: 'UTC' }).format(value);
  };
  return {
    t, formatValue, period, date,
    formatExactValue: (value: number) => format(preciseCurrency, value),
    money: (value: number) => rs(format(currency, value)),
    exactMoney: (value: number) => rs(format(preciseCurrency, value)),
    chartMoney: (value: number) => rs(format(value >= 1_000_000 ? compact : axis, value)),
  };
}
