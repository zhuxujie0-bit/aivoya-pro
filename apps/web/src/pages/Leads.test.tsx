// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router"
import { toast } from "sonner"

import Leads from "./Leads"
import { LanguageProvider, useLanguage } from "@/i18n/LanguageProvider"

function LocaleSwitch() {
  const { setLocale } = useLanguage()
  return <button onClick={() => setLocale("en")}>Switch to English</button>
}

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
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe("Leads", () => {
  it("keeps the selected customer when starting outreach from details", async () => {
    const target = persistedManualLead({ id: "lead-detail-outreach", contact: { fullName: "Buyer", email: "buyer@example.com" } })
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => String(input) === "/api/v1/leads/lead-detail-outreach"
      ? json({ ok: true, lead: target }) : json(pageResponse([target])))
    const router = createMemoryRouter([
      { path: "/leads", element: <Leads /> },
      { path: "/campaigns", element: <div data-testid="outreach-route">Campaign</div> },
      { path: "/inbox", element: <div>Unrelated inbox</div> },
    ], { initialEntries: ["/leads?leadId=lead-detail-outreach"] })
    render(<RouterProvider router={router} />)
    await screen.findByRole("button", { name: "发起触达" })
    fireEvent.click(screen.getByRole("button", { name: "发起触达" }))
    expect(vi.mocked(toast.info).mock.calls).toEqual([])
    expect(await screen.findByTestId("outreach-route")).toBeTruthy()
    expect(router.state.location.state.preselectLeads[0].id).toBe("lead-detail-outreach")
  })

  it("does not offer a fake assignment or quote generation for an ordinary member", async () => {
    const target = persistedManualLead({ id: "lead-detail-actions" })
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => String(input) === "/api/v1/leads/lead-detail-actions"
      ? json({ ok: true, lead: target }) : json(pageResponse([target])))
    render(<MemoryRouter initialEntries={["/leads?leadId=lead-detail-actions"]}><Leads /></MemoryRouter>)
    await screen.findByRole("button", { name: "发起触达" })
    expect(screen.queryByRole("button", { name: "转交同事" })).toBeNull()
    expect((screen.getByRole("button", { name: "生成报价资料" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it.each([
    { button: "认领", title: "Claim failed", description: "Claim failed" },
    { button: "批量验证", title: "Three-level verification failed", description: "The three-level verification service is temporarily unavailable" },
    { button: "同步真实数据", title: "Live data sync failed", description: "Live lead data sync failed" },
  ])("uses the active locale for a delayed $button response without an error message", async ({ button, title, description }) => {
    let resolve!: (response: Response) => void
    const pending = new Promise<Response>((done) => { resolve = done })
    const target = persistedManualLead({ claimState: "AVAILABLE" })
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/v1/leads/page?")) return json(pageResponse([target]))
      return pending
    })
    vi.stubGlobal("fetch", fetcher)
    render(<LanguageProvider><LocaleSwitch /><MemoryRouter><Leads /></MemoryRouter></LanguageProvider>)
    await screen.findByText("Nordwind Automotive GmbH")
    fireEvent.click(screen.getByRole("button", { name: button }))
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole("button", { name: "Switch to English" }))
    await act(async () => { resolve(json({ ok: false })) })
    expect(toast.error).toHaveBeenCalledWith(title, { description })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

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

  it("explains the email requirement and opens customer details before campaign entry", async () => {
    vi.stubGlobal("fetch", async () => json(pageResponse([
      persistedManualLead({
        id: "lead-campaign-email-pending",
        company: { name: "Campaign Email Pending Co", country: "Germany" },
      }),
    ])))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await screen.findByText("Campaign Email Pending Co")
    fireEvent.click(screen.getByRole("button", { name: "发内容" }))

    expect(toast.info).toHaveBeenCalledWith("暂不能进入活动", {
      description: "请先在客户详情补全有效邮箱；未验证的有效邮箱也可创建草稿。",
    })
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it("navigates selected leads to the campaign wizard instead of reporting a fixed campaign success", async () => {
    const target = persistedManualLead({
      id: "lead-batch-campaign",
      company: { name: "Batch Campaign Buyer", country: "Germany" },
      contact: { fullName: "Jan Becker", title: "采购经理", email: "buyer@example.com" },
    })
    vi.stubGlobal("fetch", async () => json(pageResponse([target])))
    const router = createMemoryRouter([
      { path: "/leads", element: <Leads /> },
      { path: "/campaigns", element: <div data-testid="campaigns-route">Campaign wizard</div> },
    ], { initialEntries: ["/leads"] })

    render(<RouterProvider router={router} />)

    await screen.findByText("Batch Campaign Buyer")
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 Batch Campaign Buyer", hidden: true }))
    fireEvent.click(screen.getByRole("button", { name: "加入活动" }))

    expect(await screen.findByTestId("campaigns-route")).toBeTruthy()
    expect(toast.success).not.toHaveBeenCalledWith("已加入活动", expect.anything())
  })

  it("keeps square source metadata and the AI insight in the expandable row", async () => {
    const target = persistedManualLead({
      sourceCategory: "海外展会",
      updatedAt: "2026-09-03T12:34:56.000Z",
      evidence: [{ providerId: "manual", claim: "Evidence-backed buyer signal", capturedAt: "2026-08-04T10:01:00.000Z" }],
    })
    vi.stubGlobal("fetch", async () => json(pageResponse([target])))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    expect(await screen.findByText("海外展会")).toBeTruthy()
    expect(screen.getByText("发现于 2026-09-03")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "展开验证详情" }))
    expect(screen.getByText("建议先复核联系人，再基于证据切入：Evidence-backed buyer signal")).toBeTruthy()
  })

  it("preserves the square empty-state copy after switching from cards to the list", async () => {
    vi.stubGlobal("fetch", async () => json(pageResponse([])))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    expect(await screen.findByText("广场还没有线索")).toBeTruthy()
    expect(screen.getByText("运行一次客户搜索，搜索结果会自动出现在这里。")).toBeTruthy()
  })

  it("shows a filtered empty state and clears the active filter without claiming the pool is empty", async () => {
    const target = persistedManualLead({ company: { name: "Filtered Target", country: "Germany" } })
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://aivoya.test")
      return url.searchParams.get("q")
        ? json({ ...pageResponse([], { total: 0 }), summary: { ...pageResponse([target]).summary, leadCount: 1, companyCount: 1 } })
        : json(pageResponse([target]))
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)
    expect(await screen.findByText("Filtered Target")).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText("搜索公司 / 联系人"), { target: { value: "does-not-exist" } })
    expect(await screen.findByText("没有符合筛选的客户")).toBeTruthy()
    expect(screen.getByRole("button", { name: "清空筛选" })).toBeTruthy()
    expect(screen.queryByText("广场还没有线索")).toBeNull()
    expect(screen.queryByRole("button", { name: "去搜索" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "清空筛选" }))
    await screen.findByText("Filtered Target")
    const lastRequest = String(fetch.mock.calls.at(-1)?.[0])
    expect(lastRequest).not.toContain("q=does-not-exist")
  })

  it("preserves available and disabled claim states in square list rows", async () => {
    const leads = [
      persistedManualLead({ id: "claim-available", company: { name: "Available Buyer", country: "Germany" }, claimState: "AVAILABLE" }),
      persistedManualLead({ id: "claim-mine", company: { name: "Mine Buyer", country: "Germany" }, claimState: "ALREADY_IN_MY_LEADS" }),
      persistedManualLead({ id: "claim-other", company: { name: "Other Buyer", country: "Germany" }, claimState: "CLAIMED_BY_OTHER" }),
    ]
    vi.stubGlobal("fetch", async () => json(pageResponse(leads)))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    expect(await screen.findByRole("button", { name: "认领" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "已在我的线索" })).toHaveProperty("disabled", true)
    expect(screen.getByRole("button", { name: "已被认领" })).toHaveProperty("disabled", true)
  })

  it("shows the disabled claiming state while a square claim is pending", async () => {
    let resolveClaim: ((response: Response) => void) | undefined
    const claimResponse = new Promise<Response>((resolve) => { resolveClaim = resolve })
    const target = persistedManualLead({
      id: "claim-pending",
      company: { name: "Pending Buyer", country: "Germany" },
      claimState: "AVAILABLE",
    })
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path.endsWith("/api/v1/leads/claim-pending/claim") && init?.method === "POST") return claimResponse
      if (path.startsWith("/api/v1/leads/page?")) return json(pageResponse([target]))
      throw new Error(`Unexpected request: ${path}`)
    })

    render(<MemoryRouter><Leads /></MemoryRouter>)

    fireEvent.click(await screen.findByRole("button", { name: "认领" }))
    expect(await screen.findByRole("button", { name: "认领中…" })).toHaveProperty("disabled", true)

    resolveClaim?.(json({ ok: true, lead: target }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("认领成功", { description: "Pending Buyer 已加入「我的线索」" }))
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
