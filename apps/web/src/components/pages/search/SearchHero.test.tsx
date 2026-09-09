// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { SearchHero } from "./SearchHero"

afterEach(() => cleanup())

describe("SearchHero", () => {
  it("only generates from an enabled CTA with a nonempty query", () => {
    const onGenerate = vi.fn()
    const props = { onChange: () => undefined, onGenerate, compact: false }
    const view = render(<SearchHero {...props} value="" />)

    const button = screen.getByRole("button", { name: "生成搜索策略" })
    expect(button).toHaveProperty("disabled", true)
    fireEvent.click(button)
    expect(onGenerate).not.toHaveBeenCalled()

    view.rerender(<SearchHero {...props} value="Find buyers" />)
    expect(button).toHaveProperty("disabled", false)
    fireEvent.click(button)
    expect(onGenerate).toHaveBeenCalledTimes(1)

    view.rerender(<SearchHero {...props} value="Find buyers" disabled compact />)
    expect(button).toHaveProperty("disabled", true)
    fireEvent.click(button)
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
    expect(onGenerate).toHaveBeenCalledTimes(1)
  })
})
