import { describe, expect, it } from "vitest"
import type { PrismaClient } from "@prisma/client"

import { createPrismaInboundEmailRepository } from "./inbound-email-prisma-repository"
import type { RequestActor } from "./request-actor"

// Verifies the ownership filter applied to email conversations: members only see
// conversations they own, conversations of leads visible to them (created by them
// OR assigned to one of their workspace-member rows), or conversations spawned by
// campaigns they created. Admin/system actors stay unrestricted. Uses a capturing
// fake PrismaClient so the WHERE shape is asserted without a database.

interface Captured {
  conversationWhere: unknown[]
  groupByWhere: unknown[]
}

function fakeClient(captured: Captured): PrismaClient {
  return {
    conversation: {
      findMany: async (args: { where: unknown }) => {
        captured.conversationWhere.push(args.where)
        return []
      },
      groupBy: async (args: { where: unknown }) => {
        captured.groupByWhere.push(args.where)
        return []
      },
    },
    workspaceMember: {
      findMany: async () => [{ id: "member-li" }],
    },
    lead: {
      findMany: async () => [{ id: "lead-mine" }],
    },
    campaign: {
      findMany: async () => [{ id: "campaign-mine" }],
    },
  } as unknown as PrismaClient
}

const memberActor: RequestActor = { tenantId: "default", userId: "user-li", role: "sales" }
const adminActor: RequestActor = { tenantId: "default", userId: "user-admin", role: "admin" }

function scopeOf(where: unknown): unknown {
  const and = (where as { AND?: unknown[] }).AND
  expect(Array.isArray(and)).toBe(true)
  return (and as unknown[])[1]
}

describe("email conversation ownership scoping", () => {
  it("members get an OR filter over ownerUserId / visible leads / own campaigns", async () => {
    const captured: Captured = { conversationWhere: [], groupByWhere: [] }
    const repository = createPrismaInboundEmailRepository(fakeClient(captured))
    await repository.listLiveConversations(memberActor, "customer_buyer")

    expect(captured.conversationWhere).toHaveLength(1)
    expect(scopeOf(captured.conversationWhere[0])).toEqual({
      OR: [
        { ownerUserId: "user-li" },
        { leadId: { in: ["lead-mine"] } },
        { campaignId: { in: ["campaign-mine"] } },
      ],
    })
  })

  it("admin actors and system (string-tenant) callers stay unrestricted", async () => {
    const captured: Captured = { conversationWhere: [], groupByWhere: [] }
    const repository = createPrismaInboundEmailRepository(fakeClient(captured))
    await repository.listLiveConversations(adminActor, "customer_buyer")
    await repository.listLiveConversations("default", "customer_buyer")

    expect(captured.conversationWhere).toHaveLength(2)
    expect(scopeOf(captured.conversationWhere[0])).toEqual({})
    expect(scopeOf(captured.conversationWhere[1])).toEqual({})
  })

  it("countLiveConversations applies the same member scope", async () => {
    const captured: Captured = { conversationWhere: [], groupByWhere: [] }
    const repository = createPrismaInboundEmailRepository(fakeClient(captured))
    await repository.countLiveConversations(memberActor)

    expect(captured.groupByWhere).toHaveLength(1)
    const and = (captured.groupByWhere[0] as { AND: unknown[] }).AND
    expect(and[1]).toEqual({
      OR: [
        { ownerUserId: "user-li" },
        { leadId: { in: ["lead-mine"] } },
        { campaignId: { in: ["campaign-mine"] } },
      ],
    })
  })
})
