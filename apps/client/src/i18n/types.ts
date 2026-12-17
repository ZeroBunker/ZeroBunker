import type { Language, Messages, PluralForms } from "@zerobunker/ui";
import type appEn from "./locales/en";
import type providerEn from "../provider/locales/en";

/** A translation of the app's own strings (namespace `app`, without the provider subtree). */
export type AppMessages<L extends Language> = Messages<typeof appEn, PluralForms<L>>;
/** A translation of the provider section (subtree `provider.*` of namespace `app`). */
export type ProviderMessages<L extends Language> = Messages<typeof providerEn, PluralForms<L>>;
/** The full `app` namespace, as typed for `t()` (English shape). */
export type AppStrings = typeof appEn & { provider: typeof providerEn };
