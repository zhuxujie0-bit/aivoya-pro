import { describe, expect, it } from "vitest"
import { buildBuyerProviderReadiness, buildBuyerUsageSnapshot } from "./provider-readiness"

describe("buyer provider readiness", () => {
  it("keeps buyer intelligence usable in demo mode without exposing secrets", () => {
    const status = buildBuyerProviderReadiness({
      runtime: "browser",
      env: {
        TRADE_DATA_PROVIDER: "mock",
        IMPORTYETI_API_KEY: "secret_live_key",
      },
    })

    expect(status.find((provider) => provider.key === "importyeti")).toMatchObject({
      mode: "demo",
      stateLabel: "演示数据可用",
      canRunNow: true,
    })
    expect(status.find((provider) => provider.key === "apollo")?.mode).toBe("manual")
    expect(status.find((provider) => provider.key === "linkedin")?.nextAction).toContain("手动")
    expect(JSON.stringify(status)).not.toContain("secret_live_key")
  })

  it("marks ImportYeti live-ready only when server configuration is present", () => {
    const browserStatus = buildBuyerProviderReadiness({
      runtime: "browser",
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "server_secret",
      },
    }).find((provider) => provider.key === "importyeti")

    expect(browserStatus).toMatchObject({
      mode: "backend-required",
      canRunNow: false,
    })

    const serverStatus = buildBuyerProviderReadiness({
      runtime: "server",
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "server_secret",
        IMPORTYETI_BASE_URL: "https://api.importyeti.example",
      },
    }).find((provider) => provider.key === "importyeti")

    expect(serverStatus).toMatchObject({
      mode: "live-ready",
      stateLabel: "实时接口已就绪",
      canRunNow: true,
    })
    expect(JSON.stringify(serverStatus)).not.toContain("server_secret")
  })

  it("summarizes local demo usage for cost-control UI", () => {
    const snapshot = buildBuyerUsageSnapshot({
      savedBuyerCount: 6,
      campaignDraftCount: 2,
      uniqueSearchCount: 3,
      cacheHitCount: 4,
    })

    expect(snapshot.cards.map((card) => card.value)).toEqual(["3", "6", "2", "4"])
    expect(snapshot.notes.join(" ")).toContain("联系人补全")
    expect(snapshot.notes.join(" ")).not.toContain("Apollo")
  })
})
