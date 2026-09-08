// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { LanguageToggle } from "@/i18n/LanguageToggle"
import { renderWithLanguage } from "@/i18n/test-utils"

describe("LanguageToggle", () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => cleanup())

  it("switches full and compact controls through the shared provider", async () => {
    const user = userEvent.setup()
    renderWithLanguage(
      <>
        <LanguageToggle />
        <LanguageToggle compact />
      </>,
      { locale: "zh" },
    )

    await user.click(screen.getAllByRole("button", { name: "English" })[0])

    expect(screen.getAllByRole("group", { name: "Language" })).toHaveLength(2)
    for (const englishButton of screen.getAllByRole("button", { name: "English" })) {
      expect(englishButton.getAttribute("aria-pressed")).toBe("true")
    }
  })
})
