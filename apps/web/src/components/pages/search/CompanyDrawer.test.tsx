// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import userEvent from "@testing-library/user-event"

import type { Customer } from "@/data/mock"
import type { CompanyTradeDetailEnvelopeDto } from "@/lib/search-leads/client"
import type { ResultProfile } from "./data"
import { CompanyDrawer } from "./CompanyDrawer"

vi.mock("framer-motion", async () => {
  const React = await import("react")
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ["initial", "animate", "exit", "transition", "whileInView", "viewport", "layout", "custom", "variants"]) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { motion: Motion }
})

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

afterEach(() => cleanup())

describe("CompanyDrawer", () => {
  it("exposes the discovered company website as a named external link", () => {
    render(
      <MemoryRouter>
        <CompanyDrawer customer={customer} open onOpenChange={() => undefined} profiles={{ [customer.id]: profile }} />
      </MemoryRouter>,
    )

    const link = screen.getByRole("link", { name: "访问 Acme HVAC Supply 官网" })
    expect(link.getAttribute("href")).toBe("https://acmehvacsupply.example")
    expect(link.getAttribute("target")).toBe("_blank")
  })

  it("cache-loads complete customs intelligence without exposing the provider name", async () => {
    const user = userEvent.setup()
    const loadTradeDetail = vi.fn(async () => tradeDetail)

    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: profile }}
          loadTradeDetail={loadTradeDetail}
        />
      </MemoryRouter>,
    )

    await waitFor(() => expect(loadTradeDetail).toHaveBeenCalledTimes(1))
    expect(loadTradeDetail).toHaveBeenCalledWith("acme-hvac-supply")
    expect(await screen.findByRole("article", { name: "海关企业档案" })).toBeTruthy()
    expect(document.body.textContent).not.toContain("ImportYeti")
    await user.click(screen.getByRole("button", { name: /展开原始海关数据/ }))
    expect(screen.getByText("Acme overseas purchasing address")).toBeTruthy()
  })

  it("resolves and loads customs intelligence when a discovered company has no slug", async () => {
    const resolveTradeSlug = vi.fn(async () => "samsung-electronics-america")
    const loadTradeDetail = vi.fn(async () => tradeDetail)
    const samsung: Customer = { ...customer, id: "samsung", company: "Samsung Electronics" }

    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={samsung}
          open
          onOpenChange={() => undefined}
          profiles={{
            samsung: {
              ...profile,
              website: "https://samsung.com",
              importYetiSlug: undefined,
            },
          }}
          resolveTradeSlug={resolveTradeSlug}
          loadTradeDetail={loadTradeDetail}
        />
      </MemoryRouter>,
    )

    await waitFor(() => expect(resolveTradeSlug).toHaveBeenCalledWith({
      name: "Samsung Electronics",
      website: "https://samsung.com",
      country: "US",
    }))
    expect(loadTradeDetail).toHaveBeenCalledWith("samsung-electronics-america")
    expect(await screen.findByRole("article", { name: "海关企业档案" })).toBeTruthy()
  })

  it("fills missing website, address, and phone in the drawer from customs intelligence", async () => {
    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{
            [customer.id]: {
              ...profile,
              website: "官网待确认",
              city: "地址待确认",
              contacts: profile.contacts.map((contact) => ({
                name: contact.name,
                title: contact.title,
                channel: contact.channel,
                value: contact.value,
                verified: contact.verified,
              })),
            },
          }}
          loadTradeDetail={async () => tradeDetail}
        />
      </MemoryRouter>,
    )

    const website = await screen.findByRole("link", { name: "访问 Acme HVAC Supply 官网" })
    expect(website.getAttribute("href")).toBe("https://customs-acme.example")
    expect(screen.getByText("Acme standardized purchasing address")).toBeTruthy()
    expect(screen.getByText("+1 781 555 0100")).toBeTruthy()
    expect(document.body.textContent).not.toContain("ImportYeti")
  })

  it("keeps existing lead website and address ahead of customs fallbacks", async () => {
    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: profile }}
          loadTradeDetail={async () => tradeDetail}
        />
      </MemoryRouter>,
    )

    await screen.findByRole("article", { name: "海关企业档案" })
    expect(screen.getByRole("link", { name: "访问 Acme HVAC Supply 官网" }).getAttribute("href"))
      .toBe("https://acmehvacsupply.example")
    expect(screen.getByText("New York, United States")).toBeTruthy()
  })

  it("only refreshes after paid-refresh confirmation with one idempotency key", async () => {
    const user = userEvent.setup()
    const loadTradeDetail = vi.fn(async () => tradeDetail)
    const refreshTradeDetail = vi.fn(async () => tradeDetail)

    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: profile }}
          loadTradeDetail={loadTradeDetail}
          refreshTradeDetail={refreshTradeDetail}
        />
      </MemoryRouter>,
    )

    await waitFor(() => expect(loadTradeDetail).toHaveBeenCalledTimes(1))
    expect(refreshTradeDetail).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "刷新海关数据" }))
    await user.click(screen.getByRole("button", { name: "取消" }))
    expect(refreshTradeDetail).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "刷新海关数据" }))
    await user.click(screen.getByRole("button", { name: "确认消耗 1 credit 并刷新" }))

    await waitFor(() => expect(refreshTradeDetail).toHaveBeenCalledTimes(1))
    expect(refreshTradeDetail.mock.calls[0]?.[0]).toBe("acme-hvac-supply")
    expect(refreshTradeDetail.mock.calls[0]?.[1]).toMatch(/^importyeti-refresh-/)
  })
})

const customer: Customer = {
  id: "acme-hvac",
  company: "Acme HVAC Supply",
  country: "美国",
  countryIso: "US",
  role: "HVAC distributor",
  contact: { name: "Morgan Chen", title: "Purchasing Manager" },
  verification: ["pass", "pending", "pending"],
  scores: { credibility: 74, maturity: 65, priority: 79 },
  stage: "新发现",
}

const profile: ResultProfile = {
  employees: "待官网确认",
  reasons: ["HVAC", "New York", "Distributor"],
  entryPoint: "产品目录",
  europeGrid: null,
  website: "acmehvacsupply.example",
  city: "New York, United States",
  revenue: "待官网确认",
  intro: "Acme HVAC Supply is a real discovered company.",
  tags: ["公开网页"],
  contacts: [{ name: "Morgan Chen", title: "Purchasing Manager", channel: "email", value: "邮箱待补全", verified: false }],
  signals: [{ date: "证据", text: "Official website discovered." }],
  valuePoint: "产品目录",
  channelAdvice: "先补全联系人再触达",
  importYetiSlug: "acme-hvac-supply",
}

const tradeDetail: CompanyTradeDetailEnvelopeDto = {
  detail: {
    slug: "acme-hvac-supply",
    profile: {
      contacts: {
        address: "Acme overseas purchasing address",
        addressPlain: "Acme standardized purchasing address",
        website: "customs-acme.example",
        phoneNumber: "+1 781 555 0100",
        otherWebsites: [],
        otherAddresses: [],
      },
      shipmentSummary: {},
      hsCodes: [],
      suppliers: [],
      tradingPartners: [],
      logistics: {},
      additionalFields: {},
    },
  },
  cacheState: "durable_hit",
  fetchedAt: "2026-09-01T12:00:00.000Z",
  requestCost: 0,
}
