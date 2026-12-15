import type { TFunction } from "i18next";
import { AppError } from "../api/client";

/** Human message for an error; server messages are shown when there is no local translation. */
export function errorText(e: unknown, t: TFunction<"app">): string {
  if (e instanceof AppError) {
    if (e.code === "network") return t("common.errorNetwork");
    if (e.code === "wrong_key") return t("unlock.wrong");
    if (e.message) return e.message;
  }
  if (e instanceof Error && e.message) return e.message;
  return t("common.errorGeneric");
}

export function isCode(e: unknown, ...codes: string[]): boolean {
  return e instanceof AppError && codes.includes(e.code);
}

export function isStatus(e: unknown, ...statuses: number[]): boolean {
  return e instanceof AppError && statuses.includes(e.status);
}
