import { describe, expect, it, vi } from "vitest"

import {
  CrmRepositoryError,
  handleCrmApiRequest,
  isCrmApiPath,
  type CrmActionRepository,
  type Customer360Dto,
} from "./crm-api"

const tenantId = "tenant-api"

describe("CRM-lite API", () => {
  it("matches only CRM-lite paths", () => {
    expect(isCrmApiPath("/api/v1/workspace-members")).toBe(true)
    expect(isCrmApiPath("/api/v1/leads/lead-1/customer-360")).toBe(true)
    expect(isCrmApiPath("/api/v1/leads/lead-1/quote-tasks")).toBe(true)
    expect(isCrmApiPath("/api/v1/leads/lead-1/owner")).toBe(true)
    expect(isCrmApiPath("/api/v1/leads/lead-1/rescore")).toBe(true)
    expect(isCrmApiPath("/api/v1/leads")).toBe(false)
    expect(isCrmApiPath("/api/v1/leads/lead-1/verify")).toBe(false)
  })

  it("returns the tenant-scoped customer 360 DTO without internal fields", async () => {
    const customer360 = vi.fn(async () => customer360Fixture())
    const response = await handleCrmApiRequest(
      request("/api/v1/leads/lead-1/customer-360"),
      context({ customer360 }),
    )

    expect(response.status).toBe(200)
    expect(customer360).toHaveBeenCalledWith(tenantId, "lead-1")
    const body = await response.json() as { customer360: Customer360Dto }
    expect(body.customer360.lead.id).toBe("lead-1")
    expect(JSON.stringify(body)).not.toContain("encryptedSecret")
    expect(JSON.stringify(body)).not.toContain("storagePath")
  })

  it("normalizes and validates workspace-member creation", async () => {
    const createWorkspaceMember = vi.fn(async (input) => ({
      id: "member-1",
      email: input.email,
      displayName: input.displayName,
      role: input.role,
      status: "active" as const,
      createdAt: "2026-07-31T02:00:00.000Z",
    }))
    const response = await handleCrmApiRequest(
      request("/api/v1/workspace-members", {
        method: "POST",
        json: { email: "  OWNER@Example.COM ", displayName: " Owner ", role: "admin" },
      }),
      context({ createWorkspaceMember }),
    )

    expect(response.status).toBe(201)
    expect(createWorkspaceMember).toHaveBeenCalledWith({
      tenantId,
      email: "owner@example.com",
      displayName: "Owner",
      role: "admin",
      userId: null,
    })
  })

  it("rejects malformed member, quote, owner, and rescore requests before persistence", async () => {
    const repository = repositoryStub()
    for (const apiRequest of [
      request("/api/v1/workspace-members", { method: "POST", json: { email: "bad" } }),
      request("/api/v1/workspace-members", {
        method: "POST",
        json: { email: "owner@example.com", displayName: "Owner", role: "superadmin" },
      }),
      request("/api/v1/leads/lead-1/quote-tasks", {
        method: "POST",
        headers: { "Idempotency-Key": "quote-1" },
        json: { requestedProducts: [] },
      }),
      request("/api/v1/leads/lead-1/owner", {
        method: "PUT",
        headers: { "Idempotency-Key": "owner-1" },
        json: { ownerMemberId: "" },
      }),
      request("/api/v1/leads/lead-1/rescore", { method: "POST" }),
    ]) {
      const response = await handleCrmApiRequest(apiRequest, context(repository))
      expect(response.status).toBe(400)
      expect((await response.json()).error.code).toBe("invalid_request")
    }
    expect(repository.createWorkspaceMember).not.toHaveBeenCalled()
    expect(repository.createQuoteTask).not.toHaveBeenCalled()
    expect(repository.assignOwner).not.toHaveBeenCalled()
    expect(repository.rescore).not.toHaveBeenCalled()
  })

  it("deduplicates bounded quote products and passes an idempotency key", async () => {
    const createQuoteTask = vi.fn(async (input) => ({
      id: "quote-1",
      leadId: input.leadId,
      ownerMemberId: input.ownerMemberId,
      sourceConversationId: input.sourceConversationId,
      status: "open" as const,
      dueAt: input.dueAt?.toISOString() ?? null,
      requestedProducts: input.requestedProducts,
      notes: input.notes,
      createdAt: "2026-07-31T02:00:00.000Z",
      updatedAt: "2026-07-31T02:00:00.000Z",
    }))
    const response = await handleCrmApiRequest(
      request("/api/v1/leads/lead-1/quote-tasks", {
        method: "POST",
        headers: { "Idempotency-Key": "quote-key-1" },
        json: {
          ownerMemberId: "member-1",
          sourceConversationId: "conversation-1",
          requestedProducts: [" Widget A ", "widget a", "Widget B"],
          dueAt: "2026-08-05T10:00:00.000Z",
          notes: " Send specification ",
        },
      }),
      context({ createQuoteTask }),
    )

    expect(response.status).toBe(201)
    expect(createQuoteTask).toHaveBeenCalledWith({
      tenantId,
      leadId: "lead-1",
      ownerMemberId: "member-1",
      sourceConversationId: "conversation-1",
      requestedProducts: ["Widget A", "Widget B"],
      dueAt: new Date("2026-08-05T10:00:00.000Z"),
      notes: "Send specification",
      idempotencyKey: "quote-key-1",
    })
  })

  it("guards the workspace-member roster: non-admin actors get 403", async () => {
    const repository = repositoryStub()
    for (const apiRequest of [
      request("/api/v1/workspace-members"),
      request("/api/v1/workspace-members", {
        method: "POST",
        json: { email: "owner@example.com", displayName: "Owner", role: "member" },
      }),
    ]) {
      const response = await handleCrmApiRequest(apiRequest, { ...context(), repository, actorRole: "sales" })
      expect(response.status).toBe(403)
    }
    expect(repository.listWorkspaceMembers).not.toHaveBeenCalled()
    expect(repository.createWorkspaceMember).not.toHaveBeenCalled()
  })

  it("rejects an ambiguous date-only quote deadline", async () => {
    const createQuoteTask = vi.fn()
    const response = await handleCrmApiRequest(
      request("/api/v1/leads/lead-1/quote-tasks", {
        method: "POST",
        headers: { "Idempotency-Key": "quote-date-1" },
        json: {
          requestedProducts: ["Widget"],
          dueAt: "2026-08-05",
        },
      }),
      context({ createQuoteTask }),
    )

    expect(response.status).toBe(400)
    expect(createQuoteTask).not.toHaveBeenCalled()
  })

  it("rejects RFC3339-shaped deadlines with invalid calendar or clock components", async () => {
    for (const dueAt of [
      "2026-02-30T10:00:00.000Z",
      "2026-08-05T24:00:00.000Z",
      "2026-13-05T10:00:00+08:00",
      "2026-08-05T10:60:00-05:00",
    ]) {
      const createQuoteTask = vi.fn()
      const response = await handleCrmApiRequest(
        request("/api/v1/leads/lead-1/quote-tasks", {
          method: "POST",
          headers: { "Idempotency-Key": `invalid-${dueAt.length}` },
          json: { requestedProducts: ["Widget"], dueAt },
        }),
        context({ createQuoteTask }),
      )

      expect(response.status).toBe(400)
      expect(createQuoteTask).not.toHaveBeenCalled()
    }
  })

  it("rejects more than 20 raw requested products before deduplication", async () => {
    const createQuoteTask = vi.fn()
    const response = await handleCrmApiRequest(
      request("/api/v1/leads/lead-1/quote-tasks", {
        method: "POST",
        headers: { "Idempotency-Key": "quote-products-raw-cap" },
        json: { requestedProducts: Array.from({ length: 21 }, () => "Widget") },
      }),
      context({ createQuoteTask }),
    )

    expect(response.status).toBe(400)
    expect(createQuoteTask).not.toHaveBeenCalled()
  })

  it("maps scoped repository failures to stable safe errors", async () => {
    const customer360 = vi.fn(async () => {
      throw new CrmRepositoryError("not_found", "database table Lead tenant=secret")
    })
    const response = await handleCrmApiRequest(
      request("/api/v1/leads/missing/customer-360"),
      context({ customer360 }),
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      ok: false,
      error: { code: "lead_not_found", message: "未找到该客户线索。" },
    })
  })
})

