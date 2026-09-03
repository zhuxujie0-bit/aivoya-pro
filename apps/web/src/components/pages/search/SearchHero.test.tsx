// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { SearchHero } from "./SearchHero"

vi.mock("framer-motion", async () => {
  const React = await import("react")
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ["initial", "animate", "transition", "layout"]) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { motion: Motion }
})

afterEach(() => cleanup())

describe("SearchHero", () => {
  it("uses explicit disabled colors without washing out the whole CTA", () => {
    render(<SearchHero value="" onChange={() => undefined} onGenerate={() => undefined} compact={false} />)

    const button = screen.getByRole("button", { name: "生成搜索策略" })
    expect(button.className).not.toContain("opacity-50")
    expect(button.className).toContain("disabled:bg-stone-300")
    expect(button.className).toContain("disabled:text-stone-600")
  })
})
