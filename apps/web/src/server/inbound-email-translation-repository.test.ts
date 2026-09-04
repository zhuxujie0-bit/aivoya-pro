import { describe, expect, it, vi } from "vitest"

import { createPrismaInboundEmailRepository } from "./inbound-email-prisma-repository"

describe("message translation repository", () => {
  it("does not read a message when the actor tenant cannot see its conversation", async () => {
    const messageRead = vi.fn()
    const client = {
      conversation: {
        async findFirst(input: { where: { tenantId: string; id: string } }) {
          expect(input.where).toMatchObject({ tenantId: "tenant-b", id: "conversation-a" })
          return null
        },
      },
      message: { findFirst: messageRead },
    }
    const repository = createPrismaInboundEmailRepository(client as never)

    const result = await repository.findMessageForTranslation(
      { tenantId: "tenant-b", userId: "admin-b", role: "admin" },
      "conversation-a",
      "message-a",
    )

    expect(result).toBeNull()
    expect(messageRead).not.toHaveBeenCalled()
  })

  it("persists a translation only while the tenant, conversation, message, and original text still match", async () => {
    const translatedAt = new Date("2026-09-03T09:00:00.000Z")
    const updateMany = vi.fn(async () => ({ count: 1 }))
    const stored = {
      id: "message-a",
      originalText: "Hello",
      translatedText: "你好",
      translatedLanguage: "zh-CN",
      translationSourceHash: "source-hash",
      translatedAt,
    }
    const transaction = {
      conversation: { async findFirst() { return { id: "conversation-a" } } },
      message: { updateMany, async findFirst() { return stored } },
    }
    const client = {
      async $transaction<T>(run: (tx: typeof transaction) => Promise<T>) { return run(transaction) },
    }
    const repository = createPrismaInboundEmailRepository(client as never)

    const result = await repository.saveMessageTranslation({
      actor: { tenantId: "tenant-a", userId: "admin-a", role: "admin" },
      conversationId: "conversation-a",
      messageId: "message-a",
      originalText: "Hello",
      translatedText: "你好",
      translatedLanguage: "zh-CN",
      translationSourceHash: "source-hash",
      translatedAt,
    })

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        tenantId: "tenant-a",
        conversationId: "conversation-a",
        id: "message-a",
        originalText: "Hello",
      },
    }))
    expect(result).toEqual(stored)
  })
})
