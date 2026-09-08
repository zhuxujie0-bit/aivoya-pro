import { catalog } from "./catalog"
import type { Locale, TranslationKey, TranslationVars } from "./types"

export function resolveMessage(locale: Locale, zhValue: string, enValue?: string, vars?: TranslationVars): string {
  const message = locale === "en" ? enValue || zhValue : zhValue
  return interpolate(message, vars)
}

export function translate(locale: Locale, key: TranslationKey, vars?: TranslationVars): string {
  // Fall back to the Chinese entry, then the key itself, so an unknown key
  // (e.g. an area catalog not yet merged) never throws or renders "undefined".
  const zh = catalog.zh[key] ?? key
  const en = catalog.en[key] ?? catalog.zh[key] ?? key
  return resolveMessage(locale, zh, en, vars)
}

export function formatNumber(locale: Locale, value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(intlLocale(locale), options).format(value)
}

export function formatDate(locale: Locale, value: Date | number, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(intlLocale(locale), options).format(value)
}

export function formatPercent(locale: Locale, value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(intlLocale(locale), { style: "percent", maximumFractionDigits: 1, ...options }).format(value)
}

function interpolate(message: string, vars?: TranslationVars): string {
  return message.replace(/\{([^}]+)\}/g, (token, name: string) => {
    const value = vars?.[name]
    if (value !== undefined) return String(value)
    if (import.meta.env.DEV) throw new Error(`Missing translation variable: ${name}`)
    return token
  })
}

function intlLocale(locale: Locale): "zh-CN" | "en-US" {
  return locale === "zh" ? "zh-CN" : "en-US"
}
