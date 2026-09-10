// @vitest-environment jsdom
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import userEvent from "@testing-library/user-event"

import type { Customer } from "@/data/mock"
import type { CompanyTradeDetailEnvelopeDto } from "@/lib/search-leads/client"
import type { ResultProfile } from "./data"
import { CompanyDrawer } from "./CompanyDrawer"
import { ResultList } from './ResultList'
import { task3DisplayResultsToProfiles, task3DisplayResultsToDossiers, task3SearchResultToDisplayResult } from './task3-real-data-workflow'
import { toast } from "sonner"

vi.mock("framer-motion", async () => {
  const React = await import("react")
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ["initial", "animate", "exit", "transition", "whileInView", "viewport", "layout", "custom", "variants"]) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { motion: Motion, useInView: () => false }
})

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

afterEach(() => {
  cleanup()
  localStorage.removeItem('aivoya_locale')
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

function LocaleControl() {
  const { setLocale } = useLanguage()
  return <button data-testid="locale-en" onClick={() => setLocale('en')}>English</button>
}

it('translates drawer country and stage labels while preserving the company name', () => {
  render(<MemoryRouter><LanguageProvider><LocaleControl /><CompanyDrawer customer={{ ...customer, company: '客户原名' }} open onOpenChange={() => undefined} profiles={{ [customer.id]: profile }} /></LanguageProvider></MemoryRouter>)
  expect(screen.getByText('US · 美国')).toBeTruthy()
  fireEvent.click(screen.getByTestId('locale-en'))
  expect(screen.getByText('US · United States')).toBeTruthy()
  expect(screen.getByText('Stage: New')).toBeTruthy()
  expect(screen.getByRole('heading', { name: /客户原名/ })).toBeTruthy()
})

it('uses the completion locale for contact acquisition while preserving returned contact text', async () => {
  vi.clearAllMocks()
  const pending = Promise.withResolvers<{ contacts: Array<{ id: string; fullName: string; title: string; email: string; verificationStatus: 'verified' }>; totalContacts: number }>()
  const loadContacts = vi.fn().mockResolvedValue({ contacts: [], totalContacts: 0 })
  const refreshContacts = vi.fn().mockReturnValue(pending.promise)
  render(<MemoryRouter><LanguageProvider><LocaleControl /><CompanyDrawer customer={customer} open onOpenChange={() => undefined} profiles={{ [customer.id]: { ...profile, leadId: 'lead-current-locale', contacts: [] } }} loadContacts={loadContacts} onRefreshContacts={refreshContacts} /></LanguageProvider></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: '获取联系人数据（消耗配额）' }))
  fireEvent.click(screen.getByTestId('locale-en'))
  await act(async () => pending.resolve({ contacts: [{ id: 'source-contact', fullName: '采购联系人原名', title: '采购原文', email: 'buyer@example.com', verificationStatus: 'verified' }], totalContacts: 1 }))
  expect(toast.success).toHaveBeenCalledWith('Contact data updated')
  expect(screen.getByText('采购联系人原名')).toBeTruthy()
  expect(loadContacts).toHaveBeenCalledOnce()
  expect(refreshContacts).toHaveBeenCalledExactlyOnceWith('lead-current-locale')
  // A supplied profile with the same text as the app's fallback remains source text.
  expect(screen.getByText('先补全联系人再触达')).toBeTruthy()
})

it('switches producer-owned list and drawer text while preserving explicit source profile fields', () => {
  const row = {
    ...task3SearchResultToDisplayResult({ id: customer.id, company: { name: customer.company }, contact: { fullName: 'Morgan Chen', title: '用户职位' } }),
    companyOverview: '用户公司介绍', fitSummary: '用户匹配说明', outreachAngle: '', buyingLikelihood: '用户级别', evidenceSummary: ['等待生成触达文案'], drafts: { email: '', linkedin: '', whatsapp: '' },
  }
  const profiles = task3DisplayResultsToProfiles([row])
  render(<MemoryRouter><LanguageProvider><LocaleControl /><ResultList results={[customer]} profiles={profiles} onDetail={() => undefined} /><CompanyDrawer customer={customer} open profiles={profiles} onOpenChange={() => undefined} /></LanguageProvider></MemoryRouter>)
  expect(screen.getAllByText('公司匹配：用户匹配说明')).toHaveLength(2)
  fireEvent.click(screen.getByTestId('locale-en'))
  expect(screen.getAllByText('Company match: 用户匹配说明')).toHaveLength(2)
  expect(screen.getByText('Contact: Morgan Chen · 用户职位')).toBeTruthy()
  expect(screen.getByText('Purchase likelihood: 用户级别')).toBeTruthy()
  expect(screen.getByText('Outreach draft pending')).toBeTruthy()
  expect(screen.getByText('等待生成触达文案')).toBeTruthy()
  expect(screen.getByText('用户公司介绍 用户匹配说明')).toBeTruthy()
  expect(screen.getByText('Complete the contact details before outreach')).toBeTruthy()
})

