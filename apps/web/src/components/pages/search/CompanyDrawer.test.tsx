// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router"

import type { Customer } from "@/data/mock"
import type { ResultProfile } from "./data"
import { CompanyDrawer } from "./CompanyDrawer"
import { toast } from "sonner"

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

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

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
    expect(screen.getByText("Morgan Chen")).toBeTruthy()
  })

  it("shows the not-yet-fetched state and replaces it with persisted contacts after acquisition", async () => {
    const loadContacts = vi.fn().mockResolvedValue({ contacts: [], totalContacts: 0 })
    const onRefreshContacts = vi.fn().mockResolvedValue({
      contacts: [{
        id: "contact-real-1",
        fullName: "Alex Morgan",
        title: "Procurement Director",
        email: "alex@example.com",
        verificationStatus: "verified",
      }],
      totalContacts: 1,
    })
    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: { ...profile, leadId: "lead-real-1", contacts: [] } }}
          loadContacts={loadContacts}
          onRefreshContacts={onRefreshContacts}
        />
      </MemoryRouter>,
    )

    expect(await screen.findByText("尚未获取联系人数据")).toBeTruthy()
    expect(document.body.textContent).not.toContain("待补全联系人")
    fireEvent.click(screen.getByRole("button", { name: "获取联系人数据（消耗配额）" }))
    expect(await screen.findByText("Alex Morgan")).toBeTruthy()
    expect(screen.getByText("alex@example.com")).toBeTruthy()
    expect(onRefreshContacts).toHaveBeenCalledWith("lead-real-1")
  })

  it("shows a retryable read error instead of the not-yet-fetched state", async () => {
    const loadContacts = vi.fn()
      .mockRejectedValueOnce(new Error("读取失败"))
      .mockResolvedValueOnce({ contacts: [], totalContacts: 0 })
    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: { ...profile, leadId: "lead-read-error", contacts: [] } }}
          loadContacts={loadContacts}
        />
      </MemoryRouter>,
    )

    expect(await screen.findByText("联系人数据读取失败，未能确认库中状态")).toBeTruthy()
    expect(screen.getByRole("button", { name: "重试读取（不消耗配额）" })).toBeTruthy()
    expect(document.body.textContent).not.toContain("尚未获取联系人数据")

    fireEvent.click(screen.getByRole("button", { name: "重试读取（不消耗配额）" }))
    expect(await screen.findByText("尚未获取联系人数据")).toBeTruthy()
    expect(loadContacts).toHaveBeenCalledTimes(2)
  })

  it("keeps the no-match feedback after paid acquisition returns no contacts", async () => {
    const onRefreshContacts = vi.fn().mockResolvedValue({ contacts: [], totalContacts: 0, charged: true })
    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: { ...profile, leadId: "lead-no-match", contacts: [] } }}
          onRefreshContacts={onRefreshContacts}
        />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole("button", { name: "获取联系人数据（消耗配额）" }))
    await waitFor(() => expect(onRefreshContacts).toHaveBeenCalledWith("lead-no-match"))
    expect(toast.info).toHaveBeenCalledWith("暂未找到可用联系人")
  })

  it("labels and sends an explicit forced contact refresh", async () => {
    const onRefreshContacts = vi.fn().mockResolvedValue({ contacts: [], totalContacts: 0, charged: true })
    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: { ...profile, leadId: "lead-force-1" } }}
          onRefreshContacts={onRefreshContacts}
        />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole("button", { name: "强制刷新（消耗配额）" }))
    await waitFor(() => expect(onRefreshContacts).toHaveBeenCalledWith("lead-force-1", { force: true }))
  })

  it("loads persisted deep detail when opened and forces a paid refresh only on click", async () => {
    const loadTradeDetail = vi.fn()
      .mockResolvedValueOnce({
        slug: "acme-hvac",
        capturedAt: "2026-09-03T09:00:00.000Z",
        lastShipmentDate: "2026-08-15",
        trend: "steady",
        totalShipments: 44,
      })
      .mockResolvedValueOnce({
      slug: "acme-hvac",
      capturedAt: "2026-09-04T09:00:00.000Z",
      totalShipments: 45,
    })
    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{
            [customer.id]: {
              ...profile,
              importYetiSlug: "acme-hvac",
              tradeSnapshot: {
                capturedAt: "2026-09-02T08:00:00.000Z",
                shipments: 42,
                products: ["HVAC parts"],
              },
            },
          }}
          loadTradeDetail={loadTradeDetail}
        />
      </MemoryRouter>,
    )

    expect(await screen.findByText(/44 票/)).toBeTruthy()
    expect(loadTradeDetail).toHaveBeenCalledWith("acme-hvac")
    expect(document.body.textContent).not.toMatch(/ImportYeti|Apollo|Outscraper|Hunter|Serper|Clearbit|RocketReach|Snov/i)

    fireEvent.click(screen.getByRole("button", { name: /强制刷新海关贸易数据/ }))
    await waitFor(() => expect(loadTradeDetail).toHaveBeenCalledWith("acme-hvac", { force: true }))
    expect(await screen.findByText(/45 票/)).toBeTruthy()
  })

  it("shows no-match separately and requires an explicit paid retry", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      socialLinks: {},
      status: "no_match",
      checkedAt: "2026-09-05T00:00:00.000Z",
      retryAt: "2099-09-05T00:00:00.000Z",
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    vi.stubGlobal("fetch", fetchSpy)
    const onEnrichSocials = vi.fn().mockResolvedValue(null)

    render(
      <MemoryRouter>
        <CompanyDrawer
          customer={customer}
          open
          onOpenChange={() => undefined}
          profiles={{ [customer.id]: profile }}
          onEnrichSocials={onEnrichSocials}
        />
      </MemoryRouter>,
    )

    expect(await screen.findByText(/已检查，暂未找到社媒/)).toBeTruthy()
    expect(onEnrichSocials).not.toHaveBeenCalled()
    const retryButton = screen.getByRole("button", { name: /重新检查（消耗 1 配额）/ })
    fireEvent.click(retryButton)
    await waitFor(() => expect(onEnrichSocials).toHaveBeenCalledWith({
      domain: "acmehvacsupply.example",
      name: "Acme HVAC Supply",
      force: true,
    }))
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
}
