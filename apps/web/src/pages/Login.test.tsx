// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import Login from "./Login"

beforeEach(() => {
  const values = new Map<string, string>()
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  })
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("production login", () => {
  it("removes demo access and signs in through the real session API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: "owner@example.com",
          displayName: "Owner",
          locale: "zh-CN",
        },
        tenant: {
          id: "22222222-2222-4222-8222-222222222222",
          slug: "example",
          name: "Example",
          timezone: "Asia/Shanghai",
          locale: "zh-CN",
        },
        membership: { id: "33333333-3333-4333-8333-333333333333", roles: ["tenant_admin"] },
        permissions: [],
        entitlements: [],
        sessionExpiresAt: "2026-09-18T00:00:00.000Z",
      }), { status: 200, headers: { "Content-Type": "application/json" } }))

    render(<MemoryRouter><Login /></MemoryRouter>)

    expect(screen.queryByText("演示模式")).toBeNull()
    expect((screen.getByLabelText("邮箱") as HTMLInputElement).value).toBe("")

    const user = userEvent.setup()
    await user.type(screen.getByLabelText("邮箱"), "owner@example.com")
    await user.type(screen.getByLabelText("密码"), "correct-password")
    await user.click(screen.getByRole("button", { name: "登 录" }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/auth/login")
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST", credentials: "include" })
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v1/me")
  })
})