it('resolves both clipboard notice and local label after an in-flight locale change', async () => {
  vi.clearAllMocks()
  const row = task3SearchResultToDisplayResult({ id: customer.id, company: { name: customer.company }, contact: { fullName: customer.contact.name } })
  const dossiers = task3DisplayResultsToDossiers([row])
  const pending = Promise.withResolvers<void>()
  const writeText = vi.fn().mockReturnValue(pending.promise)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  render(<MemoryRouter><LanguageProvider><LocaleControl /><CompanyDrawer customer={customer} profiles={{ [customer.id]: profile }} dossiers={dossiers} open onOpenChange={() => undefined} /></LanguageProvider></MemoryRouter>)
  fireEvent.click(screen.getAllByRole('button', { name: '复制' })[0])
  fireEvent.click(screen.getByTestId('locale-en'))
  await act(async () => pending.resolve())
  expect(toast.success).toHaveBeenCalledWith('Full intelligence package copied')
  expect(writeText).toHaveBeenCalledExactlyOnceWith(dossiers[customer.id].exportMarkdown)
})

it('populates the enabled drawer from saved API fields and automatically requests missing intelligence', async () => {
  const record = { id: 'lead-report-drawer', company: { name: customer.company, website: 'https://acmehvacsupply.example', description: 'Saved company description 原文', employees: 120, revenue: '$25M' }, contacts: [{ id: 'contact-report', fullName: 'Contact 原名', title: 'Purchasing Director', email: 'buyer@acmehvacsupply.example', phone: '+1 212 555 0123', linkedinUrl: 'https://www.linkedin.com/in/saved-buyer', verificationStatus: 'unknown' }], verification: { phone: 'unknown', email: 'unknown', reverseEvidence: 'unknown' } }
  const fetch = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ ok: true, result: record, report: null })))
  vi.stubGlobal('fetch', fetch)
  const loadTradeDetail = vi.fn()
  const onEnrichSocials = vi.fn()
  render(<MemoryRouter><LanguageProvider><LocaleControl /><CompanyDrawer enableBuyerReport customer={customer} open onOpenChange={() => undefined} profiles={{ [customer.id]: { ...profile, leadId: record.id } }} loadTradeDetail={loadTradeDetail} onEnrichSocials={onEnrichSocials} /></LanguageProvider></MemoryRouter>)
  expect(await screen.findByText('Saved company description 原文')).toBeTruthy()
  expect(screen.getByText('Contact 原名')).toBeTruthy()
  expect(screen.getByText('buyer@acmehvacsupply.example')).toBeTruthy()
  expect(screen.getByText('+1 212 555 0123')).toBeTruthy()
  expect(screen.getByRole('link', { name: /Contact 原名/ }).getAttribute('href')).toBe('https://www.linkedin.com/in/saved-buyer')
  fireEvent.click(screen.getByTestId('locale-en'))
  expect(screen.getByRole('button', { name: 'Generate buyer report' })).toBeTruthy()
  expect(screen.getByText('Saved company description 原文')).toBeTruthy()
  expect(loadTradeDetail).not.toHaveBeenCalled()
  expect(onEnrichSocials).not.toHaveBeenCalled()
  await waitFor(() => expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/buyer-report'))).toHaveLength(2))
  const generation = fetch.mock.calls.find(([, init]) => init?.method === 'POST')
  expect(JSON.parse(String(generation?.[1]?.body))).toEqual({ onlyIfMissing: true })
})