function request(
  path: string,
  input: { method?: string; headers?: HeadersInit; json?: unknown } = {},
) {
  return new Request(`https://aivoya.test${path}`, {
    method: input.method ?? "GET",
    headers: {
      ...(input.json === undefined ? {} : { "Content-Type": "application/json" }),
      ...input.headers,
    },
    body: input.json === undefined ? undefined : JSON.stringify(input.json),
  })
}

function context(overrides: Partial<CrmActionRepository> = {}) {
  return {
    tenantId,
    actorMemberId: "actor-1",
    actorRole: "admin" as const,
    repository: repositoryStub(overrides),
  }
}

function repositoryStub(overrides: Partial<CrmActionRepository> = {}): CrmActionRepository {
  return {
    customer360: vi.fn(async () => customer360Fixture()),
    listWorkspaceMembers: vi.fn(async () => []),
    createWorkspaceMember: vi.fn(),
    createQuoteTask: vi.fn(),
    assignOwner: vi.fn(),
    rescore: vi.fn(),
    ...overrides,
  }
}

function customer360Fixture(): Customer360Dto {
  return {
    dataWindow: {
      limits: { conversations: 50, messages: 500, attachments: 500 },
      truncated: { conversations: false, messages: false, attachments: false },
    },
    lead: {
      id: "lead-1",
      stage: "qualified",
      verificationStatus: "verified",
      owner: null,
      currentScore: {
        credibility: 80,
        maturity: 70,
        priority: 74,
        conversionProbability: null,
        conversionState: "uncalibrated",
        updatedAt: "2026-07-31T01:00:00.000Z",
      },
    },
    company: {
      id: "company-1",
      name: "Example",
      domain: "example.com",
      website: null,
      phone: null,
      address: null,
      country: null,
      state: null,
      city: null,
      verificationStatus: "verified",
    },
    contact: null,
    scoreHistory: [],
    semanticAnalyses: [],
    conversations: [],
    quoteTasks: [],
    assignmentHistory: [],
    stageHistory: [],
    verificationHistory: [],
    touches: [],
  }
}
