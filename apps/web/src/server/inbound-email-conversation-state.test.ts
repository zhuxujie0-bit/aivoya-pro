import { describe, expect, it } from "vitest"

import {
  applyConversationUserStates,
  createPrismaInboundEmailRepository,
  type LiveConversationRecord,
} from "./inbound-email-prisma-repository"

describe("conversation user state", () => {
  it("keeps A/B stars independent and projects read/archive booleans into DTO records", () => {
    const conversations = [conversation("conversation-b", "2026-09-03T10:00:00.000Z"), conversation("conversation-a", "2026-09-03T09:00:00.000Z")]
    const projected = applyConversationUserStates(
      conversations,
      { tenantId: "tenant-a", userId: "user-a", role: "sales" },
      [
        {
          tenantId: "tenant-a",
          conversationId: "conversation-a",
          userId: "user-a",
          starred: true,
          readAt: new Date("2026-09-03T08:00:00.000Z"),
          archivedAt: null,
        },
        {
          tenantId: "tenant-a",
          conversationId: "conversation-b",
          userId: "other-user",
          starred: true,
          readAt: null,
          archivedAt: new Date("2026-09-03T08:00:00.000Z"),
        },
      ],
    )

    expect(projected.map(({ id, starred, read, archived }) => ({ id, starred, read, archived }))).toEqual([
      { id: "conversation-a", starred: true, read: true, archived: false },
      { id: "conversation-b", starred: false, read: false, archived: false },
    ])
  })

  it("does not apply another tenant's state even when IDs are supplied", () => {
    const [projected] = applyConversationUserStates(
      [conversation("conversation-a", "2026-09-03T09:00:00.000Z")],
      { tenantId: "tenant-b", userId: "user-a", role: "admin" },
      [{
        tenantId: "tenant-a",
        conversationId: "conversation-a",
        userId: "user-a",
        starred: true,
        readAt: new Date(),
        archivedAt: new Date(),
      }],
    )

    expect(projected).toMatchObject({ starred: false, read: false, archived: false })
  })

  it("rejects a cross-tenant state mutation before upsert", async () => {
    let upserted = false
    const transaction = {
      conversation: {
        async findFirst(input: { where: { tenantId: string; id: string } }) {
          return input.where.tenantId === "tenant-a" && input.where.id === "conversation-a"
            ? { id: "conversation-a" }
            : null
        },
      },
      conversationUserState: {
        async upsert() {
          upserted = true
          return { starred: true, readAt: null, archivedAt: null }
        },
      },
    }
    const client = {
      async $transaction<T>(run: (tx: typeof transaction) => Promise<T>) {
        return run(transaction)
      },
    }
    const repository = createPrismaInboundEmailRepository(client as never)

    const result = await repository.updateConversationUserState(
      { tenantId: "tenant-b", userId: "user-a", role: "admin" },
      "conversation-a",
      { starred: true },
    )

    expect(result).toBeNull()
    expect(upserted).toBe(false)
  })
})

function conversation(id: string, lastMessageAt: string): LiveConversationRecord {
  return {
    id,
    externalThreadId: id,
    channel: "email",
    status: "open",
    channelAccountId: "account-a",
    ownerUserId: "user-a",
    canReply: true,
    subject: "Catalog",
    customerName: "Buyer",
    customerHandle: "buyer@example.com",
    intent: "要资料",
    language: "English",
    preview: "Please send it.",
    unread: 1,
    confidence: 0.9,
    lastMessageAt,
    messages: [],
  }
}
