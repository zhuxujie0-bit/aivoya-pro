// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

import { CreditBalanceBox } from "./CreditBalanceBox"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("CreditBalanceBox", () => {
  it("uses provider-neutral labels for customs-data credits", () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"))

    const { container } = render(<CreditBalanceBox />)

    expect(screen.getByText("海关数据")).toBeTruthy()
    expect(container.textContent).not.toContain("ImportYeti")
    expect(screen.getByRole("button", { name: "刷新余额" }).getAttribute("title")).not.toContain("ImportYeti")
  })
})
