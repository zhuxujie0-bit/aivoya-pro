import type { PrismaClient } from "@prisma/client"
import { describe, expect, it, vi } from "vitest"

import { createPrismaInboundEmailRepository } from "./inbound-email-prisma-repository"

describe("non-email Unibox identity projection", () => {
  it.each(["linkedin", "whatsapp"] as const)(
    "returns the linked lead and prefers its CRM identity for %s",
    async (channel) => {
      const customerHandle = channel === "linkedin" ? "linkedin.com/in/buyer" : "+447700900123"
      const client = {
        conversation: {
          findMany: vi.fn(async ({ where }: { where: { channel: unknown } }) => (
            where.channel === "email" ? [] : [{
              id: `conversation-${channel}`,
              externalThreadId: `thread-${channel}`,
              channel,
              status: "open",
              channelAccountId: "account-linkedin",
              ownerUserId: "sales-a",
              subject: "LinkedIn conversation",
              customerName: "待补全联系人",
              customerCompany: "Stale Company",
              customerHandle,
              intent: "一般沟通",
              language: "English",
              preview: "Please send details.",
              classificationConfidence: 0.8,
              salesCategoryConfidence: 0.9,
              leadId: "lead-1",
              aiNote: "",
              aiDraft: null,
              lastMessageAt: new Date("2026-09-03T08:00:00.000Z"),
            }]
          )),
        },
        message: { findMany: vi.fn(async () => []) },
        attachment: { findMany: vi.fn(async () => []) },
        contact: {
          findMany: vi.fn(async () => []),
          findFirst: vi.fn(async () => ({ fullName: "CRM Buyer", title: "Procurement" })),
        },
        lead: {
          findFirst: vi.fn(async () => ({
            id: "lead-1",
            companyId: "company-1",
            contactId: "contact-1",
            stage: "qualified",
            scores: {},
          })),
        },
        company: {
          findFirst: vi.fn(async () => ({ name: "CRM Company", country: "DE", city: "Stuttgart" })),
        },
      } as unknown as PrismaClient

      const conversations = await createPrismaInboundEmailRepository(client)
        .listLiveConversations("tenant-a")

      expect(conversations).toEqual([expect.objectContaining({
        id: `conversation-${channel}`,
        channel,
        leadId: "lead-1",
        customerName: "CRM Buyer",
        customerCompany: "CRM Company",
        customerHandle,
      })])
    },
  )
})
