import { setupI18n, uiResources } from "@zerobunker/ui";
import { en } from "./en";
import { ro } from "./ro";
import { providerEn, providerRo } from "../provider/i18n";

// One namespace ("app"); the provider section owns its subtree (`provider.*`) in its own folder.
const roAll = { ...ro, provider: providerRo };
const enAll = { ...en, provider: providerEn };

export const resources = {
  ro: { app: roAll },
  en: { app: enAll },
};

export function initI18n() {
  return setupI18n(resources, "app");
}

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "app";
    resources: { app: typeof roAll; ui: (typeof uiResources)["ro"]["ui"] };
  }
}
