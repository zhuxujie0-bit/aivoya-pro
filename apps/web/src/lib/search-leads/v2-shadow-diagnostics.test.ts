import { describe, expect, it, vi } from "vitest"

import type { V2ShadowDiagnostics } from "./client"
import { pollV2ShadowDiagnosticsInBackground, shouldSurfaceExpandedV2Results, waitForV2ShadowDiagnostics } from "./v2-shadow-diagnostics"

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
  it("surfaces usable partial V2 candidates as background expansion results", () => {
    expect(shouldSurfaceExpandedV2Results({
      dataMode: "live",
      phase: "partial",
      providerCounts: [],
      tierCounts: {},
      warnings: [],
      summary: { legacyResultCount: 20, v2ResultCount: 82 },
      results: [{ id: "company-1" }],
    })).toBe(true)
  })

  it("keeps polling after an early partial result until V2 completes", async () => {
    const getDiagnostics = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce({ ...pending(), summary: { legacyResultCount: 14, v2ResultCount: 23 }, results: [{ id: "v2-1" }] })
      .mockResolvedValueOnce({ ...pending(), phase: "completed", summary: { legacyResultCount: 14, v2ResultCount: 100 }, results: [{ id: "v2-1" }, { id: "v2-2" }] })
    const delay = vi.fn().mockResolvedValue(undefined)
    const onDiagnostics = vi.fn()

    const result = await waitForV2ShadowDiagnostics({ getDiagnostics, delay, maxAttempts: 15, onDiagnostics })

    expect(result?.summary.v2ResultCount).toBe(100)
    expect(getDiagnostics).toHaveBeenCalledTimes(4)
    expect(delay).toHaveBeenCalledTimes(4)
    expect(onDiagnostics).toHaveBeenCalledWith(expect.objectContaining({
      phase: "partial",
      summary: expect.objectContaining({ v2ResultCount: 23 }),
    }))
  })

  it("keeps polling long enough for the worker's two-minute execution window", async () => {
    let calls = 0
    const getDiagnostics = vi.fn(async () => {
      calls += 1
      return calls < 61
        ? pending()
        : { ...pending(), phase: "completed", summary: { legacyResultCount: 14, v2ResultCount: 18 }, results: [{ id: "v2-1" }] }
    })
    const delay = vi.fn().mockResolvedValue(undefined)

    const result = await waitForV2ShadowDiagnostics({ getDiagnostics, delay })

    expect(result?.phase).toBe("completed")
    expect(getDiagnostics).toHaveBeenCalledTimes(61)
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
