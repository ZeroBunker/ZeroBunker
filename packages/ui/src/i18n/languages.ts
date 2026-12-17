/**
 * The interface languages. `name` is the language's own name (shown in the language switcher),
 * `intl` is the locale used for Intl formatting (dates, numbers, currency), and `plurals` lists the
 * i18next plural forms (CLDR categories, as returned by Intl.PluralRules) every translation must
 * provide for a plural key. Order: Romanian and English first, then by language family.
 */
export const LANGUAGE_INFO = {
  ro: { name: "Română", intl: "ro-RO", plurals: ["one", "few", "other"] },
  en: { name: "English", intl: "en-GB", plurals: ["one", "other"] },
  it: { name: "Italiano", intl: "it-IT", plurals: ["one", "many", "other"] },
  fr: { name: "Français", intl: "fr-FR", plurals: ["one", "many", "other"] },
  es: { name: "Español", intl: "es-ES", plurals: ["one", "many", "other"] },
  de: { name: "Deutsch", intl: "de-DE", plurals: ["one", "other"] },
  pt: { name: "Português", intl: "pt-PT", plurals: ["one", "many", "other"] },
  nl: { name: "Nederlands", intl: "nl-NL", plurals: ["one", "other"] },
  pl: { name: "Polski", intl: "pl-PL", plurals: ["one", "few", "many", "other"] },
  cs: { name: "Čeština", intl: "cs-CZ", plurals: ["one", "few", "many", "other"] },
  sk: { name: "Slovenčina", intl: "sk-SK", plurals: ["one", "few", "many", "other"] },
  hu: { name: "Magyar", intl: "hu-HU", plurals: ["one", "other"] },
  bg: { name: "Български", intl: "bg-BG", plurals: ["one", "other"] },
  el: { name: "Ελληνικά", intl: "el-GR", plurals: ["one", "other"] },
  sv: { name: "Svenska", intl: "sv-SE", plurals: ["one", "other"] },
  da: { name: "Dansk", intl: "da-DK", plurals: ["one", "other"] },
  nb: { name: "Norsk bokmål", intl: "nb-NO", plurals: ["one", "other"] },
  fi: { name: "Suomi", intl: "fi-FI", plurals: ["one", "other"] },
  uk: { name: "Українська", intl: "uk-UA", plurals: ["one", "few", "many", "other"] },
  ru: { name: "Русский", intl: "ru-RU", plurals: ["one", "few", "many", "other"] },
  tr: { name: "Türkçe", intl: "tr-TR", plurals: ["one", "other"] },
  ar: { name: "العربية", intl: "ar", plurals: ["zero", "one", "two", "few", "many", "other"], rtl: true },
  he: { name: "עברית", intl: "he-IL", plurals: ["one", "two", "other"], rtl: true },
  hi: { name: "हिन्दी", intl: "hi-IN", plurals: ["one", "other"] },
  id: { name: "Bahasa Indonesia", intl: "id-ID", plurals: ["other"] },
  vi: { name: "Tiếng Việt", intl: "vi-VN", plurals: ["other"] },
  th: { name: "ไทย", intl: "th-TH", plurals: ["other"] },
  ja: { name: "日本語", intl: "ja-JP", plurals: ["other"] },
  ko: { name: "한국어", intl: "ko-KR", plurals: ["other"] },
  zh: { name: "简体中文", intl: "zh-CN", plurals: ["other"] },
} as const satisfies Record<
  string,
  { name: string; intl: string; plurals: readonly PluralCategory[]; rtl?: boolean }
>;

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";
export type Language = keyof typeof LANGUAGE_INFO;
export const LANGUAGES = Object.keys(LANGUAGE_INFO) as Language[];

/** The plural forms language `L` needs. */
export type PluralForms<L extends Language> = (typeof LANGUAGE_INFO)[L]["plurals"][number];

/**
 * The shape of a translation, derived from the English source `T`: every key is required, and a
 * plural key (`x_one` + `x_other` in English) becomes `x_<form>` for exactly the forms in `F`.
 * Missing and unknown keys are both type errors, so no language silently falls back to English.
 */
export type Messages<T, F extends PluralCategory> = {
  [K in keyof T as K extends `${string}_${Exclude<PluralCategory, "other">}`
    ? never
    : K extends `${infer B}_other`
      ? `${B}_${F}`
      : K]: T[K] extends string ? string : Messages<T[K], F>;
};

/** Switcher order: Romanian and English first, then the rest by their own names (Latin script first). */
export function languageOptions(): { value: Language; label: string; lang: string }[] {
  const rest = LANGUAGES.filter((l) => l !== "ro" && l !== "en").sort((a, b) =>
    LANGUAGE_INFO[a].name.localeCompare(LANGUAGE_INFO[b].name, "en"),
  );
  return (["ro", "en", ...rest] as Language[]).map((l) => ({ value: l, label: LANGUAGE_INFO[l].name, lang: l }));
}

export function isLanguage(v: unknown): v is Language {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(LANGUAGE_INFO, v);
}

export function isRtl(lng: Language): boolean {
  return "rtl" in LANGUAGE_INFO[lng];
}

/** The Intl locale for a language (for dates, numbers and currency). */
export function intlLocale(lng: string): string {
  return isLanguage(lng) ? LANGUAGE_INFO[lng].intl : "en-GB";
}

/** Maps a BCP 47 tag from the OS/browser (e.g. "de-AT", "zh-Hans-CN", "no", "iw") to one of ours. */
export function matchLanguage(tag: string): Language | null {
  const base = tag.toLowerCase().split(/[-_]/)[0];
  const alias: Record<string, Language> = { no: "nb", nn: "nb", iw: "he", in: "id" };
  const lng = alias[base] ?? base;
  return isLanguage(lng) ? lng : null;
}
