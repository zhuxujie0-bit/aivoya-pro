import { render, type RenderOptions } from "@testing-library/react"
import type { ReactElement, ReactNode } from "react"

import { LanguageProvider } from "./LanguageProvider"
import type { Locale } from "./types"

interface LanguageRenderOptions extends Omit<RenderOptions, "wrapper"> {
  locale?: Locale
}

export function renderWithLanguage(ui: ReactElement, options?: LanguageRenderOptions) {
  const { locale, ...renderOptions } = options ?? {}
  if (locale) localStorage.setItem("aivoya_locale", locale)

  return render(ui, {
    ...renderOptions,
    wrapper: ({ children }: { children: ReactNode }) => <LanguageProvider>{children}</LanguageProvider>,
  })
}
