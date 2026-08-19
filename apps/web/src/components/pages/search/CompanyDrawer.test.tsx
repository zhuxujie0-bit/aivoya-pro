// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"

import type { Customer } from "@/data/mock"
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
