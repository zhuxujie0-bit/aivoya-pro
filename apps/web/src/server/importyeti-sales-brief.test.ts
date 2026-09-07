import { describe, expect, it, vi } from "vitest"

import type { CompanyTradeDetail } from "./importyeti-company-profile"
import { generateImportYetiSalesBrief } from "./importyeti-sales-brief"

const detail: CompanyTradeDetail = {
  slug: "yokohama-off-highway-tires-america",
  totalShipments: 69_664,
  monthlyTeuRecent: 3_366,
  monthlyTeuPrior: 3_544,
  chinaShipmentSharePct: 1,
  newSupplierSignal: true,
  profile: {
    identity: { title: "Yokohama Off Highway Tires America", aliases: ["Yokohama OHT"], country: "United States" },
    contacts: {
      address: "201 Edgewater Dr, Wakefield, MA",
      website: "yokohama.ca",
      otherWebsites: [],
      otherAddresses: [],
    },
    shipmentSummary: { totalShipments: 69_664, monthlyTeuRecent: 3_366, monthlyTeuPrior: 3_544, chinaShipmentSharePct: 1 },
    hsCodes: [{ hsCode: "4011", description: "New pneumatic tires", shipments12m: 44, children: [], additionalFields: {} }],
    suppliers: [
      { name: "ATC Tires", country: "India", shipments12m: 4_363, additionalFields: {} },
      { name: "Hangzhou Yokohama Tire", country: "China", shipments12m: 0, isNew: true, additionalFields: {} },
    ],
    tradingPartners: [],
    logistics: {},
    additionalFields: {},
  },
}

describe("ImportYeti sales brief", () => {
  it("turns complete customs evidence into a structured sales-rep brief", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as { input: Array<{ content: string }> }
      expect(request.input.at(-1)?.content).toContain("69664")
      expect(request.input.at(-1)?.content).toContain("ATC Tires")
      return new Response(JSON.stringify({
        id: "resp-sales-brief-1",
        output: [{ content: [{ type: "output_text", text: JSON.stringify({
          buyerSummary: "这是一个高体量、持续进口的轮胎采购方。",
          purchaseSignals: ["累计 69,664 票", "近 12 个月月均 3,366 TEU"],
          productFocus: ["HS 4011 新充气轮胎"],
          supplierInsights: ["印度供应商占比较高", "出现中国新增供应商"],
          targetRoles: ["Procurement Director", "Strategic Sourcing Manager"],
          outreachAngle: "以替代供应、交期稳定和样品验证切入。",
          nextSteps: ["确认目标轮胎规格", "联系采购负责人"],
          cautions: ["中国采购占比仅 1%，需先验证切换意愿"],
        }) }] }],
      }), { status: 200, headers: { "Content-Type": "application/json", "x-request-id": "openai-brief-1" } })
    })

    const result = await generateImportYetiSalesBrief({
      detail,
      env: { OPENAI_API_KEY: "test-key", OPENAI_MODEL: "gpt-test", OPENAI_BASE_URL: "https://openai.test" },
      fetch,
      now: "2026-09-01T12:00:00.000Z",
    })

    expect(result).toMatchObject({
      source: "openai",
      model: "gpt-test",
      generatedAt: "2026-09-01T12:00:00.000Z",
      buyerSummary: "这是一个高体量、持续进口的轮胎采购方。",
      supplierInsights: ["印度供应商占比较高", "出现中国新增供应商"],
      targetRoles: ["Procurement Director", "Strategic Sourcing Manager"],
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("returns a useful deterministic brief when OpenAI is unavailable", async () => {
    const result = await generateImportYetiSalesBrief({
      detail,
      env: { OPENAI_API_KEY: "test-key" },
      fetch: vi.fn(async () => new Response("unavailable", { status: 500 })),
      now: "2026-09-01T12:00:00.000Z",
    })

    expect(result.source).toBe("deterministic")
    expect(result.buyerSummary).toContain("69,664")
    expect(result.purchaseSignals.join(" ")).toContain("3,366")
    expect(result.targetRoles).toContain("Procurement Director")
    expect(result.nextSteps.length).toBeGreaterThan(0)
  })
})
