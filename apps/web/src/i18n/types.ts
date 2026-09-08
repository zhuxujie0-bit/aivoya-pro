export type Locale = "zh" | "en"
export type TranslationVars = Record<string, string | number>

// Relaxed to a plain string so per-area catalogs (dashboard, campaigns, leads…)
// can be added independently by parallel work without editing a central union.
// Unknown keys fall back safely in translate(); the check:i18n guard is what
// actually enforces that no untranslated Chinese ships.
export type TranslationKey = string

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
