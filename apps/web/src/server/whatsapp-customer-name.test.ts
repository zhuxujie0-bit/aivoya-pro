import type { PrismaClient } from "@prisma/client"
import { describe, expect, it, vi } from "vitest"

import { createPrismaWhatsAppRepository } from "./whatsapp-prisma-repository"

describe("WhatsApp conversation identity updates", () => {
  it("omits customerName from an upsert update when the later sender name is blank", async () => {
    const upsert = vi.fn(async (input: unknown) => {
      void input
      return { id: "conversation-1" }
    })
    const client = {
      whatsAppAccount: {
        findUnique: vi.fn(async () => ({
          id: "account-1",
          tenantId: "tenant-a",
          ownerUserId: "sales-a",
          phoneNumber: "+15550000000",
        })),
      },
      conversation: { upsert },
      message: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: "message-1" })),
      },
    } as unknown as PrismaClient
    const repository = createPrismaWhatsAppRepository(client)

    await repository.persistInboundMessage({
      accountId: "account-1",
      externalChatId: "15551234567@c.us",
      providerMessageId: "provider-message-1",
      senderHandle: "+15551234567",
      senderName: "   ",
      text: "Follow-up without a sender name",
      occurredAt: new Date("2026-09-03T08:00:00.000Z"),
    })

    const input = upsert.mock.calls[0]?.[0] as { create?: unknown; update?: unknown } | undefined
    expect(input?.create).toMatchObject({ customerName: "" })
    expect(input?.update).not.toHaveProperty("customerName")
  })
})
