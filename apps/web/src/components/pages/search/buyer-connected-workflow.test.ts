import { describe, expect, it, vi } from "vitest"
import {
  createBuyerIntelligenceServerContext,
  createInMemoryBuyerIntelligenceStore,
  handleBuyerIntelligenceApiRequest,
} from "../../../server/buyer-intelligence-api"
import { runBuyerIntelligenceSearch } from "../../../lib/buyer-intelligence/client"
import {
  estimateSearchBeforeExecution,
  prepareBuyerCampaignDraft,
  prepareBuyerLeadVerification,
  resolveConnectedBuyerApiBaseUrl,
} from "./buyer-connected-workflow"

describe("buyer connected workflow", () => {
  it("normalizes configured API base URLs and keeps empty config local-only", () => {
    expect(resolveConnectedBuyerApiBaseUrl(" https://api.aivoya.test/// ")).toBe("https://api.aivoya.test")
    expect(resolveConnectedBuyerApiBaseUrl("")).toBe("")
    expect(resolveConnectedBuyerApiBaseUrl(undefined)).toBe("")
  })

  it("prepares lead verification through backend buyer action routes before local save", async () => {
    const { config, repository } = testApiConfig()
    const search = await runBuyerIntelligenceSearch({
      query: "industrial bearing importers in Ohio",
      maxResults: 5,
      searchJobId: "connected-lead-search",
    }, config)
    const buyerId = search.run.results[0].id ?? search.run.results[0].name
    const onLocalSave = vi.fn()

    const result = await prepareBuyerLeadVerification({
      buyerId,
      config,
      onLocalSave,
    })

    expect(result.mode).toBe("backend_api")
    if (result.mode !== "backend_api") throw new Error("Expected backend API lead verification result.")
    expect(result.tradeProfile.buyerId).toBe(buyerId)
    expect(result.enrichmentPack.apollo.company.name).toBe(search.run.results[0].name)
    expect(onLocalSave).toHaveBeenCalledOnce()
    expect(await repository.listUsageRecords()).toHaveLength(5)
  })

  it("falls back to local lead save when no backend API base URL is configured", async () => {
    const onLocalSave = vi.fn()
    const fetchSpy = vi.fn()

    const result = await prepareBuyerLeadVerification({
      buyerId: "buyer-local",
      config: {
        apiBaseUrl: "",
        fetch: fetchSpy,
      },
      onLocalSave,
    })

    expect(result.mode).toBe("local_demo")
    expect(result.tradeProfile).toBeUndefined()
    expect(result.enrichmentPack).toBeUndefined()
    expect(onLocalSave).toHaveBeenCalledOnce()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("prepares campaign draft through backend outreach and campaign handoff routes", async () => {
    const { config } = testApiConfig()
    const search = await runBuyerIntelligenceSearch({
      query: "small appliance importers in California",
      maxResults: 5,
      searchJobId: "connected-campaign-search",
    }, config)
    const buyer = search.run.results[0]
    const buyerId = buyer.id ?? buyer.name
    const onLocalSave = vi.fn()

    const result = await prepareBuyerCampaignDraft({
      buyerId,
      config,
      onLocalSave,
    })

    expect(result.mode).toBe("backend_api")
    if (result.mode !== "backend_api") throw new Error("Expected backend API campaign draft result.")
    expect(result.outreach.firstEmail.body).toContain(buyer.name)
    expect(result.campaignHandoff.buyer.name).toBe(buyer.name)
    expect(result.campaignHandoff.score.opportunityScore).toBe(buyer.opportunityScore)
    expect(onLocalSave).toHaveBeenCalledOnce()
  })

  it("estimates usage only when connected backend config is present", async () => {
    const { config } = testApiConfig({
      TRADE_DATA_PROVIDER: "importyeti",
      IMPORTYETI_API_KEY: "iy_live_secret",
      IMPORTYETI_SEARCH_CREDIT_COST: "0.4",
    })

    const connected = await estimateSearchBeforeExecution({
      query: "HVAC distributors in Texas",
      maxResults: 20,
      searchJobId: "connected-estimate",
      config,
    })
    const local = await estimateSearchBeforeExecution({
      query: "HVAC distributors in Texas",
      maxResults: 20,
      searchJobId: "local-estimate",
      config: {
        apiBaseUrl: "",
      },
    })

    expect(connected?.estimate.credits).toBe(0.8)
    expect(connected?.policy.canExecute).toBe(true)
    expect(local).toBeNull()
  })
})

function testApiConfig(env: Record<string, string | undefined> = { TRADE_DATA_PROVIDER: "mock" }) {
  const repository = createInMemoryBuyerIntelligenceStore()
  const context = createBuyerIntelligenceServerContext({
    env,
    repository,
    now: () => "2026-07-22T09:00:00.000Z",
  })
  return {
    repository,
    config: {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        return handleBuyerIntelligenceApiRequest(request, context)
      },
    },
  }
}
