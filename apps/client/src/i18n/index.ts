import { setupI18n, type Language, type UiStrings } from "@zerobunker/ui";
import type { AppStrings } from "./types";

// One namespace ("app"); the provider section owns its subtree (`provider.*`) in its own folder.
// Each language is its own chunk, loaded on demand (see setupI18n in @zerobunker/ui). A Record over
// Language makes a missing locale file a type error; the locale files themselves are typed against
// English (./types.ts), so a missing or extra key is one too.
const loaders: Record<Language, () => Promise<[{ default: object }, { default: object }]>> = {
  ro: () => Promise.all([import("./locales/ro"), import("../provider/locales/ro")]),
  en: () => Promise.all([import("./locales/en"), import("../provider/locales/en")]),
  it: () => Promise.all([import("./locales/it"), import("../provider/locales/it")]),
  fr: () => Promise.all([import("./locales/fr"), import("../provider/locales/fr")]),
  es: () => Promise.all([import("./locales/es"), import("../provider/locales/es")]),
  de: () => Promise.all([import("./locales/de"), import("../provider/locales/de")]),
  pt: () => Promise.all([import("./locales/pt"), import("../provider/locales/pt")]),
  nl: () => Promise.all([import("./locales/nl"), import("../provider/locales/nl")]),
  pl: () => Promise.all([import("./locales/pl"), import("../provider/locales/pl")]),
  cs: () => Promise.all([import("./locales/cs"), import("../provider/locales/cs")]),
  sk: () => Promise.all([import("./locales/sk"), import("../provider/locales/sk")]),
  hu: () => Promise.all([import("./locales/hu"), import("../provider/locales/hu")]),
  bg: () => Promise.all([import("./locales/bg"), import("../provider/locales/bg")]),
  el: () => Promise.all([import("./locales/el"), import("../provider/locales/el")]),
  sv: () => Promise.all([import("./locales/sv"), import("../provider/locales/sv")]),
  da: () => Promise.all([import("./locales/da"), import("../provider/locales/da")]),
  nb: () => Promise.all([import("./locales/nb"), import("../provider/locales/nb")]),
  fi: () => Promise.all([import("./locales/fi"), import("../provider/locales/fi")]),
  uk: () => Promise.all([import("./locales/uk"), import("../provider/locales/uk")]),
  ru: () => Promise.all([import("./locales/ru"), import("../provider/locales/ru")]),
  tr: () => Promise.all([import("./locales/tr"), import("../provider/locales/tr")]),
  ar: () => Promise.all([import("./locales/ar"), import("../provider/locales/ar")]),
  he: () => Promise.all([import("./locales/he"), import("../provider/locales/he")]),
  hi: () => Promise.all([import("./locales/hi"), import("../provider/locales/hi")]),
  id: () => Promise.all([import("./locales/id"), import("../provider/locales/id")]),
  vi: () => Promise.all([import("./locales/vi"), import("../provider/locales/vi")]),
  th: () => Promise.all([import("./locales/th"), import("../provider/locales/th")]),
  ja: () => Promise.all([import("./locales/ja"), import("../provider/locales/ja")]),
  ko: () => Promise.all([import("./locales/ko"), import("../provider/locales/ko")]),
  zh: () => Promise.all([import("./locales/zh"), import("../provider/locales/zh")]),
};

async function loadApp(lng: Language) {
  const [app, provider] = await loaders[lng]();
  return { app: { ...app.default, provider: provider.default } };
}

export function initI18n() {
  return setupI18n(loadApp, "app");
}

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "app";
    resources: { app: AppStrings; ui: UiStrings };
  }
}
