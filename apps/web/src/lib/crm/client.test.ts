import { describe, expect, it, vi } from "vitest"

import {
  assignLeadOwner,
  createQuoteTask,
  createWorkspaceMember,
  getCustomer360,
  listWorkspaceMembers,
  rescoreLead,
} from "./client"

describe("CRM-lite client", () => {
  it("uses encoded CRM routes and forwards idempotency keys", async () => {
    const calls: Array<{ url: string; method: string; key: string | null }> = []
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        key: new Headers(init?.headers).get("Idempotency-Key"),
      })
      return json({ ok: true })
    })
    const config = { apiBaseUrl: "https://api.example/", fetch }

    await getCustomer360("lead/one", config)
    await listWorkspaceMembers(config)
    await createWorkspaceMember({ email: "owner@example.com", displayName: "Owner", role: "member" }, config)
    await createQuoteTask({
      leadId: "lead/one",
      requestedProducts: ["Widget"],
      idempotencyKey: "quote-1",
    }, config)
    await assignLeadOwner({
      leadId: "lead/one",
      ownerMemberId: "member-1",
      idempotencyKey: "owner-1",
    }, config)
    await rescoreLead({ leadId: "lead/one", idempotencyKey: "score-1" }, config)

    expect(calls).toEqual([
      { url: "https://api.example/api/v1/leads/lead%2Fone/customer-360", method: "GET", key: null },
      { url: "https://api.example/api/v1/workspace-members", method: "GET", key: null },
      { url: "https://api.example/api/v1/workspace-members", method: "POST", key: null },
      { url: "https://api.example/api/v1/leads/lead%2Fone/quote-tasks", method: "POST", key: "quote-1" },
      { url: "https://api.example/api/v1/leads/lead%2Fone/owner", method: "PUT", key: "owner-1" },
      { url: "https://api.example/api/v1/leads/lead%2Fone/rescore", method: "POST", key: "score-1" },
    ])
  })

  it("returns a safe connection error when fetch fails", async () => {
    const result = await getCustomer360("lead-1", {
      fetch: vi.fn(async () => { throw new Error("socket secret") }),
    })
    expect(result).toEqual({
      ok: false,
      error: { message: "无法连接客户管理服务，请确认服务正在运行后重试。" },
    })
  })
})

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}
