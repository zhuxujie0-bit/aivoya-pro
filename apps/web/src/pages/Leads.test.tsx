// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { toast } from "sonner"

import Leads from "./Leads"

vi.mock("framer-motion", async () => {
  const React = await import("react")
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ["initial", "animate", "exit", "transition", "whileInView", "viewport", "layout", "layoutId"]) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    motion: Motion,
    useInView: () => false,
  }
})

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}))

beforeEach(() => {
  vi.stubEnv("VITE_API_BASE_URL", "")
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe("Leads", () => {
  it("opens and highlights the tenant-visible lead from a refreshable leadId deep link", async () => {
    const target = persistedManualLead({ id: "lead-visible-360", company: { name: "Deep Link Manufacturing", country: "Germany" } })
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const path = String(input)
      if (path === "/api/v1/leads/lead-visible-360") return json({ ok: true, lead: target })
      if (path.startsWith("/api/v1/leads/page?")) return json({ ok: true, leads: [target] })
      throw new Error(`Unexpected request: ${path}`)
    })

    render(<MemoryRouter initialEntries={["/leads?leadId=lead-visible-360"]}><Leads /></MemoryRouter>)

    expect(await screen.findAllByText("Deep Link Manufacturing")).not.toHaveLength(0)
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "选择 Deep Link Manufacturing", hidden: true }).getAttribute("data-state")).toBe("checked"))
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("shows one non-disclosing toast when a deep-linked lead is absent from the actor scope", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const path = String(input)
      if (path === "/api/v1/leads/foreign-or-deleted") {
        return json({ ok: false, error: { code: "LEAD_NOT_FOUND" } }, 404)
      }
      if (path.startsWith("/api/v1/leads/page?")) {
        return json(pageResponse([]))
      }
      throw new Error(`Unexpected request: ${path}`)
    })

    render(<MemoryRouter initialEntries={["/leads?leadId=foreign-or-deleted"]}><Leads /></MemoryRouter>)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("该会话尚未关联线索或线索不可见"))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it("keeps the existing lead pool layout and opens one manual-customer dialog before CSV import", () => {
    vi.stubGlobal("fetch", async () => json({ ok: true, leads: [] }))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    const addCustomer = screen.getByRole("button", { name: "添加客户" })
    const importCsv = screen.getByRole("button", { name: "导入 CSV" })
    expect(addCustomer.compareDocumentPosition(importCsv) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole("heading", { name: "线索" })).toBeTruthy()
    expect(screen.getByRole("tab", { name: /线索广场/ })).toBeTruthy()
    expect(screen.getByRole("tab", { name: /我的线索/ })).toBeTruthy()
    expect(screen.getByPlaceholderText("搜索公司 / 联系人")).toBeTruthy()
    expect(screen.getByRole("button", { name: "同步真实数据" })).toBeTruthy()

    fireEvent.click(addCustomer)

    expect(screen.getByRole("dialog", { name: "添加客户" })).toBeTruthy()
  }, 15_000)

  it("loads the persisted server page on mount and refetches a debounced search", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toMatch(/^\/api\/v1\/leads\/page\?/)
      expect(init?.method).toBe("GET")
      return json(pageResponse([persistedManualLead()]))
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    expect(String(fetch.mock.calls[0][0])).toContain("view=square")
    await screen.findByText("Nordwind Automotive GmbH")
    fireEvent.change(screen.getByPlaceholderText("搜索公司 / 联系人"), { target: { value: "Nordwind" } })
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(String(fetch.mock.calls[1][0])).toContain("q=Nordwind")
  })

  it("keeps imported leads without email visible and labels the missing address", async () => {
    vi.stubGlobal("fetch", async () => json(pageResponse([
      persistedManualLead({
        id: "lead-email-pending",
        company: { name: "Email Pending Co", country: "Germany" },
        contact: { fullName: "Jan Becker", title: "采购经理" },
      }),
    ])))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    expect(await screen.findByText("Email Pending Co")).toBeTruthy()
    expect(screen.getByText(/暂无邮箱/)).toBeTruthy()
  })

  it("reports feedback when mount loading fails", async () => {
    vi.stubGlobal("fetch", async () => json({
      ok: false,
      error: { message: "线索服务暂时不可用" },
    }))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("真实数据线索加载失败", {
      description: "线索服务暂时不可用",
    }))
  })

  it("rolls a concurrent 409 claim back to the server claim state", async () => {
    let claimedByOther = false
    const target = persistedManualLead({
      id: "lead-claim-race",
      claimState: "AVAILABLE",
      company: { name: "Claim Race Buyer", country: "Germany" },
    })
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path.endsWith("/api/v1/leads/lead-claim-race/claim") && init?.method === "POST") {
        claimedByOther = true
        return json({ ok: false, error: { code: "LEAD_ALREADY_CLAIMED" } }, 409)
      }
      if (path.startsWith("/api/v1/leads/page?")) {
        return json(pageResponse([{ ...target, claimState: claimedByOther ? "CLAIMED_BY_OTHER" : "AVAILABLE" }]))
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)
    fireEvent.click(await screen.findByRole("button", { name: "认领" }))

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("该线索已被认领"))
    expect(await screen.findByRole("button", { name: "已被认领" })).toBeTruthy()
  })

  it("refreshes the persisted server page after a successful manual save", async () => {
    let saved = false
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === "/api/v1/leads" && init?.method === "POST") {
        saved = true
        return json({ ok: true, lead: savedManualLead(), duplicate: false })
      }
      if (path.startsWith("/api/v1/leads/page?") && init?.method === "GET") {
        return json(pageResponse(saved ? [savedManualLead()] : []))
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)
    saveCustomer("Saved Northwind", "Germany")

    await screen.findByText("Saved Northwind")
    expect(fetch.mock.calls.some(([path, init]) => path === "/api/v1/leads" && (init as RequestInit | undefined)?.method === "POST")).toBe(true)
  }, 15_000)

  it("uses server pagination when navigating to the second page", async () => {
    const allLeads = fillerLeads(25)
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://aivoya.test")
      const requestedPage = Number(url.searchParams.get("page") ?? "1")
      const start = (requestedPage - 1) * 20
      return json(pageResponse(allLeads.slice(start, start + 20), { page: requestedPage, total: allLeads.length }))
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)
    await screen.findByRole("button", { name: "第 2 页" })
    fireEvent.click(screen.getByRole("button", { name: "第 2 页" }))

    await screen.findByText("Filler Company 20")
    expect(fetch.mock.calls.some(([path]) => String(path).includes("page=2"))).toBe(true)
  })

  it("offers arbitrary countries from persisted leads and filters by them", async () => {
    const faroeLead = persistedManualLead({
        id: "persisted-faroe-1",
        company: { name: "Faroe Marine Systems", country: "Faroe Islands" },
      })
    const fetch = vi.fn(async () => json(pageResponse([faroeLead], { countries: ["Faroe Islands"] })))
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)
    await screen.findByText("Faroe Marine Systems")

    fireEvent.click(screen.getByRole("button", { name: "国家" }))
    const liveCountry = await screen.findByRole("button", { name: "Faroe Islands" })
    fireEvent.click(liveCountry)
    await waitFor(() => expect(fetch.mock.calls.some(([path]) => String(path).includes("country=Faroe+Islands"))).toBe(true))
  })
})

