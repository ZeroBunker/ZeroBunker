import { currentLanguage, type Language } from "@zerobunker/ui";
import type { Locale } from "../api/types";

/**
 * The server stores a user locale but accepts only "ro" and "en" (it picks the language of its
 * e-mails). The interface has 30 languages: the choice lives on this computer (localStorage
 * `kv.lang`), and the server gets the closest value it accepts.
 */
export function serverLocale(lng: Language): Locale {
  return lng === "ro" ? "ro" : "en";
}

/**
 * Whether the locale stored on the server should replace the language shown here after sign-in.
 * Only when the language shown here is one the server can represent (ro/en) and differs: a local
 * choice such as German is stored as "en" on the server and must not be replaced by it.
 */
export function shouldAdoptServerLocale(server: string | undefined): server is Locale {
  const local = currentLanguage();
  return (server === "ro" || server === "en") && (local === "ro" || local === "en") && server !== local;
}
