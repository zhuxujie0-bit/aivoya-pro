// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import type { CompanyTradeDetailDto } from "@/lib/search-leads/client"
import { ImportYetiCompanyProfile } from "./ImportYetiCompanyProfile"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("ImportYetiCompanyProfile", () => {
  it("renders the complete safe profile without expanding trade-data requests", async () => {
    const user = userEvent.setup()
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    const { container } = render(
      <ImportYetiCompanyProfile
        detail={detail}
        cacheState="durable_hit"
        fetchedAt="2026-09-01T12:00:00.000Z"
        requestCost={1}
      />,
    )

    expect(screen.getByRole("heading", { name: "销售速览" })).toBeTruthy()
    expect(screen.getByText("这是一个高体量、持续进口的轮胎采购方。")).toBeTruthy()
    expect(screen.getByText("采购信号")).toBeTruthy()
    expect(screen.getByText("累计 69,664 票")).toBeTruthy()
    expect(screen.getByText("推荐切入方式")).toBeTruthy()
    expect(screen.getByText("以替代供应、交期稳定和样品验证切入。")).toBeTruthy()
    expect(screen.queryByText("Yokohama OHT")).toBeNull()
    expect(screen.getByText(/缓存读取不消耗 credits/)).toBeTruthy()
    expect(screen.getByRole("article", { name: "海关企业档案" })).toBeTruthy()
    expect(container.textContent).not.toContain("ImportYeti")

    await user.click(screen.getByRole("button", { name: /展开原始海关数据/ }))
    expect(screen.getByText("69,664")).toBeTruthy()
    expect(screen.getByText("3,544 TEU")).toBeTruthy()
    expect(screen.getByText("Yokohama OHT")).toBeTruthy()
    expect(screen.getByText("yokohama-oht.example")).toBeTruthy()
    expect(screen.getByText("Carrier A")).toBeTruthy()

    await user.click(screen.getByRole("button", { name: /展开\s*HS 编码/ }))
    await user.click(screen.getByRole("button", { name: /展开\s*HS 40/ }))
    expect(screen.getByText("4011")).toBeTruthy()
    expect(screen.getAllByText("false").length).toBeGreaterThan(0)

    await user.click(screen.getByRole("button", { name: /展开供应商/ }))
    expect(screen.getByText("Supplier 8")).toBeTruthy()
    expect(screen.getByText("近12月 0 票")).toBeTruthy()

    await user.click(screen.getByRole("button", { name: /展开贸易伙伴/ }))
    expect(screen.getByText("Partner A")).toBeTruthy()

    await user.click(screen.getByRole("button", { name: /展开附加字段/ }))
    expect(screen.getByText("future_provider_fact")).toBeTruthy()
    expect(screen.getAllByText("0").length).toBeGreaterThan(0)

    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

const detail: CompanyTradeDetailDto = {
  slug: "yokohama-off-highway-tires-america",
  firstShipmentDate: "2015-01-04",
  lastShipmentDate: "2026-08-15",
  activeYears: 11,
  monthsSinceLastShipment: 0,
  trend: "increasing",
  monthlyTeuRecent: 3366,
  monthlyTeuPrior: 3544,
  totalShipments: 69664,
  chinaShipmentSharePct: 0,
  suppliers: Array.from({ length: 8 }, (_, index) => ({
    name: `Supplier ${index + 1}`,
    country: "China",
    shipments12m: index,
    businessLength: "2 years",
    isNew: index === 0,
    additionalFields: { supplier_rank: index, verified: false },
  })),
  newSupplierSignal: true,
  salesBrief: {
    buyerSummary: "这是一个高体量、持续进口的轮胎采购方。",
    purchaseSignals: ["累计 69,664 票", "近 12 个月月均 3,366 TEU"],
    productFocus: ["HS 4011 新充气轮胎"],
    supplierInsights: ["印度供应商占比较高", "出现中国新增供应商"],
    targetRoles: ["Procurement Director", "Strategic Sourcing Manager"],
    outreachAngle: "以替代供应、交期稳定和样品验证切入。",
    nextSteps: ["确认目标轮胎规格", "联系采购负责人"],
    cautions: ["中国采购占比仅 1%，需先验证切换意愿"],
    source: "openai",
    model: "gpt-test",
    generatedAt: "2026-09-01T12:00:00.000Z",
    schemaVersion: "importyeti-sales-brief-v1",
  },
  profile: {
    identity: {
      title: "Yokohama Off Highway Tires America",
      aliases: ["Yokohama OHT"],
      country: "United States",
      countryCode: "US",
    },
    contacts: {
      address: "Charlotte, NC, US",
      addressPlain: "Charlotte, North Carolina",
      website: "yokohama-oht.com",
      phoneNumber: "+1 555 0100",
      otherWebsites: [{
        website: "yokohama-oht.example",
        frequency: 0,
        additionalFields: { enabled: false },
      }],
      otherAddresses: [{ city: "Charlotte", verified: false }],
      contactInfo: { email: "buyer@example.com", preferred: false },
    },
    shipmentSummary: {
      firstShipmentDate: "2015-01-04",
      lastShipmentDate: "2026-08-15",
      totalShipments: 69664,
      monthlyTeuRecent: 3366,
      monthlyTeuPrior: 3544,
      activeYears: 11,
      monthsSinceLastShipment: 0,
      trend: "increasing",
      chinaShipmentSharePct: 0,
    },
    hsCodes: [{
      hsCode: "40",
      shipments: 10,
      shipments12m: 0,
      weight: 1234,
      teu: 9,
      description: "Rubber",
      isActive: true,
      children: [{
        hsCode: "4011",
        shipments: 8,
        children: [],
        isActive: false,
        additionalFields: { child_fact: 0 },
      }],
      additionalFields: { provider_observed: false },
    }],
    suppliers: Array.from({ length: 8 }, (_, index) => ({
      name: `Supplier ${index + 1}`,
      country: "China",
      shipments12m: index,
      isNew: index === 0,
      additionalFields: { supplier_rank: index, verified: false },
    })),
    tradingPartners: [{
      name: "Partner A",
      shipments: 12,
      additionalFields: { partner_fact: false },
    }],
    logistics: {
      carriers_per_country: { China: [{ carrier: "Carrier A", shipments: 12 }] },
      ports: ["Ningbo", "Los Angeles"],
    },
    additionalFields: {
      future_provider_fact: {
        score: 0,
        enabled: false,
        nested: [null, { label: "unknown-safe-value" }],
      },
    },
  },
}
