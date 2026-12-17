import i18next, { type Resource, type ResourceLanguage } from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import { LANGUAGE_INFO, LANGUAGES, isLanguage, isRtl, matchLanguage, type Language, type Messages } from "./languages";
import type uiEn from "./locales/en";

export * from "./languages";

/** Strings owned by the shared components (namespace `ui`); English is the source. */
export type UiStrings = typeof uiEn;
/** A translation of the `ui` namespace (it has no plural keys). */
export type UiMessages = Messages<UiStrings, "other">;

const STORAGE_KEY = "kv.lang";

// One chunk per language: only the active language (and English, the runtime fallback) is loaded.
// A Record over Language makes a missing locale file a type error.
const uiLoaders: Record<Language, () => Promise<{ default: UiMessages }>> = {
  ro: () => import("./locales/ro"),
  en: () => import("./locales/en"),
  it: () => import("./locales/it"),
  fr: () => import("./locales/fr"),
  es: () => import("./locales/es"),
  de: () => import("./locales/de"),
  pt: () => import("./locales/pt"),
  nl: () => import("./locales/nl"),
  pl: () => import("./locales/pl"),
  cs: () => import("./locales/cs"),
  sk: () => import("./locales/sk"),
  hu: () => import("./locales/hu"),
  bg: () => import("./locales/bg"),
  el: () => import("./locales/el"),
  sv: () => import("./locales/sv"),
  da: () => import("./locales/da"),
  nb: () => import("./locales/nb"),
  fi: () => import("./locales/fi"),
  uk: () => import("./locales/uk"),
  ru: () => import("./locales/ru"),
  tr: () => import("./locales/tr"),
  ar: () => import("./locales/ar"),
  he: () => import("./locales/he"),
  hi: () => import("./locales/hi"),
  id: () => import("./locales/id"),
  vi: () => import("./locales/vi"),
  th: () => import("./locales/th"),
  ja: () => import("./locales/ja"),
  ko: () => import("./locales/ko"),
  zh: () => import("./locales/zh"),
};

/** Loads the app's own namespaces for one language, e.g. `{ app: {...} }`. */
export type AppBundleLoader = (lng: Language) => Promise<ResourceLanguage>;
let loadAppBundle: AppBundleLoader = async () => ({});

/** The language the user chose on this computer, if any. */
export function chosenLanguage(): Language | null {
  const v = localStorage.getItem(STORAGE_KEY);
  return isLanguage(v) ? v : null;
}

/** The OS/browser language if we have it, else English. */
export function systemLanguage(): Language {
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of tags) {
    const lng = tag ? matchLanguage(tag) : null;
    if (lng) return lng;
  }
  return "en";
}

/** The language to show: the user's choice on this computer, else the OS language, else English. */
export function storedLanguage(): Language {
  return chosenLanguage() ?? systemLanguage();
}

async function loadBundle(lng: Language): Promise<ResourceLanguage> {
  const [ui, app] = await Promise.all([uiLoaders[lng](), loadAppBundle(lng)]);
  return { ui: ui.default, ...app };
}

function applyToDocument(lng: Language) {
  const root = document.documentElement;
  root.lang = LANGUAGE_INFO[lng].intl;
  root.dir = isRtl(lng) ? "rtl" : "ltr";
}

/**
 * Initializes i18next with the language of this computer (see `storedLanguage`), loading only that
 * language and English (the runtime fallback). Other languages are loaded by `setLanguage`.
 */
export async function setupI18n(loadApp: AppBundleLoader, defaultNS = "app") {
  loadAppBundle = loadApp;
  const lng = storedLanguage();
  const langs: Language[] = lng === "en" ? ["en"] : [lng, "en"];
  const resources: Resource = {};
  await Promise.all(langs.map(async (l) => (resources[l] = await loadBundle(l))));
  await i18next.use(initReactI18next).init({
    resources,
    lng,
    fallbackLng: "en",
    supportedLngs: LANGUAGES,
    defaultNS,
    ns: ["ui", defaultNS],
    // No HTML escaping (React escapes). In right-to-left languages every interpolated value is
    // wrapped in Unicode first-strong isolates so Latin codes, sizes and names keep their place
    // in the sentence (e.g. "ZB-7F3A-… · 412 GB" inside Arabic text).
    interpolation: {
      escapeValue: true,
      escape: (v: unknown) => (isRtl(currentLanguage()) ? `\u2068${String(v)}\u2069` : String(v)),
    },
    returnNull: false,
  });
  applyToDocument(lng);
  return i18next;
}

/** Switches the interface language and remembers it on this computer. */
export async function setLanguage(lng: Language) {
  localStorage.setItem(STORAGE_KEY, lng);
  if (!i18next.hasResourceBundle(lng, "ui")) {
    const bundle = await loadBundle(lng);
    for (const [ns, data] of Object.entries(bundle)) i18next.addResourceBundle(lng, ns, data, true, true);
  }
  await i18next.changeLanguage(lng);
  applyToDocument(lng);
}

/** The active interface language. */
export function currentLanguage(): Language {
  const l = i18next.resolvedLanguage ?? i18next.language;
  return isLanguage(l) ? l : "en";
}

export function useUiT() {
  return useTranslation("ui").t;
}

export { i18next };
