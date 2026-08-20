import { describe, expect, it, vi } from "vitest"

import { createSearchOrchestrationShadowService, createSearchOrchestrationV2Runner } from "./search-orchestration-shadow-service"

const legacyInput = {
  query: "HVAC distributors in Chicago",
  limit: 20,
  location: "Chicago, Illinois",
  country: "United States",
}

const actor = { tenantId: "tenant-shadow", userId: "user-shadow", role: "sales" as const }

describe("search orchestration shadow service", () => {
  it("enriches only strongly resolved V2 companies before writing comparison data to the sidecar", async () => {
    const events: string[] = []
    const runner = createSearchOrchestrationV2Runner({
      orchestrator: { run: async () => ({
        companies: [{ id: "strong", identityConfidence: 0.9 }, { id: "weak", identityConfidence: 0.89 }],
        providerOutcomes: ["completed"], tradeSnapshots: ["trade"],
      }) },
      apolloPeople: { enrich: async (company) => { events.push(`apollo:${company.id}`); return { companyId: company.id } } },
      shadowStore: { persist: async (input) => { events.push(`store:${input.resolvedCompanies.map((company) => company.id).join(",")}:${input.contacts.length}`) } },
    })

    await runner.run({ actor, jobId: "job-shadow", legacyInput, legacyResults: [],
      intent: { version: "v1", rawQuery: "HVAC distributors in Chicago", productTerms: ["hvac distributors"], businessTypes: [], buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20, sourcePolicy: "all_enabled_required" },
      plan: { intent: { version: "v1", rawQuery: "HVAC distributors in Chicago", productTerms: ["hvac distributors"], businessTypes: [], buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20, sourcePolicy: "all_enabled_required" }, requests: [{ providerId: "outscraper", requestFingerprint: "a".repeat(64) }] },
    })

    expect(events).toEqual(["apollo:strong", "store:strong:1"])
  })

  it("does not start V2 work unless every server-only shadow flag is enabled", async () => {
    const run = vi.fn(async () => undefined)
    const service = createSearchOrchestrationShadowService({
      env: { SEARCH_ORCHESTRATION_V2_SHADOW: "true", SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true" },
      runner: { run },
    })

    service.schedule({ actor, jobId: "job-shadow", legacyInput, legacyResults: [] })
    await Promise.resolve()

    expect(run).not.toHaveBeenCalled()
  })

  it("dispatches a credential-free canonical intent and provider plan without waiting for V2 completion", async () => {
    let release!: () => void
    const run = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    const service = createSearchOrchestrationShadowService({
      env: {
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
      },
      runner: { run },
    })

    expect(service.schedule({ actor, jobId: "job-shadow", legacyInput, legacyResults: [] })).toBeUndefined()
    await Promise.resolve()

    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      actor,
      jobId: "job-shadow",
      intent: expect.objectContaining({ version: "v1", rawQuery: "HVAC distributors in Chicago" }),
      plan: expect.objectContaining({ requests: expect.arrayContaining([expect.objectContaining({ providerId: "outscraper" })]) }),
    }))
    expect(JSON.stringify(run.mock.calls[0])).not.toContain("API_KEY")
    release()
  })

  it("contains V2 runner failures in telemetry", async () => {
    const reportFailure = vi.fn()
    const service = createSearchOrchestrationShadowService({
      env: {
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
      },
      runner: { run: async () => { throw new Error("provider failed") } },
      reportFailure,
    })

    expect(() => service.schedule({ actor, jobId: "job-shadow", legacyInput, legacyResults: [] })).not.toThrow()
    await Promise.resolve()
    await Promise.resolve()

    expect(reportFailure).toHaveBeenCalledWith("job-shadow", expect.any(Error))
  })
})
