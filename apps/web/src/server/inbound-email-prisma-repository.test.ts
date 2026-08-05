import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { createPrismaInboundEmailRepository } from "./inbound-email-prisma-repository"
import type { ParsedInboundEmail } from "./inbound-email-message"

describe("Prisma inbound email repository", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-inbound-email-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const client = createClient({ url: databaseUrl })
    const baseline = await readFile("prisma/migrations/20260723063040_init_task4/migration.sql", "utf8")
    const inbound = await readFile("prisma/migrations/20260729090000_inbound_email_unibox/migration.sql", "utf8")
    await client.executeMultiple(`${baseline}\n${inbound}`)
    client.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })

    await prisma.channelAccount.create({
      data: {
        id: "account-1",
        tenantId: "default",
        provider: "alibaba-mail",
        email: "winston@szyqai.com",
        username: "winston@szyqai.com",
        encryptedSecret: "encrypted",
      },
    })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it("deduplicates a mailbox UID and threads header-linked replies", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)
    const root = email({ uid: "41", rfcMessageId: "<root@szyqai.com>", subject: "Aivoya E2E" })
    const first = await repository.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: root,
    })
    const duplicate = await repository.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: root,
    })
    const reply = email({
      uid: "42",
      rfcMessageId: "<reply@szyqai.com>",
      inReplyTo: "<root@szyqai.com>",
      references: ["<root@szyqai.com>"],
      subject: "Re: Aivoya E2E",
    })
    const matched = await repository.findConversationForInbound("default", reply)
    const insertedReply = await repository.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      conversationId: matched?.id,
      message: reply,
    })

    expect(first.inserted).toBe(true)
    expect(duplicate).toEqual({ conversationId: first.conversationId, inserted: false })
    expect(matched?.id).toBe(first.conversationId)
    expect(insertedReply.conversationId).toBe(first.conversationId)
    expect(await prisma.conversation.count()).toBe(1)
    expect(await prisma.message.count()).toBe(2)
  })

  it("round-trips mailbox progress and retry UIDs as strings", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)
    await repository.saveSyncState({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "4294967295",
      highestUid: "4294967294",
      retryUids: ["7", "4294967293"],
      lastSuccessAt: new Date("2026-07-29T09:00:00.000Z"),
      lastError: null,
    })

    await expect(repository.getSyncState("account-1", "INBOX")).resolves.toEqual({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "4294967295",
      highestUid: "4294967294",
      retryUids: ["7", "4294967293"],
      lastSuccessAt: new Date("2026-07-29T09:00:00.000Z"),
      lastError: null,
    })
  })

  it("loads sender evidence and returns a secret-free live conversation with its draft", async () => {
    await prisma.company.create({
      data: {
        id: "company-live",
        tenantId: "default",
        dedupKey: "szyqai",
        name: "SZYQAI",
        normalizedName: "szyqai",
        country: "China",
        city: "Shenzhen",
        sourceIds: [],
      },
    })
    await prisma.contact.create({
      data: {
        id: "contact-live",
        tenantId: "default",
        dedupKey: "postmaster@szyqai.com",
        companyId: "company-live",
        fullName: "Postmaster",
        title: "Administrator",
        email: "postmaster@szyqai.com",
        verificationStatus: "verified",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "lead-live",
        tenantId: "default",
        dedupKey: "lead-live",
        companyId: "company-live",
        contactId: "contact-live",
        stage: "qualified",
        sourceIds: [],
        evidenceIds: ["evidence-live"],
        scores: { credibility: 80, maturity: 70, priority: 90 },
      },
    })
    await prisma.leadEvidence.create({
      data: {
        id: "evidence-live",
        tenantId: "default",
        leadId: "lead-live",
        companyId: "company-live",
        contactId: "contact-live",
        providerId: "knowledge-base",
        sourceId: "catalog",
        claim: "A verified product catalog is available.",
        capturedAt: new Date("2026-07-29T00:00:00.000Z"),
        confidence: 0.9,
        license: "internal",
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)
    const persisted = await repository.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: email({
        uid: "51",
        rfcMessageId: "<live@szyqai.com>",
        subject: "Live evidence request",
        normalizedSubject: "live evidence request",
      }),
    })

    const evidence = await repository.loadEvidenceForSender("default", "postmaster@szyqai.com")
    await repository.saveAiDraft({
      conversationId: persisted.conversationId,
      intent: "要资料",
      confidence: 0.9,
      language: "English",
      aiNote: "Catalog requested.",
      paragraphs: ["I can share the verified catalog."],
      evidence: evidence.evidence,
    })
    const conversations = await repository.listLiveConversations("default")
    const conversation = conversations.find((item) => item.id === persisted.conversationId)

    expect(evidence).toMatchObject({
      contact: { fullName: "Postmaster", email: "postmaster@szyqai.com" },
      company: { name: "SZYQAI", country: "China", city: "Shenzhen" },
      lead: { id: "lead-live", stage: "qualified" },
      evidence: [{ claim: "A verified product catalog is available.", confidence: 0.9 }],
    })
    expect(conversation).toMatchObject({
      id: persisted.conversationId,
      customerHandle: "postmaster@szyqai.com",
      intent: "要资料",
      language: "English",
      draft: { paragraphs: ["I can share the verified catalog."] },
      customer: { company: "SZYQAI", contactName: "Postmaster" },
      messages: [{ direction: "incoming", text: "Please send the catalog." }],
    })
    expect(JSON.stringify(conversations)).not.toContain("encrypted")
  })
  it("hides pending-approval and rejected outreach messages from the live thread", async () => {
    const conversation = await prisma.conversation.create({
      data: {
        id: "conversation-outreach",
        tenantId: "default",
        channel: "linkedin",
        externalThreadId: "outreach:https://www.linkedin.com/in/morgan-chen",
        customerName: "Morgan Chen",
        customerHandle: "https://www.linkedin.com/in/morgan-chen",
        lastMessageAt: new Date("2026-08-03T08:00:00.000Z"),
      },
    })
    const messages = [
      { id: "outreach-pending", status: "pending-approval", originalText: "待审批的邀请文案" },
      { id: "outreach-rejected", status: "rejected", originalText: "已拒绝的邀请文案" },
      { id: "outreach-sent", status: "sent", originalText: "已发送的邀请文案" },
    ]
    for (const message of messages) {
      await prisma.message.create({
        data: {
          id: message.id,
          tenantId: "default",
          conversationId: conversation.id,
          channel: "linkedin",
          direction: "outgoing",
          originalText: message.originalText,
          status: message.status,
          sentAt: new Date("2026-08-03T08:00:00.000Z"),
        },
      })
    }

    const repository = createPrismaInboundEmailRepository(prisma)
    const conversations = await repository.listLiveConversations("default")
    const thread = conversations.find((item) => item.id === conversation.id)

    expect(thread?.messages.map((message) => message.text)).toEqual(["已发送的邀请文案"])
  })
})

function email(overrides: Partial<ParsedInboundEmail> = {}): ParsedInboundEmail {
  return {
    uid: "41",
    uidValidity: "9001",
    mailboxName: "INBOX",
    rfcMessageId: "<root@szyqai.com>",
    inReplyTo: "",
    references: [],
    fromName: "Postmaster",
    fromAddress: "postmaster@szyqai.com",
    toAddress: "winston@szyqai.com",
    subject: "Aivoya E2E",
    normalizedSubject: "aivoya e2e",
    text: "Please send the catalog.",
    receivedAt: new Date("2026-07-29T01:00:00.000Z"),
    attachments: [],
    ...overrides,
  }
}
