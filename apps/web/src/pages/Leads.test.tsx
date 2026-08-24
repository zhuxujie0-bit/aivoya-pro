// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { toast } from "sonner"

import Leads from "./Leads"
import { ALL_COUNTRIES } from "@/components/pages/leads/leads-data"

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
  it("keeps the existing lead pool layout and opens one manual-customer dialog before CSV import", () => {
    vi.stubGlobal("fetch", async () => json({ ok: true, leads: [] }))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    const addCustomer = screen.getByRole("button", { name: "添加客户" })
    const importCsv = screen.getByRole("button", { name: "导入 CSV" })
    expect(addCustomer.compareDocumentPosition(importCsv) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole("heading", { name: "线索池" })).toBeTruthy()
    expect(screen.getByPlaceholderText("搜索公司 / 联系人")).toBeTruthy()
    expect(screen.getByRole("button", { name: "同步真实数据" })).toBeTruthy()

    fireEvent.click(addCustomer)

    expect(screen.getByRole("dialog", { name: "添加客户" })).toBeTruthy()
  }, 15_000)

  it("loads persisted leads once on mount without injecting demo rows", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("/api/v1/leads")
      expect(init?.method).toBe("GET")
      return json({ ok: true, leads: [persistedManualLead()] })
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    fireEvent.change(screen.getByPlaceholderText("搜索公司 / 联系人"), { target: { value: "Nordwind" } })
    await screen.findByText("Nordwind Automotive GmbH")
    fireEvent.change(screen.getByPlaceholderText("搜索公司 / 联系人"), { target: { value: "Bayern" } })
    expect(screen.queryByText("Bayern Sitzsysteme GmbH")).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("shows an empty real-data state and reports feedback when mount loading fails", async () => {
    vi.stubGlobal("fetch", async () => json({
      ok: false,
      error: { message: "线索服务暂时不可用" },
    }))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    expect(await screen.findByText("还没有符合条件的线索")).toBeTruthy()
    expect(screen.queryByText("Bayern Sitzsysteme GmbH")).toBeNull()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("真实数据线索加载失败", {
      description: "线索服务暂时不可用",
    }))
  })

  it("keeps a successful manual save when an older mount response resolves with the same lead", async () => {
    const mount = deferred<Response>()
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== "/api/v1/leads") throw new Error(`Unexpected request: ${String(input)}`)
      if (init?.method === "GET") return mount.promise
      if (init?.method === "POST") return json({ ok: true, lead: savedManualLead(), duplicate: false })
      throw new Error(`Unexpected method: ${init?.method}`)
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)
    fireEvent.click(screen.getByRole("button", { name: "添加客户" }))
    fireEvent.change(screen.getByLabelText(/^公司名称/), { target: { value: "Saved Northwind" } })
    fireEvent.change(screen.getByLabelText(/^联系人姓名/), { target: { value: "Jan Becker" } })
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    await waitFor(() => expect(fetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(true))
    fireEvent.change(screen.getByPlaceholderText("搜索公司 / 联系人"), { target: { value: "Saved Northwind" } })
    expect(await screen.findByText("Saved Northwind")).toBeTruthy()

    await act(async () => mount.resolve(json({ ok: true, leads: [staleMountLead()] })))

    await waitFor(() => expect(screen.queryByText("Stale Northwind")).toBeNull())
    expect(screen.getByText("Saved Northwind")).toBeTruthy()
  }, 15_000)

  it("pins the latest manual save above the default sort until an explicit sort change", async () => {
    const saved = savedManualLead({
      id: "manual-visible-1",
      company: { name: "Aardvark Manual Customer", country: "Iceland" },
      scores: { credibility: 58, maturity: 45, priority: 1 },
    })
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "POST" ? json({ ok: true, lead: saved, duplicate: false }) : json({ ok: true, leads: [persistedManualLead({
        id: "persisted-sort-1",
        company: { name: "Persisted Lead", country: "Germany" },
      })] }))

    const { container } = render(<MemoryRouter><Leads /></MemoryRouter>)
    await screen.findByText("Persisted Lead")
    saveCustomer("Aardvark Manual Customer", "Iceland")

    await screen.findByText("Aardvark Manual Customer")
    expect(within(firstLeadRow(container)).getByText("Aardvark Manual Customer")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "客户" }))
    await waitFor(() => expect(within(firstLeadRow(container)).getByText("Persisted Lead")).toBeTruthy())

    fireEvent.click(screen.getByRole("button", { name: "国家" }))
    fireEvent.click(await screen.findByRole("button", { name: "Iceland" }))
    expect(await screen.findByText("Aardvark Manual Customer")).toBeTruthy()
  }, 15_000)

  it("returns to page one on save and replaces the previous latest-save pin", async () => {
    const saves = [
      savedManualLead({ id: "manual-page-1", company: { name: "First Page Save", country: "Iceland" }, scores: { credibility: 58, maturity: 45, priority: 1 } }),
      savedManualLead({ id: "manual-page-2", company: { name: "Second Page Save", country: "Iceland" }, scores: { credibility: 58, maturity: 45, priority: 2 } }),
    ]
    let postIndex = 0
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "POST"
        ? json({ ok: true, lead: saves[postIndex++], duplicate: false })
        : json({ ok: true, leads: persistedLeads(21) }))

    const { container } = render(<MemoryRouter><Leads /></MemoryRouter>)
    await screen.findByText("Persisted Lead 1")
    fireEvent.click(screen.getByRole("button", { name: "第 2 页" }))
    expect(screen.getByRole("button", { name: "第 2 页" }).getAttribute("aria-current")).toBe("page")

    saveCustomer("First Page Save", "Iceland")
    await screen.findByText("First Page Save")
    expect(screen.getByRole("button", { name: "第 1 页" }).getAttribute("aria-current")).toBe("page")
    expect(within(firstLeadRow(container)).getByText("First Page Save")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "第 2 页" }))
    saveCustomer("Second Page Save", "Iceland")
    await screen.findByText("Second Page Save")
    expect(screen.getByRole("button", { name: "第 1 页" }).getAttribute("aria-current")).toBe("page")
    expect(within(firstLeadRow(container)).getByText("Second Page Save")).toBeTruthy()
    expect(screen.queryByText("First Page Save")).toBeNull()
  }, 30_000)

  it("offers arbitrary countries from persisted leads and filters by them", async () => {
    const staticCountries = [...ALL_COUNTRIES]
    vi.stubGlobal("fetch", async () => json({
      ok: true,
      leads: [persistedManualLead({
        id: "persisted-faroe-1",
        company: { name: "Faroe Marine Systems", country: "Faroe Islands" },
      })],
    }))

    render(<MemoryRouter><Leads /></MemoryRouter>)
    const search = screen.getByPlaceholderText("搜索公司 / 联系人")
    fireEvent.change(search, { target: { value: "Faroe Marine" } })
    await screen.findByText("Faroe Marine Systems")
    fireEvent.change(search, { target: { value: "" } })

    fireEvent.click(screen.getByRole("button", { name: "国家" }))
    const liveCountry = await screen.findByRole("button", { name: "Faroe Islands" })
    expect(ALL_COUNTRIES).toEqual(staticCountries)
    expect(staticCountries).toEqual([])
    fireEvent.click(liveCountry)
    expect(await screen.findByText("Faroe Marine Systems")).toBeTruthy()
    expect(screen.queryByText("Bayern Sitzsysteme GmbH")).toBeNull()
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

function staleMountLead() {
  return {
    ...savedManualLead(),
    company: { name: "Stale Northwind", country: "Germany" },
  }
}

function persistedLeads(count: number) {
  return Array.from({ length: count }, (_, index) => persistedManualLead({
    id: `persisted-${index + 1}`,
    company: { name: `Persisted Lead ${index + 1}`, country: "Germany" },
  }))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  return {
    promise: new Promise<T>((nextResolve) => { resolve = nextResolve }),
    resolve: (value: T) => resolve(value),
  }
}

function saveCustomer(company: string, country: string) {
  fireEvent.click(screen.getByRole("button", { name: "添加客户" }))
  fireEvent.change(screen.getByLabelText(/^公司名称/), { target: { value: company } })
  fireEvent.change(screen.getByLabelText(/^国家$/), { target: { value: country } })
  fireEvent.change(screen.getByLabelText(/^联系人姓名/), { target: { value: "Test Contact" } })
  fireEvent.click(screen.getByRole("button", { name: "保存客户" }))
}

function firstLeadRow(container: HTMLElement): HTMLElement {
  const row = container.querySelector("tbody tr")
  if (!(row instanceof HTMLElement)) throw new Error("Expected the lead table to render a first row")
  return row
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } })
}
