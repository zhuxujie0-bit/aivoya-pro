// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { SearchHero } from "./SearchHero"

afterEach(() => cleanup())

describe("SearchHero", () => {
  it("supports multiline editing and keeps the new-search focus target", () => {
    const ref = createRef<HTMLTextAreaElement>()
    const onChange = vi.fn()
    const query = "Find seat system manufacturers in Germany and Poland\nAnnual purchases over €5 million"
    render(<SearchHero ref={ref} value={query} onChange={onChange} onGenerate={vi.fn()} compact={false} />)

    const textbox = screen.getByRole("textbox")
    expect(textbox.tagName).toBe("TEXTAREA")
    expect(textbox).toHaveProperty("value", query)
    fireEvent.change(textbox, { target: { value: `${query}\n采购负责人` } })
    expect(onChange).toHaveBeenCalledWith(`${query}\n采购负责人`)
    ref.current?.focus()
    expect(document.activeElement).toBe(textbox)
  })

  it("uses Enter to generate while allowing new lines and Chinese IME confirmation", () => {
    const onGenerate = vi.fn()
    const props = { onChange: vi.fn(), onGenerate, compact: false }
    const view = render(<SearchHero {...props} value="Find buyers" />)
    const textbox = screen.getByRole("textbox")

    expect(fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true })).toBe(true)
    fireEvent.keyDown(textbox, { key: "Enter", isComposing: true })
    fireEvent.keyDown(textbox, { key: "Enter", keyCode: 229 })
    expect(onGenerate).not.toHaveBeenCalled()

    expect(fireEvent.keyDown(textbox, { key: "Enter" })).toBe(false)
    expect(onGenerate).toHaveBeenCalledTimes(1)
    view.rerender(<SearchHero {...props} value="   " />)
    fireEvent.keyDown(textbox, { key: "Enter" })
    expect(onGenerate).toHaveBeenCalledTimes(1)
  })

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
