import { describe, expect, it } from "vitest"
import { createLinkedInRuntime } from "./linkedin-runtime"

function errorResponse(category: string, status: number): Response {
  return new Response(JSON.stringify({ error: { category, message: category } }), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function liveRuntime(fetchImpl: typeof fetch) {
  return createLinkedInRuntime({
    env: { LINKEDIN_PROVIDER: "live", LINKEDIN_SIDECAR_URL: "http://127.0.0.1:8100" },
    fetch: fetchImpl,
  })
}

describe("linkedin runtime syncNow", () => {
  it("resolves quietly when no linkedin account is connected yet", async () => {
    const runtime = liveRuntime(() => Promise.resolve(errorResponse("not_connected", 401)))
    await expect(runtime.syncNow()).resolves.toEqual({ imported: 0, conversations: 0 })
  })

  it("never rejects on provider errors (timer must not crash the server)", async () => {
    const runtime = liveRuntime(() => Promise.resolve(errorResponse("provider_unavailable", 502)))
    await expect(runtime.syncNow()).resolves.toEqual({ imported: 0, conversations: 0 })
  })

  it("never rejects when the sidecar is unreachable", async () => {
    const runtime = liveRuntime(() => Promise.reject(new TypeError("fetch failed")))
    await expect(runtime.syncNow()).resolves.toEqual({ imported: 0, conversations: 0 })
  })
})
