import type { coreMessages } from "./catalogs/core"

// Area catalogs (campaigns, inbox, dashboard, search-leads, analytics…) are added
// back to this union as each screen is localized in follow-up chunks.
export type Locale = "zh" | "en"
export type TranslationVars = Record<string, string | number>
export type TranslationKey =
  | keyof typeof coreMessages.zh

export function isLocale(value: unknown): value is Locale {
  return value === "zh" || value === "en"
}

export function defineMessages<const ZH extends Record<string, string>>(
  messages: { zh: ZH; en: { [K in keyof ZH]: string } },
) {
  return messages
}

export function originalText<T extends string>(value: T): T {
  return value
}
