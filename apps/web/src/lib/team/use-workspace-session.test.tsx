// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"

import { clearSession, setSession, type WorkspaceSession } from "./session"
import { useWorkspaceSession } from "./use-workspace-session"

// The hook must re-render subscribers when setSession/clearSession run after
// mount (AppLayout refreshes the session from /me asynchronously), and keep
// snapshots referentially stable so useSyncExternalStore does not loop.

// This jsdom setup runs on an opaque origin, so window.localStorage is
// undefined — back it with an in-memory store like the browser provides.
const backing = new Map<string, string>()
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => void backing.set(key, String(value)),
    removeItem: (key: string) => void backing.delete(key),
  },
})

const memberSession: WorkspaceSession = {
  userId: "user-li",
  email: "ljp@szyqai.com",
  displayName: "李坚鹏",
  role: "member",
  functions: ["leads"],
}

afterEach(() => {
  clearSession()
  cleanup()
})

describe("useWorkspaceSession", () => {
  it("starts signed out and re-renders when the session is set then cleared", () => {
    const { result } = renderHook(() => useWorkspaceSession())
    expect(result.current).toBeNull()

    act(() => setSession(memberSession))
    expect(result.current?.userId).toBe("user-li")
    expect(result.current?.role).toBe("member")

    act(() => clearSession())
    expect(result.current).toBeNull()
  })

  it("returns a referentially stable snapshot while storage is unchanged", () => {
    act(() => setSession(memberSession))
    const { result, rerender } = renderHook(() => useWorkspaceSession())
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
  })
})
