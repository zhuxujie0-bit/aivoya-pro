// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { OriginalContent } from "@/i18n/OriginalContent"
import { useLanguage } from "@/i18n/LanguageProvider"
import { renderWithLanguage } from "@/i18n/test-utils"

function Probe() {
  const { locale, setLocale, t } = useLanguage()

  return (
    <>
      <output data-testid="locale">{locale}</output>
      <output data-testid="review-count">{t("core.reviewCount", { count: 3 })}</output>
      <button onClick={() => setLocale("en")}>switch-en</button>
    </>
  )
}

describe("LanguageProvider", () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.lang = ""
  })

  afterEach(() => {
    cleanup()
  })

  it("defaults to Chinese when no stored locale exists", () => {
    renderWithLanguage(<Probe />)

    expect(screen.getByTestId("locale").textContent).toBe("zh")
    expect(screen.getByTestId("review-count").textContent).toBe("待审核 3 项")
    expect(document.documentElement.lang).toBe("zh-CN")
  })

  it("restores a valid stored locale", () => {
    localStorage.setItem("aivoya_locale", "en")
    renderWithLanguage(<Probe />)

    expect(screen.getByTestId("locale").textContent).toBe("en")
    expect(screen.getByTestId("review-count").textContent).toBe("3 items awaiting review")
    expect(document.documentElement.lang).toBe("en")
  })

  it("defaults invalid stored values to Chinese and persists a switch", async () => {
    const user = userEvent.setup()
    localStorage.setItem("aivoya_locale", "fr")
    renderWithLanguage(<Probe />)

    expect(screen.getByTestId("locale").textContent).toBe("zh")
    expect(document.documentElement.lang).toBe("zh-CN")

    await user.click(screen.getByRole("button", { name: "switch-en" }))

    expect(localStorage.getItem("aivoya_locale")).toBe("en")
    expect(document.documentElement.lang).toBe("en")
  })

  it("falls back to a Chinese default when used outside a LanguageProvider", () => {
    render(<Probe />)
    expect(screen.getByTestId("locale").textContent).toBe("zh")
    expect(screen.getByTestId("review-count").textContent).toBe("待审核 3 项")
  })
})

describe("OriginalContent", () => {
  afterEach(() => {
    cleanup()
  })

  it("marks a data field without changing its children", () => {
    const { container, rerender } = renderWithLanguage(<OriginalContent>Acme GmbH</OriginalContent>)

    expect(container.querySelector("span")?.getAttribute("data-original-language")).toBe("true")
    expect(container.textContent).toBe("Acme GmbH")

    rerender(<OriginalContent as="div">采购经理</OriginalContent>)

    expect(container.querySelector("div")?.getAttribute("data-original-language")).toBe("true")
    expect(container.textContent).toBe("采购经理")
  })
})
