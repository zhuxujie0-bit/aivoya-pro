import { describe, expect, it, vi } from "vitest"

import { handleAutonomousReplyRunsRequest } from "./autonomous-reply-runs-api"

const createdAt = new Date("2026-09-06T01:00:00.000Z")

function row(tenantId: string, id: string) {
  return {
    id,
    tenantId,
    conversationId: "conversation-1",
    messageUid: id,
    leadId: null,
    status: "held",
    reason: "key-node:pricing(报价/价格)",
    inboundVerdict: "hold",
    inboundReason: "key-node:pricing(报价/价格)",
    sendPreflightOk: null,
    sendPreflightReason: null,
    draftVerdict: null,
    draftReason: null,
    attachmentDecision: null,
    attachmentReasons: null,
    draftBody: tenantId === "tenant-a" ? "blocked draft" : null,
    draftLanguage: null,
    draftChars: null,
    draftMs: null,
    totalMs: 2,
    createdAt,
  }
}

function request(url: string): Request {
  return new Request(`https://aivoya.test${url}`, { method: "GET" })
}

describe("autonomous reply runs API", () => {
  it("filters by the resolved tenant and returns the draft fields", async () => {
    const findMany = vi.fn(async (args: { where: { tenantId: string }; take: number }) => {
      expect(args.where.tenantId).toBe("tenant-a")
      return [row("tenant-a", "run-a")]
    })
    const response = await handleAutonomousReplyRunsRequest(request("/api/v1/inbox/autonomous-reply-runs?conversationId=conversation-1"), {
      prisma: { autonomousReplyRun: { findMany } } as never,
      actorResolver: { resolve: async () => ({ tenantId: "tenant-a", userId: "user-a", role: "sales" }) },
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, runs: [{ id: "run-a", tenantId: "tenant-a", draftBody: "blocked draft" }] })
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: "tenant-a", conversationId: "conversation-1" },
      take: 50,
    }))
  })

  it("does not return another tenant's rows and clamps limit to 200", async () => {
    const findMany = vi.fn(async (args: { where: { tenantId: string }; take: number }) => {
      expect(args.where.tenantId).toBe("tenant-a")
      expect(args.take).toBe(200)
      return args.where.tenantId === "tenant-a" ? [row("tenant-a", "run-a")] : [row("tenant-b", "run-b")]
    })
    const response = await handleAutonomousReplyRunsRequest(request("/api/v1/inbox/autonomous-reply-runs?limit=999"), {
      prisma: { autonomousReplyRun: { findMany } } as never,
      actorResolver: { resolve: async () => ({ tenantId: "tenant-a", userId: "user-a", role: "sales" }) },
    })

    expect(await response.json()).toMatchObject({ ok: true, runs: [{ tenantId: "tenant-a" }] })
    expect(findMany).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: "tenant-b" }) }))
  })
})