function persistedManualLead(overrides: Record<string, unknown> = {}) {
  const base = {
    id: "persisted-manual-1",
    stage: "new",
    verificationStatus: "unknown",
    scores: { credibility: 58, maturity: 45, priority: 52 },
    company: { name: "Nordwind Automotive GmbH", country: "Germany" },
    contact: { fullName: "Jan Becker", title: "采购经理" },
    evidence: [{ providerId: "manual", claim: "Entered by the sales team", capturedAt: "2026-08-04T10:01:00.000Z" }],
  }
  return { ...base, ...overrides }
}

function savedManualLead(overrides: Record<string, unknown> = {}) {
  const base = {
    id: "manual-race-1",
    stage: "new",
    verificationStatus: "unknown",
    scores: { credibility: 58, maturity: 45, priority: 99 },
    company: { name: "Saved Northwind", country: "Germany" },
    contact: { fullName: "Jan Becker", title: "采购经理" },
    evidence: [{ providerId: "manual", claim: "Saved in this session", capturedAt: "2026-08-04T10:01:00.000Z" }],
  }
  return { ...base, ...overrides }
}

/** Enough persisted leads to span multiple pages (the demo seed used to do this). */
function fillerLeads(count: number) {
  return Array.from({ length: count }, (_, i) => persistedManualLead({
    id: `filler-${i}`,
    scores: { credibility: 60, maturity: 60, priority: 50 + (i % 40) },
    company: { name: `Filler Company ${i}`, country: "Germany" },
    contact: { fullName: `Contact ${i}`, title: "采购经理" },
  }))
}

function saveCustomer(company: string, country: string) {
  fireEvent.click(screen.getByRole("button", { name: "添加客户" }))
  fireEvent.change(screen.getByLabelText(/^公司名称/), { target: { value: company } })
  fireEvent.change(screen.getByLabelText(/^国家$/), { target: { value: country } })
  fireEvent.change(screen.getByLabelText(/^联系人姓名/), { target: { value: "Test Contact" } })
  fireEvent.click(screen.getByRole("button", { name: "保存客户" }))
}

function pageResponse(
  leads: unknown[],
  options: { page?: number; total?: number; countries?: string[] } = {},
) {
  const page = options.page ?? 1
  const total = options.total ?? leads.length
  return {
    ok: true,
    leads,
    page: {
      page,
      pageSize: 20,
      total,
      totalPages: Math.max(1, Math.ceil(total / 20)),
      startItem: total === 0 ? 0 : ((page - 1) * 20) + 1,
      endItem: total === 0 ? 0 : Math.min(total, page * 20),
    },
    summary: {
      leadCount: total,
      companyCount: total,
      pendingCount: 0,
      highRiskCount: 0,
      fullyVerifiedCount: 0,
      fullyVerifiedRate: 0,
      verificationPassRate: 0,
      averageCredibility: 0,
      averagePriority: 0,
      highPriorityCount: 0,
    },
    facets: { countries: options.countries ?? [] },
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}
