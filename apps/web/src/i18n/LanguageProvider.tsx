/* eslint-disable react-refresh/only-export-components */

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react"

import { formatDate, formatNumber, formatPercent, translate } from "./translate"
import { isLocale, type Locale, type TranslationKey, type TranslationVars } from "./types"

const LOCALE_STORAGE_KEY = "aivoya_locale"

interface LanguageContextValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: (key: TranslationKey, vars?: TranslationVars) => string
  number: (value: number, options?: Intl.NumberFormatOptions) => string
  date: (value: Date | number, options?: Intl.DateTimeFormatOptions) => string
  percent: (value: number, options?: Intl.NumberFormatOptions) => string
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined)

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(readStoredLocale)

  useEffect(() => {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale)
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en"
  }, [locale])

  const value = useMemo<LanguageContextValue>(() => ({
    locale,
    setLocale,
    t: (key, vars) => translate(locale, key, vars),
    number: (number, options) => formatNumber(locale, number, options),
    date: (date, options) => formatDate(locale, date, options),
    percent: (percent, options) => formatPercent(locale, percent, options),
  }), [locale])

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage(): LanguageContextValue {
  const value = useContext(LanguageContext)
  if (!value) throw new Error("useLanguage must be used within a LanguageProvider")
  return value
}

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return "zh"
  const storedLocale = localStorage.getItem(LOCALE_STORAGE_KEY)
  return isLocale(storedLocale) ? storedLocale : "zh"
}
