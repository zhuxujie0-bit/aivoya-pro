// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router"
import { toast } from "sonner"

import Leads from "./Leads"
import { setSession } from "@/lib/team/session"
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

/** 合并后的归属筛选：一行两个互斥项，默认停在「全部」。「我导入的」是 relation 的切片，不是归属维度。 */
const SCOPE_FILTERS = ["全部", "我的客户"] as const

type FetchMock = { readonly mock: { readonly calls: readonly unknown[][] } }

/**
 * 按接口数调用次数，不要用 fetch 的总次数。
 * 客户库挂载时除了分页还会拉一次分组列表（分组要能在「全部分组」里被看到），
 * 拿总次数断言等于把「这个页面一共发几个请求」也写进了契约，任何新增请求都会假失败。
 */
const callsTo = (fetchMock: FetchMock, prefix: string) =>
  fetchMock.mock.calls.filter((call) => String(call[0]).startsWith(prefix))
const leadPageCalls = (fetchMock: FetchMock) => callsTo(fetchMock, "/api/v1/leads/page")
/** 挂载时的分组列表请求，测试里给个空列表即可。 */
const GROUPS_PATH = "/api/v1/customer-groups"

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
    // 两个假按钮现在一个都不渲染：「转交同事」只弹 toast，「生成报价资料」永远禁用。
    expect(screen.queryByRole("button", { name: "转交同事" })).toBeNull()
    expect(screen.queryByRole("button", { name: "生成报价资料" })).toBeNull()
  })

  it.each([
    { button: "认领", title: "Claim failed", description: "Claim failed" },
  ])("uses the active locale for a delayed $button response without an error message", async ({ button, title, description }) => {
    let resolve!: (response: Response) => void
    const pending = new Promise<Response>((done) => { resolve = done })
    const target = persistedManualLead({ claimState: "AVAILABLE" })
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/v1/leads/page?")) return json(pageResponse([target]))
      // 全库统计现在是独立请求（它要全表扫描，不再捎带在列表响应里拖慢整页）。
      // 不放行的话它会落进下面那个 pending，把本例真正要观察的认领请求顶掉。
      if (String(input).startsWith("/api/v1/leads/summary?")) return json({ ok: true, summary: pageResponse([]).summary })
      if (String(input).startsWith(GROUPS_PATH)) return json({ ok: true, groups: [] })
      return pending
    })
    vi.stubGlobal("fetch", fetcher)
    render(<LanguageProvider><LocaleSwitch /><MemoryRouter><Leads /></MemoryRouter></LanguageProvider>)
    await screen.findByText("Nordwind Automotive GmbH")
    fireEvent.click(screen.getByRole("button", { name: button }))
    // 只盯认领这一个请求：切换语言不该让它重发，这才是本例要守的行为。
    await waitFor(() => expect(callsTo(fetcher, "/api/v1/leads/persisted-manual-1/claim").length).toBe(1))
    fireEvent.click(screen.getByRole("button", { name: "Switch to English" }))
    await act(async () => { resolve(json({ ok: false })) })
    expect(toast.error).toHaveBeenCalledWith(title, { description })
    expect(callsTo(fetcher, "/api/v1/leads/persisted-manual-1/claim").length).toBe(1)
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

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("该会话尚未关联客户或客户不可见"))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it("shows one merged customer list instead of two tabs and opens one manual-customer dialog before CSV import", () => {
    vi.stubGlobal("fetch", async () => json({ ok: true, leads: [] }))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    const addCustomer = screen.getByRole("button", { name: "添加客户" })
    const importCsv = screen.getByRole("button", { name: "导入 CSV" })
    expect(addCustomer.compareDocumentPosition(importCsv) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 页名现在由顶栏渲染（PageHeader 把标题上报给 AppLayout），页面自己不再输出 heading，
    // 所以这里不能再断言它。「页名与侧栏导航同名、全站只有『客户库』一个叫法」这件事，
    // 改由 i18n 字典（leads.title 与 core.pageLeadPool 同值）与 AppLayout.test.tsx 一起守。
    // 同一批数据不再被切成两个页面：没有 tab，只剩一组互斥的归属筛选，默认停在「全部」。
    expect(screen.queryAllByRole("tab")).toHaveLength(0)
    expect(screen.queryByText("线索广场")).toBeNull()
    expect(SCOPE_FILTERS.map((name) => screen.getByRole("button", { name: new RegExp(`^${name}`) }).getAttribute("aria-pressed")))
      .toEqual(["true", "false"])
    expect(screen.queryByRole("button", { name: /^我导入的/ })).toBeNull()
    expect(screen.getByPlaceholderText("搜索公司 / 联系人")).toBeTruthy()
    // 页头只留「添加客户 / 导入 CSV」，三个批量动作按钮已下线。
    expect(screen.queryByRole("button", { name: "同步真实数据" })).toBeNull()
    expect(screen.queryByRole("button", { name: "批量验证" })).toBeNull()
    expect(screen.queryByRole("button", { name: "运行三级验证" })).toBeNull()
    // 筛选行只剩搜索框、三个验证图标、国家、阶段。
    expect(screen.queryByText("评分区间")).toBeNull()
    expect(screen.queryByRole("button", { name: "来源" })).toBeNull()
    expect(screen.getByRole("button", { name: "国家" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "阶段" })).toBeTruthy()

    fireEvent.click(addCustomer)

    expect(screen.getByRole("dialog", { name: "添加客户" })).toBeTruthy()
  }, 15_000)

  it("requests the newest-imported-first order by default", async () => {
    const fetch = vi.fn(async () => json(pageResponse([persistedManualLead()])))
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await waitFor(() => expect(leadPageCalls(fetch).length).toBe(1))
    const query = new URL(String(leadPageCalls(fetch)[0][0]), "http://aivoya.test").searchParams
    expect(query.get("sort")).toBe("recent")
    expect(query.get("dir")).toBe("desc")
  })

  it("maps every ownership filter onto the unchanged server view and relation parameters", async () => {
    const fetch = vi.fn(async () => json(pageResponse([persistedManualLead()])))
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)
    await screen.findByText("Nordwind Automotive GmbH")

    for (const [name, view, relation] of [
      ["全部", "square", null],
      ["我的客户", "mine", null],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }))
      await waitFor(() => {
        const query = new URL(String(fetch.mock.calls.at(-1)?.[0]), "http://aivoya.test").searchParams
        expect([query.get("view"), query.get("relation")]).toEqual([view, relation])
      })
    }
  })

  it("loads the persisted server page on mount and refetches a debounced search", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith(GROUPS_PATH)) return json({ ok: true, groups: [] })
      expect(String(input)).toMatch(/^\/api\/v1\/leads\/page\?/)
      expect(init?.method).toBe("GET")
      return json(pageResponse([persistedManualLead()]))
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await waitFor(() => expect(leadPageCalls(fetch).length).toBe(1))
    expect(String(leadPageCalls(fetch)[0][0])).toContain("view=square")
    await screen.findByText("Nordwind Automotive GmbH")
    fireEvent.change(screen.getByPlaceholderText("搜索公司 / 联系人"), { target: { value: "Nordwind" } })
    await waitFor(() => expect(leadPageCalls(fetch).length).toBe(2))
    expect(String(leadPageCalls(fetch)[1][0])).toContain("q=Nordwind")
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

  it("adds a lead to the campaign wizard from the row menu without requiring an email", async () => {
    vi.stubGlobal("fetch", async () => json(pageResponse([
      persistedManualLead({
        id: "lead-campaign-email-pending",
        company: { name: "Campaign Email Pending Co", country: "Germany" },
      }),
    ])))
    const router = createMemoryRouter([
      { path: "/leads", element: <Leads /> },
      { path: "/campaigns", element: <div data-testid="campaigns-route">Campaign wizard</div> },
    ], { initialEntries: ["/leads"] })
    const user = userEvent.setup()
    render(<RouterProvider router={router} />)

    await screen.findByText("Campaign Email Pending Co")
    // The send-content shortcut is gone; "Add to campaign" now opens the wizard directly,
    // no email-required gate and no customer-details detour.
    expect(screen.queryByRole("button", { name: "发内容" })).toBeNull()
    await user.click(screen.getAllByRole("button", { name: "更多操作" })[0])
    await user.click(await screen.findByRole("menuitem", { name: "加入触达活动" }))

    expect(await screen.findByTestId("campaigns-route")).toBeTruthy()
    expect(toast.info).not.toHaveBeenCalled()
  })

  it("keeps the batch bar down to grouping: no outreach-campaign action once customer groups shipped", async () => {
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
    // 客户分组上线后，「加入触达活动」与「加入分组」成了同一件事的两个入口。批量条上
    // 只保留「加入分组」；进开发任务从「客户开发」页新建，或用行级「…」菜单带单个客户过去。
    // 这条断言是守护：别再把重复入口加回批量条。
    expect(await screen.findByRole("button", { name: "加入分组" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "加入触达活动" })).toBeNull()
    expect(screen.queryByRole("button", { name: "加入开发任务" })).toBeNull()
  })

  it("keeps square source metadata and the AI insight in the expandable row", async () => {
    const target = persistedManualLead({
      sourceCategory: "海外展会",
      updatedAt: "2026-09-03T12:34:56.000Z",
      evidence: [{ providerId: "manual", claim: "Evidence-backed buyer signal", capturedAt: "2026-08-04T10:01:00.000Z" }],
    })
    vi.stubGlobal("fetch", async () => json(pageResponse([target])))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    // 「来源」与「导入时间」现在是两列；列头已说明语义，值里不再重复「发现于」。
    expect(await screen.findByText("海外展会")).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: /来源/ })).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: /导入时间/ })).toBeTruthy()
    expect(screen.getByText("2026-09-03")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "展开验证详情" }))
    expect(screen.getByText("建议先复核联系人，再基于证据切入：Evidence-backed buyer signal")).toBeTruthy()
  })

  it("preserves the square empty-state copy after switching from cards to the list", async () => {
    vi.stubGlobal("fetch", async () => json(pageResponse([])))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    expect(await screen.findByText("客户库还没有客户")).toBeTruthy()
    expect(screen.getByText("网页版客户搜索已下线，请在桌面端发起客户搜索，结果会自动出现在这里。")).toBeTruthy()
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
    // 断言用户看到的结果，而不是"最后一次请求不带 q"。清空筛选回到的是初始查询，
    // 而它的结果刚刚才取过，会直接命中跨路由缓存、根本不再发请求
    // （见 lib/cache/resource-cache.ts）——按请求 URL 判断会把"没发请求"误读成"筛选没清掉"。
    await screen.findByText("Filtered Target")
    expect(screen.queryByText("没有符合筛选的客户")).toBeNull()
    expect((screen.getByPlaceholderText("搜索公司 / 联系人") as HTMLInputElement).value).toBe("")
  })

  it("preserves available and disabled claim states in every row of the merged list", async () => {
    const fetch = vi.fn(async () => json(pageResponse(threeClaimStateLeads())))
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)

    // 操作列只剩动作：可认领的能点、我的行变成「取消认领」、别人认领的禁用。
    expect(await screen.findByRole("button", { name: "认领" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "取消认领" })).toHaveProperty("disabled", false)
    expect(screen.getByRole("button", { name: "已被其他成员认领" })).toHaveProperty("disabled", true)

    // 认领入口由 claimState 决定，不再由「在哪个 tab 上」决定：换归属筛选后三态不变。
    fireEvent.click(screen.getByRole("button", { name: /^我的客户/ }))
    await waitFor(() => expect(String(fetch.mock.calls.at(-1)?.[0])).toContain("view=mine"))
    expect(await screen.findByRole("button", { name: "认领" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "取消认领" })).toHaveProperty("disabled", false)
    expect(screen.getByRole("button", { name: "已被其他成员认领" })).toHaveProperty("disabled", true)
  })

  it("renders the claim state as a short status badge in its own column", async () => {
    vi.stubGlobal("fetch", async () => json(pageResponse(threeClaimStateLeads())))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    // 状态不再和动作挤在「操作」列里，而是自己一列；标签短，完整语义放读屏文本。
    expect(await screen.findByRole("columnheader", { name: "状态" })).toBeTruthy()
    expect(screen.getByText("可认领")).toBeTruthy()
    expect(screen.getByText("我的")).toBeTruthy()
    expect(screen.getByText("已认领")).toBeTruthy()
    for (const label of ["可认领", "我的", "已认领"]) {
      expect(screen.getByText(label).textContent).toBe(label)
    }
    expect(screen.getByText(/尚未被任何成员认领/)).toBeTruthy()
    // 「阶段」列不会因为新增状态列而回来：stage 恒为「新发现」，是死信息。
    expect(screen.queryByRole("columnheader", { name: "阶段" })).toBeNull()
  })

  it("asks for confirmation before releasing a claimed customer and keeps claiming one-click", async () => {
    let released = false
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path.endsWith("/api/v1/leads/claim-mine/release") && init?.method === "POST") {
        released = true
        return json({ ok: true, leadId: "claim-mine", outcome: "RELEASED", releasedRelationTypes: [], squareStatus: "LISTED" })
      }
      if (path.startsWith("/api/v1/leads/page?")) return json(pageResponse(threeClaimStateLeads()))
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal("fetch", fetch)

    render(<MemoryRouter><Leads /></MemoryRouter>)

    fireEvent.click(await screen.findByRole("button", { name: "取消认领" }))
    // 反向切换要先过确认，确认框不出现就不能发请求。
    expect(await screen.findByRole("alertdialog", { name: "取消认领这家客户？" })).toBeTruthy()
    expect(released).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: "取消" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(released).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: "取消认领" }))
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(within(dialog).getByRole("button", { name: "取消认领" }))

    await waitFor(() => expect(released).toBe(true))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("已取消认领", { description: "Mine Buyer 已移出「我的客户」" }))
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
    // 认领中只留转圈，不再把「认领中…」这类长文案塞进操作列；名字走 aria-label。
    expect(await screen.findByRole("button", { name: "认领中" })).toHaveProperty("disabled", true)

    resolveClaim?.(json({ ok: true, lead: target }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("认领成功", { description: "Pending Buyer 已加入「我的客户」" }))
  })

  it("keeps the assign entry in its own always-visible column for an admin", async () => {
    setSession({
      userId: "admin-1", email: "admin@aivoya.test", displayName: "Admin",
      role: "admin", functions: [],
    })
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => String(input).startsWith("/api/v1/leads/page?")
      ? json(pageResponse([persistedManualLead({ company: { name: "Assign Column Buyer", country: "Germany" } })]))
      : json({ ok: true, members: [] }))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await screen.findByText("Assign Column Buyer")
    // 「分配」是一列，图标常驻——不再是悬停才浮出来的隐藏动作。
    expect(screen.getByRole("columnheader", { name: "分配" })).toBeTruthy()
    const assign = screen.getByRole("button", { name: "分配销售" })
    expect(assign.closest("td")?.className).not.toContain("opacity-0")
    expect(assign.closest("div")?.className ?? "").not.toContain("group-hover:opacity-100")
    fireEvent.click(assign)
    expect(await screen.findByRole("dialog")).toBeTruthy()
  })

  it("reports feedback when mount loading fails", async () => {
    vi.stubGlobal("fetch", async () => json({
      ok: false,
      error: { message: "线索服务暂时不可用" },
    }))

    render(<MemoryRouter><Leads /></MemoryRouter>)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("真实数据客户加载失败", {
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

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("该客户已被认领"))
    expect(await screen.findByRole("button", { name: "已被其他成员认领" })).toBeTruthy()
    expect(screen.getByText("已认领")).toBeTruthy()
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

/** 三种认领状态各一行，用来验证状态列与双向切换。 */
function threeClaimStateLeads() {
  return [
    persistedManualLead({ id: "claim-available", company: { name: "Available Buyer", country: "Germany" }, claimState: "AVAILABLE" }),
    persistedManualLead({ id: "claim-mine", company: { name: "Mine Buyer", country: "Germany" }, claimState: "ALREADY_IN_MY_LEADS" }),
    persistedManualLead({ id: "claim-other", company: { name: "Other Buyer", country: "Germany" }, claimState: "CLAIMED_BY_OTHER" }),
  ]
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
