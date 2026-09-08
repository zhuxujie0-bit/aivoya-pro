import { cn } from "@/lib/utils"

import { useLanguage } from "./LanguageProvider"

export function LanguageToggle({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useLanguage()

  return (
    <div
      role="group"
      aria-label={t("core.languageLabel")}
      className={cn(
        "inline-flex shrink-0 rounded-md border border-sand-300 bg-white p-0.5 shadow-sm",
        compact ? "h-8" : "h-9",
      )}
    >
      <button
        type="button"
        aria-label={t("core.chinese")}
        aria-pressed={locale === "zh"}
        onClick={() => setLocale("zh")}
        className={cn(
          "cursor-pointer rounded-[4px] px-2 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-1",
          locale === "zh" ? "bg-pine-800 text-white" : "text-sand-600 hover:bg-sand-100",
          compact && "px-1.5",
        )}
      >
        {compact ? "中" : "中文"}
      </button>
      <button
        type="button"
        aria-label={t("core.english")}
        aria-pressed={locale === "en"}
        onClick={() => setLocale("en")}
        className={cn(
          "cursor-pointer rounded-[4px] px-2 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-1",
          locale === "en" ? "bg-pine-800 text-white" : "text-sand-600 hover:bg-sand-100",
          compact && "px-1.5",
        )}
      >
        EN
      </button>
    </div>
  )
}
