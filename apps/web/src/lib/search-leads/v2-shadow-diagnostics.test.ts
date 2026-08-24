import { describe, expect, it, vi } from "vitest"

import type { V2ShadowDiagnostics } from "./client"
import { pollV2ShadowDiagnosticsInBackground, waitForV2ShadowDiagnostics } from "./v2-shadow-diagnostics"

const pending = (): V2ShadowDiagnostics => ({
  dataMode: "live",
  phase: "partial",
  providerCounts: [],
  tierCounts: {},
  warnings: [],
  summary: { legacyResultCount: 14, v2ResultCount: 0 },
  results: [],
})

describe("waitForV2ShadowDiagnostics", () => {
  it("keeps polling after an early partial result until V2 completes", async () => {
    const getDiagnostics = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce({ ...pending(), summary: { legacyResultCount: 14, v2ResultCount: 23 }, results: [{ id: "v2-1" }] })
      .mockResolvedValueOnce({ ...pending(), phase: "completed", summary: { legacyResultCount: 14, v2ResultCount: 100 }, results: [{ id: "v2-1" }, { id: "v2-2" }] })
    const delay = vi.fn().mockResolvedValue(undefined)

    const result = await waitForV2ShadowDiagnostics({ getDiagnostics, delay, maxAttempts: 15 })

    expect(result?.summary.v2ResultCount).toBe(100)
    expect(getDiagnostics).toHaveBeenCalledTimes(4)
    expect(delay).toHaveBeenCalledTimes(4)
  })

  it("returns immediately while V2 diagnostics continue in the background", async () => {
    let resolve!: (value: V2ShadowDiagnostics | undefined) => void
    const onDiagnostics = vi.fn()
    const result = pollV2ShadowDiagnosticsInBackground({
      waitForDiagnostics: () => new Promise<V2ShadowDiagnostics | undefined>((nextResolve) => { resolve = nextResolve }),
      shouldApply: () => true,
      onDiagnostics,
    })

    expect(result).toBeUndefined()
    expect(onDiagnostics).not.toHaveBeenCalled()
    resolve({ ...pending(), phase: "completed", results: [{ id: "v2-1" }] })
    await Promise.resolve()
    await Promise.resolve()
    expect(onDiagnostics).toHaveBeenCalledWith(expect.objectContaining({ phase: "completed" }))
  })
})
