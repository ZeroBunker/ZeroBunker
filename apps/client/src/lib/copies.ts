import type { TFunction } from "i18next";
import type { Vault } from "../api/types";
import { keptCopies } from "./pricing";

/** Wording about a vault's copies: "3 · RO, CH, IT", "trei", "sealed in three countries". */
export function copiesPhrase(v: Vault, t: TFunction<"app">) {
  const copies = keptCopies(v);
  const n = copies.length;
  const countries = [...new Set(copies.map((c) => c.provider.country.toUpperCase()))];
  const word = n === 2 ? t("common.num2") : n === 3 ? t("common.num3") : String(n);
  const sealedTitle =
    n <= 1
      ? t("sealed.title")
      : countries.length === n
        ? t("sealed.titleCountries", { n: word })
        : t("sealed.titleProviders", { n: word });
  return {
    n,
    word,
    /** "3 · RO, CH, IT" (design V2-Main "Copii" column). */
    code: n ? `${n} · ${countries.join(", ")}` : "—",
    short: n === 1 ? t("common.copies_1") : t("common.copies_n", { count: n }),
    sealedTitle,
  };
}
