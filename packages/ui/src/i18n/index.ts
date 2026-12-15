import i18next, { type Resource } from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";

export type Language = "ro" | "en";
export const LANGUAGES: Language[] = ["ro", "en"];
const STORAGE_KEY = "kv.lang";

/** Strings owned by the shared components (namespace `ui`). Romanian copy is verbatim from the design. */
export const uiResources = {
  ro: {
    ui: {
      brand: "ZeroBunker",
      tagline: "Zero Knowledge Cold Storage",
      minimize: "Minimizează",
      maximize: "Maximizează",
      close: "Închide",
      navigation: "Navigare",
      done: "Făcut",
      dialogClose: "Închide",
    },
  },
  en: {
    ui: {
      brand: "ZeroBunker",
      tagline: "Zero Knowledge Cold Storage",
      minimize: "Minimize",
      maximize: "Maximize",
      close: "Close",
      navigation: "Navigation",
      done: "Done",
      dialogClose: "Close",
    },
  },
} as const;

export function storedLanguage(): Language {
  const v = localStorage.getItem(STORAGE_KEY);
  return v === "en" || v === "ro" ? v : "ro";
}

/**
 * Initializes i18next with Romanian as the default language, English as the second,
 * merging the app's resources with the shared `ui` namespace.
 */
export async function setupI18n(appResources: Resource, defaultNS = "app") {
  const resources: Resource = {};
  for (const lng of LANGUAGES) {
    resources[lng] = { ...(uiResources[lng] as Resource[string]), ...(appResources[lng] ?? {}) };
  }
  await i18next.use(initReactI18next).init({
    resources,
    lng: storedLanguage(),
    fallbackLng: "ro",
    supportedLngs: LANGUAGES,
    defaultNS,
    ns: ["ui", defaultNS],
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  document.documentElement.lang = i18next.language;
  return i18next;
}

export async function setLanguage(lng: Language) {
  localStorage.setItem(STORAGE_KEY, lng);
  await i18next.changeLanguage(lng);
  document.documentElement.lang = lng;
}

export function useUiT() {
  return useTranslation("ui").t;
}

export { i18next };
