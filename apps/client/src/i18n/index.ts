import { setupI18n, uiResources } from "@zerobunker/ui";
import { en } from "./en";
import { ro } from "./ro";
import { providerEn, providerRo } from "../provider/i18n";
import { adminEn, adminRo } from "../admin/i18n";

// One namespace ("app"); the provider and platform-admin sections own their subtrees
// (`provider.*`, `padmin.*`) in their own folders.
const roAll = { ...ro, provider: providerRo, padmin: adminRo };
const enAll = { ...en, provider: providerEn, padmin: adminEn };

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
