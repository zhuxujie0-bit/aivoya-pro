import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { Prisma, PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { createPrismaEmailClassificationRepository } from "./email/email-classification-prisma-repository"
import { processSalesEmail } from "./email/sales-email-processing"
import { encryptEmailSecret } from "./email-service"
import { generateConversationDraft } from "./inbound-email-draft"
import { createPrismaInboundEmailRepository } from "./inbound-email-prisma-repository"
import { syncInboundEmail } from "./inbound-email-sync"
import type { ParsedInboundEmail } from "./inbound-email-message"
import {
  EmailIdentityRollbackError,
  type EmailIdentityResolution,
  type PossibleIdentityMatch,
} from "./crm/email-identity-resolution"

describe("Prisma inbound mailbox account state", () => {
  it("updates only the requested tenant account and lets connected accounts re-enter sync", async () => {
    const account: { id: string; tenantId: string; status: string; lastError: string | null } = {
      id: "account-1",
      tenantId: "tenant-a",
      status: "connected",
      lastError: null,
    }
    const updateMany = vi.fn(async (query: { where: { tenantId: string; id: string; }; data: { status: string; lastError: string } }) => {
      expect(query.where).toEqual({ tenantId: "tenant-a", id: "account-1" })
      account.status = query.data.status
      account.lastError = query.data.lastError
      return { count: 1 }
    })
    const findMany = vi.fn(async () => account.status === "connected" ? [account] : [])
    const repository = createPrismaInboundEmailRepository({
      channelAccount: { updateMany, findMany },
    } as unknown as PrismaClient)

    await repository.markChannelAccountError("tenant-a", "account-1", "EMAIL_AUTHENTICATION_FAILED")
    await expect(repository.listSyncableAccounts("tenant-a")).resolves.toEqual([])

    account.status = "connected"
    account.lastError = null
    await expect(repository.listSyncableAccounts("tenant-a")).resolves.toEqual([account])
    expect(updateMany).toHaveBeenCalledOnce()
  })
})

describe("Prisma live conversation batch loading", () => {
  function fakeBatchClient(size: number) {
    const rows = Array.from({ length: size }, (_, index) => ({
      id: `conversation-batch-${index}`,
      tenantId: "tenant-batch",
      leadId: null,
      campaignId: null,
      channel: "email",
      channelAccountId: null,
      ownerUserId: null,
      externalThreadId: `thread-batch-${index}`,
      customerName: "Buyer",
      customerCompany: "Acme",
      customerHandle: `buyer-${index}@example.com`,
      subject: "RFQ",
      intent: "询盘",
      language: "English",
      preview: "Need quote",
      aiDraft: null,
      aiNote: "",
      classificationConfidence: 0.8,
      salesCategory: "qualified_prospect",
      salesCategoryConfidence: 0.9,
      leadLinkStatus: "unlinked",
      status: "open",
      lastMessageAt: new Date(`2026-08-01T00:${String(index).padStart(2, "0")}:00.000Z`),
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
      updatedAt: new Date("2026-08-01T00:00:00.000Z"),
    }))
    const messages = rows.flatMap((row, index) => {
      const incomingAt = new Date(`2026-08-01T00:${String(index).padStart(2, "0")}:00.000Z`)
      const outgoingAt = new Date(incomingAt.getTime() + 12 * 60_000)
      return [
        {
          id: `message-batch-${index}-incoming`,
          conversationId: row.id,
          direction: "incoming",
          originalText: "Please quote.",
          status: "received",
          readAt: null,
          createdAt: incomingAt,
          receivedAt: incomingAt,
          sentAt: null,
          translatedText: null,
          translatedLanguage: null,
          translatedAt: null,
        },
        {
          id: `message-batch-${index}-outgoing`,
          conversationId: row.id,
          direction: "outgoing",
          originalText: "We can quote.",
          status: "sent",
          readAt: null,
          createdAt: outgoingAt,
          receivedAt: null,
          sentAt: outgoingAt,
          translatedText: null,
          translatedLanguage: null,
          translatedAt: null,
        },
      ]
    })
    const responseMessages = messages.map(({ conversationId, direction, createdAt, receivedAt, sentAt }) => ({
      conversationId,
      direction,
      createdAt,
      receivedAt,
      sentAt,
    }))
    const calls = { conversationFindMany: 0, messageFindMany: 0, attachmentFindMany: 0 }
    const client = {
      conversation: {
        findMany: vi.fn(async (args: { where: { channel?: unknown; OR?: unknown } }) => {
          calls.conversationFindMany += 1
          return args.where.channel === "email" || Array.isArray(args.where.OR) ? rows : []
        }),
        groupBy: vi.fn(async () => [{ salesCategory: "qualified_prospect", _count: { _all: size } }]),
      },
      message: {
        findMany: vi.fn(async (args: { select?: { id?: boolean } }) => {
          calls.messageFindMany += 1
          return args.select?.id ? messages : responseMessages
        }),
        count: vi.fn(async () => size),
      },
      attachment: {
        findMany: vi.fn(async () => {
          calls.attachmentFindMany += 1
          return []
        }),
      },
      contact: { findMany: vi.fn(async () => []) },
      lead: { findMany: vi.fn(async () => []) },
      company: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaClient
    return { client, rows, calls }
  }

  function expectedConversation(row: ReturnType<typeof fakeBatchClient>["rows"][number], index: number) {
    return {
      id: row.id,
      externalThreadId: row.externalThreadId,
      channel: "email",
      status: "open",
      channelAccountId: null,
      ownerUserId: null,
      canReply: true,
      subject: "RFQ",
      customerName: "Buyer",
      customerHandle: row.customerHandle,
      intent: "询盘",
      language: "English",
      preview: "Need quote",
      unread: 1,
      confidence: 0.8,
      salesCategory: "qualified_prospect",
      salesClassificationConfidence: 0.9,
      lastMessageAt: row.lastMessageAt.toISOString(),
      messages: [
        {
          id: `message-batch-${index}-incoming`,
          direction: "incoming",
          text: "Please quote.",
          status: "received",
          createdAt: row.lastMessageAt.toISOString(),
          translatedText: null,
          translatedLanguage: null,
          translatedAt: null,
          attachments: [],
        },
        {
          id: `message-batch-${index}-outgoing`,
          direction: "outgoing",
          text: "We can quote.",
          status: "sent",
          createdAt: new Date(row.lastMessageAt.getTime() + 12 * 60_000).toISOString(),
          translatedText: null,
          translatedLanguage: null,
          translatedAt: null,
          attachments: [],
        },
      ],
      customerCompany: "Acme",
      aiNote: "",
      leadId: null,
      credibilityScore: null,
      maturityScore: null,
      priorityScore: null,
      conversionProbability: null,
      conversionState: "uncalibrated",
      conversionEstimate: undefined,
      scoreUpdatedAt: null,
      draft: null,
      starred: false,
      read: false,
      archived: false,
    }
  }

  it("matches the legacy field result and keeps relation query count batch-bounded", async () => {
    const small = fakeBatchClient(1)
    const large = fakeBatchClient(4)
    const smallRepository = createPrismaInboundEmailRepository(small.client)
    const largeRepository = createPrismaInboundEmailRepository(large.client)

    const [smallList, smallCounts, largeList, largeCounts] = await Promise.all([
      smallRepository.listLiveConversations("tenant-batch"),
      smallRepository.countLiveConversations("tenant-batch"),
      largeRepository.listLiveConversations("tenant-batch"),
      largeRepository.countLiveConversations("tenant-batch"),
    ])

    expect(smallList).toEqual([expectedConversation(small.rows[0]!, 0)])
    expect(largeList).toEqual([...large.rows].reverse().map((row) => {
      const index = Number(row.id.split("-").at(-1))
      return expectedConversation(row, index)
    }))
    expect(smallCounts).toEqual({
      all_valid: 1,
      customer_buyer: 0,
      qualified_prospect: 1,
      uncertain: 0,
      unreadCount: 1,
      averageFirstResponseMinutes: 12,
    })
    expect(largeCounts).toEqual({
      all_valid: 4,
      customer_buyer: 0,
      qualified_prospect: 4,
      uncertain: 0,
      unreadCount: 4,
      averageFirstResponseMinutes: 12,
    })
    expect(large.calls.messageFindMany).toBe(small.calls.messageFindMany)
    expect(large.calls.attachmentFindMany).toBe(small.calls.attachmentFindMany)
    expect(large.calls.conversationFindMany).toBe(small.calls.conversationFindMany)
  })
})

// The historical SQLite migration chain was removed when the Web store moved to PostgreSQL.
// Keep these cases as documentation until they are ported to the current PostgreSQL fixture.
describe.skip("Prisma inbound email repository (retired SQLite fixture)", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-inbound-email-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const client = createClient({ url: databaseUrl })
    const baseline = await readFile("prisma/migrations/20260723063040_init_task4/migration.sql", "utf8")
    const inbound = await readFile("prisma/migrations/20260729090000_inbound_email_unibox/migration.sql", "utf8")
    const whatsapp = await readFile("prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql", "utf8")
    const crm = await readFile("prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql", "utf8")
    const hardening = await readFile("prisma/migrations/20260731110000_whatsapp_worker_hardening/migration.sql", "utf8")
    const sendJournal = await readFile("prisma/migrations/20260731123000_whatsapp_send_journal/migration.sql", "utf8")
    const emailIdempotency = await readFile("prisma/migrations/20260731130000_email_send_idempotency/migration.sql", "utf8")
    const authenticationSafety = await readFile("prisma/migrations/20260804090000_whatsapp_authentication_safety/migration.sql", "utf8")
    const manualAudit = await readFile("prisma/migrations/20260804143000_manual_customer_audit/migration.sql", "utf8")
    const companySocialLinks = await readFile("prisma/migrations/20260824120000_company_social_links/migration.sql", "utf8")
    await client.executeMultiple(`${baseline}\n${inbound}\n${whatsapp}\n${crm}\n${hardening}\n${sendJournal}\n${emailIdempotency}\n${authenticationSafety}\n${manualAudit}\n${companySocialLinks}`)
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

  it("finds a processed mailbox UID from its durable decision when no message exists", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)
    const ingest = await prisma.emailIngest.create({
      data: {
        tenantId: "default",
        channelAccountId: "account-1",
        mailboxName: "INBOX",
        uidValidity: "9001",
        mailboxUid: "901",
        senderAddress: "news@example.com",
        subject: "Monthly update",
        retentionExpiresAt: new Date("2026-08-29T09:00:00.000Z"),
      },
    })
    await prisma.emailClassificationDecision.create({
      data: {
        tenantId: "default",
        emailIngestId: ingest.id,
        category: "marketing_newsletter",
        confidence: 0.98,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: ["metadata:headers.listId"],
        ruleVersion: "sales-mail-rules/v1",
      },
    })

    const processed = await repository.findProcessed({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "901",
      rfcMessageId: "<newsletter@example.com>",
    })

    expect(processed).toBe(true)
    expect(await prisma.message.count({ where: { mailboxUid: "901" } })).toBe(0)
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

    await expect(repository.getSyncState("default", "account-1", "INBOX")).resolves.toMatchObject({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "4294967295",
      highestUid: "4294967294",
      retryUids: ["7", "4294967293"],
      lastSuccessAt: new Date("2026-07-29T09:00:00.000Z"),
      lastError: null,
      updatedAt: expect.any(Date),
    })
  })

  it("scopes sync state reads and initial commits by tenant without adopting a foreign row", async () => {
    const tenantId = "00000000-0000-4000-8000-000000000001"
    const account = await channelAccount(prisma, tenantId, "account-sync-wrong-tenant", "szyqai.com")
    const foreignState = await prisma.emailSyncState.create({
      data: {
        tenantId: "default",
        channelAccountId: account.id,
        mailboxName: "INBOX",
        uidValidity: "foreign-validity",
        highestUid: "99",
        retryUids: ["98"],
        lastSuccessAt: null,
        lastError: null,
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)

    await expect(repository.getSyncState(tenantId, account.id, "INBOX")).resolves.toBeNull()
    await expect(repository.commitSyncProgress({
      tenantId,
      channelAccountId: account.id,
      mailboxName: "INBOX",
      observedState: null,
      uidValidity: "tenant-validity",
      highestUid: "1",
      successfulRetryUids: [],
      failedUids: [],
      lastSuccessAt: new Date("2026-08-01T00:00:00.000Z"),
      lastError: null,
    })).resolves.toEqual({ status: "stale" })
    await expect(repository.commitSyncProgress({
      tenantId,
      channelAccountId: account.id,
      mailboxName: "INBOX",
      observedState: {
        uidValidity: foreignState.uidValidity,
        updatedAt: foreignState.updatedAt,
      },
      uidValidity: foreignState.uidValidity,
      highestUid: "100",
      successfulRetryUids: [],
      failedUids: [],
      lastSuccessAt: new Date("2026-08-01T00:00:00.000Z"),
      lastError: null,
    })).resolves.toEqual({ status: "stale" })

    await expect(prisma.emailSyncState.findFirst({
      where: { channelAccountId: account.id, mailboxName: "INBOX" },
    })).resolves.toMatchObject({
      tenantId: "default",
      uidValidity: "foreign-validity",
      highestUid: "99",
    })
  })

  it("rejects an old-validity checkpoint after a newer validity commits and queues a restore", async () => {
    const account = await channelAccount(prisma, "default", "account-sync-stale-validity", "szyqai.com")
    const repository = createPrismaInboundEmailRepository(prisma)
    await repository.saveSyncState({
      tenantId: "default",
      channelAccountId: account.id,
      mailboxName: "INBOX",
      uidValidity: "validity-a",
      highestUid: "100",
      retryUids: ["90"],
      lastSuccessAt: null,
      lastError: null,
    })
    const observedByA = await repository.getSyncState("default", account.id, "INBOX")
    if (!observedByA) throw new Error("Expected validity A sync state")

    const validityB = await repository.commitSyncProgress({
      tenantId: "default",
      channelAccountId: account.id,
      mailboxName: "INBOX",
      observedState: observedByA,
      uidValidity: "validity-b",
      highestUid: "20",
      successfulRetryUids: [],
      failedUids: [],
      lastSuccessAt: new Date("2026-07-31T05:01:00.000Z"),
      lastError: null,
    })
    const ingest = await prisma.emailIngest.create({
      data: {
        id: "sync-stale-validity-ingest",
        tenantId: "default",
        channelAccountId: account.id,
        mailboxName: "INBOX",
        uidValidity: "validity-b",
        mailboxUid: "12",
        senderAddress: "newsletter@example.com",
        subject: "Restore on validity B",
        retentionExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
      },
    })
    await prisma.emailClassificationDecision.create({
      data: {
        id: "sync-stale-validity-decision",
        tenantId: "default",
        emailIngestId: ingest.id,
        category: "marketing_newsletter",
        confidence: 0.99,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: [],
        ruleVersion: "sales-mail-rules/v1",
      },
    })
    await createPrismaEmailClassificationRepository(prisma).queueRestore({
      tenantId: "default",
      emailIngestId: ingest.id,
      actorMemberId: null,
    })

    const staleA = await repository.commitSyncProgress({
      tenantId: "default",
      channelAccountId: account.id,
      mailboxName: "INBOX",
      observedState: observedByA,
      uidValidity: "validity-a",
      highestUid: "110",
      successfulRetryUids: ["90"],
      failedUids: [],
      lastSuccessAt: new Date("2026-07-31T05:02:00.000Z"),
      lastError: null,
    })

    expect(validityB).toEqual({ status: "committed" })
    expect(staleA).toEqual({ status: "stale" })
    await expect(repository.getSyncState("default", account.id, "INBOX")).resolves.toMatchObject({
      uidValidity: "validity-b",
      highestUid: "20",
      retryUids: ["12"],
    })
  })

  it("allows a validity reset only while the observed database revision is unchanged", async () => {
    const account = await channelAccount(prisma, "default", "account-sync-validity-reset", "szyqai.com")
    const repository = createPrismaInboundEmailRepository(prisma)
    await repository.saveSyncState({
      tenantId: "default",
      channelAccountId: account.id,
      mailboxName: "INBOX",
      uidValidity: "validity-old",
      highestUid: "500",
      retryUids: ["499"],
      lastSuccessAt: null,
      lastError: null,
    })
    const pending = await prisma.emailIngest.create({
      data: {
        id: "validity-reset-pending-ingest",
        tenantId: "default",
        channelAccountId: account.id,
        mailboxName: "INBOX",
        uidValidity: "validity-old",
        mailboxUid: "499",
        senderAddress: "private@validity-reset.example",
        senderName: "Private",
        subject: "Private subject",
        receivedAt: new Date("2026-07-31T05:00:00.000Z"),
        retentionExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
        sourceState: "restore_pending",
      },
    })
    const pendingDecision = await prisma.emailClassificationDecision.create({
      data: {
        id: "validity-reset-pending-decision",
        tenantId: "default",
        emailIngestId: pending.id,
        category: "marketing_newsletter",
        confidence: 0.99,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: [],
      },
    })
    await prisma.emailClassificationOverride.create({
      data: {
        id: "validity-reset-pending-override",
        tenantId: "default",
        emailIngestId: pending.id,
        decisionId: pendingDecision.id,
        category: "uncertain",
        reason: "filtered_mail_restore",
      },
    })
    const observed = await repository.getSyncState("default", account.id, "INBOX")
    if (!observed) throw new Error("Expected old validity sync state")

    await expect(repository.commitSyncProgress({
      tenantId: "default",
      channelAccountId: account.id,
      mailboxName: "INBOX",
      observedState: observed,
      uidValidity: "validity-new",
      highestUid: "7",
      successfulRetryUids: [],
      unrecoverableRetryUids: ["499"],
      failedUids: ["6"],
      lastSuccessAt: new Date("2026-07-31T05:03:00.000Z"),
      lastError: "Inbound message processing failed",
    })).resolves.toEqual({ status: "committed" })
    await expect(repository.getSyncState("default", account.id, "INBOX")).resolves.toMatchObject({
      uidValidity: "validity-new",
      highestUid: "7",
      retryUids: ["6"],
    })
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: pending.id } }))
      .resolves.toMatchObject({
        senderAddress: "",
        senderName: "",
        subject: "",
        receivedAt: null,
        sourceState: "expired",
      })
    expect(await prisma.emailClassificationDecision.count({
      where: { emailIngestId: pending.id },
    })).toBe(0)
    expect(await prisma.emailClassificationOverride.count({
      where: { emailIngestId: pending.id },
    })).toBe(0)
  })

  it("allows only one checkpoint to create an initially absent sync state", async () => {
    const account = await channelAccount(prisma, "default", "account-sync-initial-race", "szyqai.com")
    const repository = createPrismaInboundEmailRepository(prisma)
    expect(await repository.getSyncState("default", account.id, "INBOX")).toBeNull()

    const [first, second] = await Promise.all([
      repository.commitSyncProgress({
        tenantId: "default",
        channelAccountId: account.id,
        mailboxName: "INBOX",
        observedState: null,
        uidValidity: "initial-a",
        highestUid: "10",
        successfulRetryUids: [],
        failedUids: ["8"],
        lastSuccessAt: new Date("2026-07-31T05:04:00.000Z"),
        lastError: "Inbound message processing failed",
      }),
      repository.commitSyncProgress({
        tenantId: "default",
        channelAccountId: account.id,
        mailboxName: "INBOX",
        observedState: null,
        uidValidity: "initial-b",
        highestUid: "20",
        successfulRetryUids: [],
        failedUids: ["18"],
        lastSuccessAt: new Date("2026-07-31T05:05:00.000Z"),
        lastError: "Inbound message processing failed",
      }),
    ])

    expect([first.status, second.status].sort()).toEqual(["committed", "stale"])
    const winner = first.status === "committed"
      ? { uidValidity: "initial-a", highestUid: "10", retryUids: ["8"] }
      : { uidValidity: "initial-b", highestUid: "20", retryUids: ["18"] }
    await expect(repository.getSyncState("default", account.id, "INBOX")).resolves.toMatchObject(winner)
  })

  it("preserves a lower restore UID queued while mailbox synchronization is in flight", async () => {
    const account = await prisma.channelAccount.create({
      data: {
        id: "account-sync-merge",
        tenantId: "default",
        provider: "alibaba-mail",
        email: "sync-merge@szyqai.com",
        username: "sync-merge@szyqai.com",
        encryptedSecret: encryptEmailSecret("mailbox-secret", "test-key"),
        imapHost: "imap.example.com",
        status: "connected",
        replySyncEnabled: true,
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)
    await repository.saveSyncState({
      tenantId: "default",
      channelAccountId: account.id,
      mailboxName: "INBOX",
      uidValidity: "sync-merge-validity",
      highestUid: "100",
      retryUids: [],
      lastSuccessAt: null,
      lastError: null,
    })
    const ingest = await prisma.emailIngest.create({
      data: {
        id: "sync-merge-ingest",
        tenantId: "default",
        channelAccountId: account.id,
        mailboxName: "INBOX",
        uidValidity: "sync-merge-validity",
        mailboxUid: "50",
        senderAddress: "newsletter@example.com",
        subject: "Restore me",
        sourceState: "available",
        retentionExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
      },
    })
    await prisma.emailClassificationDecision.create({
      data: {
        id: "sync-merge-decision",
        tenantId: "default",
        emailIngestId: ingest.id,
        category: "marketing_newsletter",
        confidence: 0.99,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: [],
        ruleVersion: "sales-mail-rules/v1",
      },
    })
    const classifications = createPrismaEmailClassificationRepository(prisma)

    const summary = await syncInboundEmail({
      tenantId: "default",
      account,
      repository,
      credentialKey: "test-key",
      now: () => new Date("2026-07-31T04:00:00.000Z"),
      transport: {
        async connect() {
          return {
            uidValidity: "sync-merge-validity",
            async *fetch() {
              yield {
                uid: "101",
                uidValidity: "sync-merge-validity",
                mailboxName: "INBOX",
                source: Buffer.from([
                  "Message-ID: <sync-merge-101@example.com>",
                  "From: Buyer <buyer@example.com>",
                  "To: Sales <sync-merge@szyqai.com>",
                  "Subject: Need pricing",
                  "Date: Fri, 31 Jul 2026 04:00:00 +0000",
                  "",
                  "Please share pricing.",
                ].join("\r\n")),
                internalDate: new Date("2026-07-31T04:00:00.000Z"),
              }
            },
            async close() {},
          }
        },
      },
      processEmail: async () => {
        await classifications.queueRestore({
          tenantId: "default",
          emailIngestId: ingest.id,
          actorMemberId: null,
        })
        return {
          status: "accepted",
          category: "qualified_prospect",
          decisionId: "sync-merge-accepted",
          conversationId: "sync-merge-conversation",
          leadId: null,
          draftEligible: false,
        }
      },
    })

    await expect(repository.getSyncState("default", account.id, "INBOX")).resolves.toMatchObject({
      uidValidity: "sync-merge-validity",
      highestUid: "101",
      retryUids: ["50"],
    })
    expect(summary.error).toBeUndefined()
  })

  it("loads only tenant-owned internal, contact, thread, and campaign classification linkage", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)
    await prisma.company.create({
      data: {
        id: "context-company",
        tenantId: "default",
        dedupKey: "context-company",
        name: "Context Buyer",
        normalizedName: "context buyer",
        sourceIds: [],
      },
    })
    await prisma.contact.create({
      data: {
        id: "context-contact",
        tenantId: "default",
        dedupKey: "context-contact",
        companyId: "context-company",
        fullName: "Context Buyer",
        email: "buyer-context@buyer.example",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "context-lead",
        tenantId: "default",
        dedupKey: "context-lead",
        companyId: "context-company",
        contactId: "context-contact",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    await prisma.campaign.create({
      data: {
        id: "context-campaign",
        tenantId: "default",
        name: "Context campaign",
      },
    })
    await prisma.campaignAudience.create({
      data: {
        id: "context-audience",
        tenantId: "default",
        campaignId: "context-campaign",
        leadId: "context-lead",
      },
    })
    const conversation = await prisma.conversation.create({
      data: {
        id: "context-conversation",
        tenantId: "default",
        leadId: "context-lead",
        campaignId: "context-campaign",
        channel: "email",
        externalThreadId: "context-thread",
        customerHandle: "buyer-context@buyer.example",
        subject: "Context RFQ",
        leadLinkStatus: "linked",
      },
    })
    await prisma.message.create({
      data: {
        id: "context-outbound",
        tenantId: "default",
        conversationId: conversation.id,
        channelAccountId: "account-1",
        channel: "email",
        direction: "outgoing",
        originalText: "Can we help?",
        rfcMessageId: "<outbound-context@example.com>",
        providerMessageId: "<outbound-context@example.com>",
      },
    })
    const incoming = email({
      uid: "1070",
      fromName: "Context Buyer",
      fromAddress: "buyer-context@buyer.example",
      subject: "Re: Context RFQ",
      normalizedSubject: "context rfq",
      inReplyTo: "<outbound-context@example.com>",
      references: ["<outbound-context@example.com>"],
      classificationMetadata: {
        senderAddress: "buyer-context@buyer.example",
        subject: "Re: Context RFQ",
        normalizedSubject: "context rfq",
        rfcMessageId: "<context-inbound@example.com>",
        inReplyTo: "<outbound-context@example.com>",
        references: ["<outbound-context@example.com>"],
        headers: {},
      },
    })

    await expect(repository.loadSalesEmailClassificationContext("default", incoming)).resolves.toEqual({
      conversationId: "context-conversation",
      internalDomains: ["szyqai.com"],
      linkage: {
        hasContactMatch: true,
        hasThreadMatch: true,
        hasCampaignMatch: true,
      },
      linkedCampaignSchedule: {
        campaignId: "context-campaign",
        leadId: "context-lead",
      },
    })
    await expect(repository.loadSalesEmailClassificationContext("tenant-b", incoming)).resolves.toEqual({
      internalDomains: [],
      linkage: {},
    })
  })

  it("keeps repeated ambiguous sender-subject mail in review without trusting its review thread", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)
    const classifications = createPrismaEmailClassificationRepository(prisma)
    let scoreJobs = 0
    let drafts = 0
    const common = {
      fromName: "Circular Review",
      fromAddress: "circular-review@untrusted.example",
      subject: "A question",
      normalizedSubject: "a question",
      text: "Hello, can someone read this?",
    }
    const message = (uid: string, receivedAt: Date) => email({
      ...common,
      uid,
      rfcMessageId: `<circular-${uid}@untrusted.example>`,
      receivedAt,
      classificationMetadata: {
        senderAddress: common.fromAddress,
        subject: common.subject,
        normalizedSubject: common.normalizedSubject,
        rfcMessageId: `<circular-${uid}@untrusted.example>`,
        inReplyTo: "",
        references: [],
        headers: {},
      },
    })
    const process = (uid: string, receivedAt: Date) => processSalesEmail({
      tenantId: "default",
      channelAccountId: "account-1",
      message: message(uid, receivedAt),
      repository,
      classifications,
      scores: { async enqueue() { scoreJobs += 1 } },
      classifier: async () => null,
      draft: async () => { drafts += 1 },
      now: () => receivedAt,
    })

    const first = await process("1080", new Date("2026-07-31T04:00:00.000Z"))
    const second = await process("1081", new Date("2026-07-31T04:01:00.000Z"))

    expect(first).toMatchObject({ status: "uncertain" })
    expect(second).toMatchObject({ status: "uncertain" })
    if (first.status !== "uncertain" || second.status !== "uncertain") {
      throw new Error("Expected both messages to remain uncertain")
    }
    expect(second.conversationId).toBe(first.conversationId)
    expect(await prisma.conversation.count({
      where: { id: first.conversationId, salesCategory: "uncertain", leadId: null },
    })).toBe(1)
    expect(await prisma.message.count({
      where: { conversationId: first.conversationId },
    })).toBe(2)
    expect(await prisma.contact.count({
      where: { tenantId: "default", email: common.fromAddress },
    })).toBe(0)
    expect(scoreJobs).toBe(0)
    expect(drafts).toBe(0)
  })

  it("does not score or draft an accepted message whose existing Lead remains ambiguous", async () => {
    await channelAccount(prisma, "tenant-score-gate", "account-score-gate")
    await prisma.company.create({
      data: {
        id: "company-score-gate-foreign",
        tenantId: "tenant-score-gate-foreign",
        dedupKey: "company-score-gate-foreign",
        name: "Foreign score gate",
        normalizedName: "foreign score gate",
        sourceIds: [],
      },
    })
    await prisma.contact.create({
      data: {
        id: "contact-score-gate-foreign",
        tenantId: "tenant-score-gate-foreign",
        dedupKey: "contact-score-gate-foreign",
        companyId: "company-score-gate-foreign",
        fullName: "Foreign score gate",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "lead-score-gate-foreign",
        tenantId: "tenant-score-gate-foreign",
        dedupKey: "lead-score-gate-foreign",
        companyId: "company-score-gate-foreign",
        contactId: "contact-score-gate-foreign",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    await prisma.conversation.create({
      data: {
        id: "conversation-score-gate",
        tenantId: "tenant-score-gate",
        leadId: "lead-score-gate-foreign",
        channel: "email",
        externalThreadId: "thread-score-gate",
        customerHandle: "buyer@score-gate.example",
        subject: "Pricing details",
        salesCategory: "qualified_prospect",
        leadLinkStatus: "linked",
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)
    const classifications = createPrismaEmailClassificationRepository(prisma)
    let scoreJobs = 0
    let drafts = 0
    const message = email({
      uid: "1082",
      uidValidity: "score-gate-validity",
      rfcMessageId: "<score-gate-1082@example.com>",
      fromName: "Score Gate Buyer",
      fromAddress: "buyer@score-gate.example",
      toAddress: "account-score-gate@example.com",
      subject: "Pricing details",
      normalizedSubject: "pricing details",
      classificationMetadata: {
        senderAddress: "buyer@score-gate.example",
        subject: "Pricing details",
        normalizedSubject: "pricing details",
        rfcMessageId: "<score-gate-1082@example.com>",
        inReplyTo: "",
        references: [],
        headers: {},
      },
    })

    const result = await processSalesEmail({
      tenantId: "tenant-score-gate",
      channelAccountId: "account-score-gate",
      message,
      repository,
      classifications,
      scores: { async enqueue() { scoreJobs += 1 } },
      classifier: async () => ({
        category: "qualified_prospect",
        confidence: 0.9,
        reasons: ["The sender requests pricing."],
        language: "English",
        buyingSignals: ["pricing"],
        automationSignals: [],
        classifierVersion: "sales-mail-semantic/v1",
        citedEvidenceIds: ["subject", "message-body"],
      }),
      draft: async () => { drafts += 1 },
    })

    expect(result).toMatchObject({
      status: "accepted",
      leadId: null,
      draftEligible: false,
    })
    expect(await prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-score-gate" },
      select: { leadId: true, leadLinkStatus: true },
    })).toEqual({
      leadId: "lead-score-gate-foreign",
      leadLinkStatus: "ambiguous",
    })
    expect(scoreJobs).toBe(0)
    expect(drafts).toBe(0)
  })

  it("reports draft eligibility only for an accepted linked Lead and its latest incoming message", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)
    await prisma.company.create({
      data: {
        id: "draft-context-company",
        tenantId: "default",
        dedupKey: "draft-context-company",
        name: "Draft Context",
        normalizedName: "draft context",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "draft-context-lead",
        tenantId: "default",
        dedupKey: "draft-context-lead",
        companyId: "draft-context-company",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    await prisma.conversation.create({
      data: {
        id: "draft-context-conversation",
        tenantId: "default",
        leadId: "draft-context-lead",
        channel: "email",
        externalThreadId: "draft-context-thread",
        salesCategory: "qualified_prospect",
        leadLinkStatus: "linked",
        aiDraft: { paragraphs: ["Old draft"], evidence: [] },
      },
    })
    await prisma.message.createMany({
      data: [
        {
          id: "draft-context-old",
          tenantId: "default",
          conversationId: "draft-context-conversation",
          channel: "email",
          direction: "incoming",
          originalText: "First",
          status: "draft-suggested",
          createdAt: new Date("2026-07-31T01:00:00.000Z"),
        },
        {
          id: "draft-context-latest",
          tenantId: "default",
          conversationId: "draft-context-conversation",
          channel: "email",
          direction: "incoming",
          originalText: "Latest",
          status: "received",
          createdAt: new Date("2026-07-31T02:00:00.000Z"),
        },
      ],
    })

    await expect(repository.loadAcceptedSalesEmailContext(
      "default",
      "draft-context-conversation",
    )).resolves.toEqual({
      leadId: "draft-context-lead",
      messageId: "draft-context-latest",
      draftEligible: true,
      draftExists: false,
    })
    await expect(repository.loadAcceptedSalesEmailContext(
      "tenant-b",
      "draft-context-conversation",
    )).resolves.toBeNull()

    const draftInput = {
      conversationId: "draft-context-conversation",
      expectedMessageId: "draft-context-latest",
      intent: "要资料" as const,
      confidence: 0.91,
      language: "English",
      aiNote: "Pricing requested.",
      paragraphs: ["I can help with pricing."],
      evidence: [],
    }
    await expect(repository.claimAiDraftGeneration({
      tenantId: "tenant-b",
      conversationId: draftInput.conversationId,
      expectedMessageId: draftInput.expectedMessageId,
      skipExisting: false,
      claimedAt: new Date("2026-07-31T03:00:00.000Z"),
    })).resolves.toEqual({ status: "ineligible" })
    await prisma.conversation.update({
      where: { id: "draft-context-conversation" },
      data: { salesCategory: "uncertain" },
    })
    await expect(repository.claimAiDraftGeneration({
      tenantId: "default",
      conversationId: draftInput.conversationId,
      expectedMessageId: draftInput.expectedMessageId,
      skipExisting: false,
      claimedAt: new Date("2026-07-31T03:00:00.000Z"),
    })).resolves.toEqual({ status: "ineligible" })
    expect(await prisma.conversation.findUnique({
      where: { id: "draft-context-conversation" },
      select: { aiDraft: true },
    })).toEqual({
      aiDraft: { paragraphs: ["Old draft"], evidence: [] },
    })

    await prisma.conversation.update({
      where: { id: "draft-context-conversation" },
      data: { salesCategory: "qualified_prospect" },
    })
    const claim = await repository.claimAiDraftGeneration({
      tenantId: "default",
      conversationId: draftInput.conversationId,
      expectedMessageId: draftInput.expectedMessageId,
      skipExisting: false,
      claimedAt: new Date("2026-07-31T03:00:00.000Z"),
    })
    expect(claim.status).toBe("claimed")
    if (claim.status !== "claimed") throw new Error("Expected AI draft claim")
    await expect(repository.saveAiDraft({
      tenantId: "default",
      ...draftInput,
      claimToken: claim.claimToken,
      previousStatus: claim.previousStatus,
    })).resolves.toEqual({ status: "saved" })
    expect(await prisma.message.findUnique({
      where: { id: "draft-context-latest" },
      select: { status: true },
    })).toEqual({ status: "draft-suggested" })
    await expect(repository.loadAcceptedSalesEmailContext(
      "default",
      "draft-context-conversation",
    )).resolves.toMatchObject({ draftExists: true })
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
        attachments: [
          { fileName: "quote.pdf", mimeType: "application/pdf", size: 3 },
          { fileName: "photo.png", mimeType: "image/png", size: 2 },
        ],
      }),
    })

    const evidence = await repository.loadEvidenceForSender("default", "postmaster@szyqai.com")
    await prisma.conversation.update({
      where: { id: persisted.conversationId },
      data: {
        leadId: "lead-live",
        leadLinkStatus: "linked",
        salesCategory: "customer_buyer",
      },
    })
    const context = await repository.loadAcceptedSalesEmailContext("default", persisted.conversationId)
    if (!context?.messageId) throw new Error("Expected latest inbound message")
    const claim = await repository.claimAiDraftGeneration({
      tenantId: "default",
      conversationId: persisted.conversationId,
      expectedMessageId: context.messageId,
      skipExisting: false,
      claimedAt: new Date("2026-07-31T03:00:00.000Z"),
    })
    if (claim.status !== "claimed") throw new Error("Expected AI draft claim")
    await repository.saveAiDraft({
      tenantId: "default",
      conversationId: persisted.conversationId,
      expectedMessageId: context.messageId,
      claimToken: claim.claimToken,
      previousStatus: claim.previousStatus,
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
      messages: [{
        direction: "incoming",
        text: "Please send the catalog.",
        attachments: [
          { name: "quote.pdf", mimeType: "application/pdf", size: 3 },
          { name: "photo.png", mimeType: "image/png", size: 2 },
        ],
      }],
    })
    expect(JSON.stringify(conversations)).not.toContain("encrypted")

    await prisma.conversation.update({
      where: { id: persisted.conversationId },
      data: {
        salesCategory: "uncertain",
        customerCompany: "Poisoned Company",
        aiNote: "Poisoned CRM note",
        aiDraft: { paragraphs: ["Poisoned draft"], evidence: [] },
      },
    })
    const uncertain = (await repository.listLiveConversations("default", "uncertain"))
      .find((item) => item.id === persisted.conversationId)

    expect(uncertain).toMatchObject({
      id: persisted.conversationId,
      customerName: "Postmaster",
      customerHandle: "postmaster@szyqai.com",
      salesCategory: "uncertain",
    })
    for (const key of [
      "customerCompany",
      "customer",
      "aiNote",
      "draft",
      "leadId",
      "credibilityScore",
      "maturityScore",
      "priorityScore",
      "conversionProbability",
      "conversionState",
      "scoreUpdatedAt",
    ]) {
      expect(uncertain).not.toHaveProperty(key)
    }
  })

  it("filters live sales categories, returns scoped counts, and separates confidence from nullable scores", async () => {
    await channelAccount(prisma, "tenant-live-categories", "account-live-categories")
    await prisma.lead.create({
      data: {
        id: "lead-live-prospect",
        tenantId: "tenant-live-categories",
        dedupKey: "lead-live-prospect",
        companyId: "company-live-prospect",
        stage: "qualified",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
        currentCredibilityScore: 81,
        currentMaturityScore: null,
        currentPriorityScore: 67,
        conversionProbability: 0.31,
        conversionState: "calibrated",
        scoreUpdatedAt: new Date("2026-07-30T02:00:00.000Z"),
      },
    })
    await prisma.conversation.createMany({
      data: [
        {
          id: "conversation-live-customer",
          tenantId: "tenant-live-categories",
          channel: "email",
          externalThreadId: "thread-live-customer",
          customerHandle: "customer@example.com",
          salesCategory: "customer_buyer",
          salesCategoryConfidence: 0.93,
        },
        {
          id: "conversation-live-prospect",
          tenantId: "tenant-live-categories",
          channel: "email",
          externalThreadId: "thread-live-prospect",
          customerHandle: "prospect@example.com",
          salesCategory: "qualified_prospect",
          salesCategoryConfidence: 0.84,
          leadId: "lead-live-prospect",
          leadLinkStatus: "linked",
        },
        {
          id: "conversation-live-uncertain",
          tenantId: "tenant-live-categories",
          channel: "email",
          externalThreadId: "thread-live-uncertain",
          customerHandle: "uncertain@example.com",
          salesCategory: "uncertain",
          salesCategoryConfidence: 0.51,
        },
        {
          id: "conversation-live-excluded",
          tenantId: "tenant-live-categories",
          channel: "email",
          externalThreadId: "thread-live-excluded",
          customerHandle: "newsletter@example.com",
          salesCategory: "marketing_newsletter",
          salesCategoryConfidence: 0.98,
        },
        {
          id: "conversation-live-other-tenant",
          tenantId: "tenant-live-other",
          channel: "email",
          externalThreadId: "thread-live-other",
          salesCategory: "qualified_prospect",
        },
      ],
    })
    await prisma.message.create({
      data: {
        id: "message-live-prospect",
        tenantId: "tenant-live-categories",
        conversationId: "conversation-live-prospect",
        channelAccountId: "account-live-categories",
        direction: "incoming",
        fromHandle: "prospect@example.com",
        originalText: "Please quote 500 units.",
        createdAt: new Date("2026-07-30T01:00:00.000Z"),
        receivedAt: new Date("2026-07-30T01:00:00.000Z"),
      },
    })
    await prisma.message.create({
      data: {
        id: "message-live-prospect-reply",
        tenantId: "tenant-live-categories",
        conversationId: "conversation-live-prospect",
        channelAccountId: "account-live-categories",
        direction: "outgoing",
        toHandle: "prospect@example.com",
        originalText: "We can quote this volume.",
        createdAt: new Date("2026-07-30T01:12:00.000Z"),
        sentAt: new Date("2026-07-30T01:12:00.000Z"),
      },
    })
    await prisma.message.create({
      data: {
        id: "message-live-other-tenant",
        tenantId: "tenant-live-other",
        conversationId: "conversation-live-other",
        channelAccountId: "account-live-other",
        direction: "incoming",
        fromHandle: "other@example.com",
        originalText: "Other tenant message.",
        createdAt: new Date("2026-07-30T01:00:00.000Z"),
        receivedAt: new Date("2026-07-30T01:00:00.000Z"),
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)

    const prospects = await repository.listLiveConversations(
      "tenant-live-categories",
      "qualified_prospect",
    )
    const counts = await repository.countLiveConversations("tenant-live-categories")

    expect(prospects).toHaveLength(1)
    expect(prospects[0]).toMatchObject({
      id: "conversation-live-prospect",
      salesCategory: "qualified_prospect",
      salesClassificationConfidence: 0.84,
      leadId: "lead-live-prospect",
      credibilityScore: 81,
      maturityScore: null,
      priorityScore: 67,
      conversionProbability: 0.31,
      conversionState: "calibrated",
      scoreUpdatedAt: "2026-07-30T02:00:00.000Z",
    })
    expect(prospects[0].confidence).toBe(0)
    expect(counts).toEqual({
      all_valid: 3,
      customer_buyer: 1,
      qualified_prospect: 1,
      uncertain: 1,
      unreadCount: 1,
      averageFirstResponseMinutes: 12,
    })
  })

  it("returns zero and an empty first-response state for a tenant without conversations", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)

    await expect(repository.countLiveConversations("tenant-without-unibox-data")).resolves.toEqual({
      all_valid: 0,
      customer_buyer: 0,
      qualified_prospect: 0,
      uncertain: 0,
      unreadCount: 0,
      averageFirstResponseMinutes: null,
    })
  })

  it("promotes and safely demotes a conversation with one idempotent manual override", async () => {
    await channelAccount(prisma, "tenant-manual-category", "account-manual-category")
    const ingest = await prisma.emailIngest.create({
      data: {
        id: "ingest-manual-category",
        tenantId: "tenant-manual-category",
        channelAccountId: "account-manual-category",
        mailboxName: "INBOX",
        uidValidity: "manual-v1",
        mailboxUid: "1",
        senderAddress: "buyer@manual-category.example",
        senderName: "Buyer",
        subject: "RFQ",
        receivedAt: new Date("2026-07-30T03:00:00.000Z"),
        retentionExpiresAt: new Date("2026-08-30T03:00:00.000Z"),
      },
    })
    const decision = await prisma.emailClassificationDecision.create({
      data: {
        id: "decision-manual-category",
        tenantId: "tenant-manual-category",
        emailIngestId: ingest.id,
        category: "uncertain",
        confidence: 0.42,
        route: "uncertain",
        reasonCodes: ["semantic_fallback_required"],
        evidenceReferences: ["semantic:subject"],
        ruleVersion: "sales-mail-rules/v1",
      },
    })
    await prisma.conversation.create({
      data: {
        id: "conversation-manual-category",
        tenantId: "tenant-manual-category",
        channel: "email",
        externalThreadId: "thread-manual-category",
        customerName: "Buyer",
        customerCompany: "Manual Category",
        customerHandle: "buyer@manual-category.example",
        subject: "RFQ",
        preview: "Please quote.",
        salesCategory: "uncertain",
        salesCategoryConfidence: 0.42,
        classificationDecisionId: decision.id,
        emailIngestId: ingest.id,
      },
    })
    await prisma.message.create({
      data: {
        id: "message-manual-category",
        tenantId: "tenant-manual-category",
        conversationId: "conversation-manual-category",
        channelAccountId: "account-manual-category",
        channel: "email",
        direction: "incoming",
        fromName: "Buyer",
        fromHandle: "buyer@manual-category.example",
        originalText: "Please quote.",
        mailboxName: "INBOX",
        uidValidity: "manual-v1",
        mailboxUid: "1",
        receivedAt: new Date("2026-07-30T03:00:00.000Z"),
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)
    const promotionInput = {
      tenantId: "tenant-manual-category",
      conversationId: "conversation-manual-category",
      salesCategory: "qualified_prospect" as const,
      reason: "human_review",
      actorMemberId: null,
      idempotencyKey: "manual-category-promote-1",
    }

    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER fail_manual_score BEFORE INSERT ON LeadScoreJob
      WHEN NEW.tenantId = 'tenant-manual-category'
      BEGIN
        SELECT RAISE(ABORT, 'injected score enqueue failure');
      END
    `)
    await expect(repository.reclassifyConversation(promotionInput)).rejects.toThrow()
    expect(await prisma.emailClassificationOverride.count({
      where: { tenantId: "tenant-manual-category" },
    })).toBe(0)
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-manual-category" },
    })).resolves.toMatchObject({ salesCategory: "uncertain", leadId: null })
    expect(await crmCounts(prisma, "tenant-manual-category")).toEqual({
      companies: 0,
      contacts: 0,
      leads: 0,
      domains: 0,
    })
    await prisma.$executeRawUnsafe("DROP TRIGGER fail_manual_score")

    const promoted = await repository.reclassifyConversation(promotionInput)
    const replayed = await repository.reclassifyConversation(promotionInput)

    expect(replayed).toEqual(promoted)
    expect(promoted).toMatchObject({
      conversationId: "conversation-manual-category",
      salesCategory: "qualified_prospect",
      classificationConfidence: 0.42,
    })
    expect(promoted.leadId).toBeTruthy()
    expect(await prisma.emailClassificationOverride.count({
      where: {
        tenantId: "tenant-manual-category",
        emailIngestId: ingest.id,
        category: "qualified_prospect",
      },
    })).toBe(1)
    expect(await prisma.leadScoreJob.count({
      where: {
        tenantId: "tenant-manual-category",
        leadId: promoted.leadId ?? "",
      },
    })).toBe(1)
    await prisma.conversation.update({
      where: { id: "conversation-manual-category" },
      data: {
        aiDraft: { paragraphs: ["Draft that must not survive demotion."] },
        aiNote: "Draft note",
      },
    })

    const demoted = await repository.reclassifyConversation({
      ...promotionInput,
      salesCategory: "uncertain",
      idempotencyKey: "manual-category-demote-1",
    })

    expect(demoted).toMatchObject({
      conversationId: "conversation-manual-category",
      salesCategory: "uncertain",
      leadId: null,
    })
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-manual-category" },
    })).resolves.toMatchObject({
      salesCategory: "uncertain",
      leadId: null,
      leadLinkStatus: "unlinked",
      aiDraft: null,
      aiNote: "",
      emailIngestId: ingest.id,
      classificationDecisionId: decision.id,
    })
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: ingest.id } })).resolves.toMatchObject({
      sourceState: "available",
      channelAccountId: "account-manual-category",
      uidValidity: "manual-v1",
      mailboxUid: "1",
    })
    expect(await prisma.message.count({
      where: { tenantId: "tenant-manual-category", id: "message-manual-category" },
    })).toBe(1)
    const stalePromotionReplay = await repository.reclassifyConversation(promotionInput)
    expect(stalePromotionReplay).toMatchObject({
      conversationId: "conversation-manual-category",
      salesCategory: "uncertain",
      leadId: null,
    })
    await expect(repository.reclassifyConversation({
      ...promotionInput,
      salesCategory: "customer_buyer",
    })).rejects.toMatchObject({ code: "idempotency_conflict" })
    await prisma.emailClassificationDecision.create({
      data: {
        id: "decision-manual-category-newer",
        tenantId: "tenant-manual-category",
        emailIngestId: ingest.id,
        category: "bounce",
        confidence: 0.99,
        route: "excluded",
        reasonCodes: ["bounce_detected"],
        evidenceReferences: ["metadata:headers.deliveryStatus"],
        ruleVersion: "sales-mail-rules/v1",
        createdAt: new Date("2099-07-30T04:00:00.000Z"),
      },
    })
    await expect(repository.reclassifyConversation({
      ...promotionInput,
      idempotencyKey: "manual-category-stale-decision",
    })).rejects.toMatchObject({ code: "invalid_state" })
    expect(await prisma.emailClassificationOverride.count({
      where: {
        tenantId: "tenant-manual-category",
        emailIngestId: ingest.id,
        category: "qualified_prospect",
      },
    })).toBe(1)
    await expect(repository.reclassifyConversation({
      ...promotionInput,
      tenantId: "tenant-live-other",
      idempotencyKey: "manual-category-cross-tenant",
    })).rejects.toMatchObject({ code: "conversation_not_found" })
  })

  it("keeps all six manual excluded categories visible and exactly restorable", async () => {
    const categories = [
      "marketing_newsletter",
      "personal_internal",
      "transactional_system",
      "out_of_office",
      "bounce",
      "spam_phishing",
    ] as const
    const tenantId = "tenant-manual-filtered"
    const accountId = "account-manual-filtered"
    await channelAccount(prisma, tenantId, accountId)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const classifications = createPrismaEmailClassificationRepository(prisma, {
      now: () => new Date("2026-07-31T09:00:00.000Z"),
    })

    for (const [index, category] of categories.entries()) {
      const uid = String(index + 1)
      const ingestId = `manual-filtered-ingest-${category}`
      const decisionId = `manual-filtered-decision-${category}`
      const conversationId = `manual-filtered-conversation-${category}`
      await prisma.emailIngest.create({
        data: {
          id: ingestId,
          tenantId,
          channelAccountId: accountId,
          mailboxName: "INBOX",
          uidValidity: "manual-filtered-v1",
          mailboxUid: uid,
          senderAddress: `${category}@example.com`,
          senderName: category,
          subject: `Manual ${category}`,
          receivedAt: new Date("2026-07-31T08:00:00.000Z"),
          retentionExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
        },
      })
      await prisma.emailClassificationDecision.create({
        data: {
          id: decisionId,
          tenantId,
          emailIngestId: ingestId,
          category: "uncertain",
          confidence: 0.5,
          route: "uncertain",
          reasonCodes: ["semantic_fallback_required"],
          evidenceReferences: [],
        },
      })
      await prisma.conversation.create({
        data: {
          id: conversationId,
          tenantId,
          channel: "email",
          externalThreadId: `manual-filtered-thread-${category}`,
          customerHandle: `${category}@example.com`,
          subject: `Manual ${category}`,
          salesCategory: "uncertain",
          salesCategoryConfidence: 0.5,
          classificationDecisionId: decisionId,
          emailIngestId: ingestId,
        },
      })
      await prisma.message.create({
        data: {
          id: `manual-filtered-message-${category}`,
          tenantId,
          conversationId,
          channelAccountId: accountId,
          channel: "email",
          direction: "incoming",
          fromHandle: `${category}@example.com`,
          originalText: "Original body",
          mailboxName: "INBOX",
          uidValidity: "manual-filtered-v1",
          mailboxUid: uid,
          receivedAt: new Date("2026-07-31T08:00:00.000Z"),
        },
      })
      await inbound.reclassifyConversation({
        tenantId,
        conversationId,
        salesCategory: category,
        reason: "human_review",
        actorMemberId: null,
        idempotencyKey: `manual-filtered-${category}`,
      })
    }

    const filtered = await classifications.listFiltered({
      tenantId,
      category: null,
      query: "",
      page: 1,
      pageSize: 20,
    })
    expect(new Set(filtered.items.map((item) => item.category))).toEqual(new Set(categories))

    for (const [index, category] of categories.entries()) {
      const uid = String(index + 1)
      const ingestId = `manual-filtered-ingest-${category}`
      const queued = await classifications.queueRestore({
        tenantId,
        emailIngestId: ingestId,
        actorMemberId: null,
      })
      const pending = await inbound.findPendingUncertain({
        tenantId,
        channelAccountId: accountId,
        mailboxName: "INBOX",
        uidValidity: "manual-filtered-v1",
        uid,
      })
      expect(pending?.overrideId).toBe(queued.overrideId)
      await expect(inbound.persistInboundMessage({
        tenantId,
        channelAccountId: accountId,
        message: email({
          uid,
          uidValidity: "manual-filtered-v1",
          fromAddress: `${category}@example.com`,
          subject: `Manual ${category}`,
        }),
        classification: pending ?? undefined,
      })).resolves.toMatchObject({
        conversationId: `manual-filtered-conversation-${category}`,
        inserted: false,
      })
      await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: ingestId } }))
        .resolves.toMatchObject({ sourceState: "available" })
      await expect(prisma.conversation.findUniqueOrThrow({
        where: { id: `manual-filtered-conversation-${category}` },
      })).resolves.toMatchObject({ salesCategory: "uncertain", leadId: null })
    }
  })

  it("claims the latest inbound message before invoking AI so concurrent draft requests generate once", async () => {
    await prisma.company.create({
      data: {
        id: "draft-claim-company",
        tenantId: "default",
        dedupKey: "draft-claim-company",
        name: "Draft Claim",
        normalizedName: "draft claim",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "draft-claim-lead",
        tenantId: "default",
        dedupKey: "draft-claim-lead",
        companyId: "draft-claim-company",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)
    const persisted = await repository.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: email({
        uid: "1090",
        rfcMessageId: "<draft-claim@example.com>",
        fromAddress: "draft-claim@example.com",
        subject: "Draft claim",
        normalizedSubject: "draft claim",
      }),
    })
    await prisma.conversation.update({
      where: { id: persisted.conversationId },
      data: {
        leadId: "draft-claim-lead",
        leadLinkStatus: "linked",
        salesCategory: "qualified_prospect",
      },
    })

    let aiCalls = 0
    let releaseAi: (() => void) | undefined
    let signalAiStarted: (() => void) | undefined
    const aiStarted = new Promise<void>((resolve) => { signalAiStarted = resolve })
    const heldAi = new Promise<void>((resolve) => { releaseAi = resolve })
    const ai = async () => {
      aiCalls += 1
      signalAiStarted?.()
      await heldAi
      return {
        intent: "要资料" as const,
        confidence: 0.9,
        language: "English",
        aiNote: "Requested information.",
        paragraphs: ["I can help."],
      }
    }
    const first = generateConversationDraft({
      tenantId: "default",
      conversationId: persisted.conversationId,
      repository,
      env: {},
      ai,
    })
    await aiStarted
    await expect(generateConversationDraft({
      tenantId: "default",
      conversationId: persisted.conversationId,
      repository,
      env: {},
      ai,
    })).resolves.toEqual({ status: "busy" })
    releaseAi?.()
    await expect(first).resolves.toMatchObject({ status: "generated" })
    expect(aiCalls).toBe(1)
  })

  it("discards a claimed draft when a newer inbound message arrives during AI generation", async () => {
    await prisma.company.create({
      data: {
        id: "draft-stale-company",
        tenantId: "default",
        dedupKey: "draft-stale-company",
        name: "Draft Stale",
        normalizedName: "draft stale",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "draft-stale-lead",
        tenantId: "default",
        dedupKey: "draft-stale-lead",
        companyId: "draft-stale-company",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)
    const persisted = await repository.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: email({
        uid: "1091",
        rfcMessageId: "<draft-stale@example.com>",
        fromAddress: "draft-stale@example.com",
        subject: "Draft stale",
        normalizedSubject: "draft stale",
      }),
    })
    await prisma.conversation.update({
      where: { id: persisted.conversationId },
      data: {
        leadId: "draft-stale-lead",
        leadLinkStatus: "linked",
        salesCategory: "qualified_prospect",
      },
    })
    const originalContext = await repository.loadAcceptedSalesEmailContext("default", persisted.conversationId)
    if (!originalContext?.messageId) throw new Error("Expected original inbound message")

    let releaseAi: (() => void) | undefined
    let signalAiStarted: (() => void) | undefined
    const aiStarted = new Promise<void>((resolve) => { signalAiStarted = resolve })
    const heldAi = new Promise<void>((resolve) => { releaseAi = resolve })
    const drafting = generateConversationDraft({
      tenantId: "default",
      conversationId: persisted.conversationId,
      repository,
      env: {},
      ai: async () => {
        signalAiStarted?.()
        await heldAi
        return {
          intent: "要资料",
          confidence: 0.9,
          language: "English",
          aiNote: "Requested information.",
          paragraphs: ["I can help."],
        }
      },
    })
    await aiStarted
    await prisma.message.create({
      data: {
        id: "draft-stale-newer",
        tenantId: "default",
        conversationId: persisted.conversationId,
        channel: "email",
        direction: "incoming",
        originalText: "One more question",
        status: "received",
        createdAt: new Date("2099-01-01T00:00:00.000Z"),
      },
    })
    releaseAi?.()

    await expect(drafting).resolves.toEqual({ status: "stale" })
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: persisted.conversationId },
      select: { aiDraft: true },
    })).resolves.toEqual({ aiDraft: null })
    await expect(prisma.message.findMany({
      where: { id: { in: [originalContext.messageId, "draft-stale-newer"] } },
      orderBy: { id: "asc" },
      select: { id: true, status: true },
    })).resolves.toEqual([
      { id: "draft-stale-newer", status: "received" },
      { id: originalContext.messageId, status: "received" },
    ].sort((left, right) => left.id.localeCompare(right.id)))
  })

  it("does not load arbitrary CRM evidence for duplicate normalized Contact emails", async () => {
    await prisma.company.createMany({
      data: [
        {
          id: "company-evidence-a",
          tenantId: "tenant-evidence",
          dedupKey: "company-evidence-a",
          name: "Evidence A",
          normalizedName: "evidence a",
          sourceIds: [],
        },
        {
          id: "company-evidence-b",
          tenantId: "tenant-evidence",
          dedupKey: "company-evidence-b",
          name: "Evidence B",
          normalizedName: "evidence b",
          sourceIds: [],
        },
      ],
    })
    await prisma.contact.createMany({
      data: [
        {
          id: "contact-evidence-a",
          tenantId: "tenant-evidence",
          dedupKey: "contact-evidence-a",
          companyId: "company-evidence-a",
          fullName: "Evidence A",
          email: " Buyer@Example.COM ",
          sourceIds: [],
        },
        {
          id: "contact-evidence-b",
          tenantId: "tenant-evidence",
          dedupKey: "contact-evidence-b",
          companyId: "company-evidence-b",
          fullName: "Evidence B",
          email: "buyer@example.com",
          sourceIds: [],
        },
      ],
    })

    await expect(createPrismaInboundEmailRepository(prisma)
      .loadEvidenceForSender("tenant-evidence", "buyer@example.com"))
      .resolves.toEqual({ evidence: [] })
  })

  it("does not load sender evidence when the sole Lead and Contact belong to different companies", async () => {
    await prisma.company.createMany({
      data: [
        { id: "company-evidence-contact", tenantId: "tenant-evidence-owner", dedupKey: "evidence-contact", name: "Contact owner", normalizedName: "contact owner", sourceIds: [] },
        { id: "company-evidence-lead", tenantId: "tenant-evidence-owner", dedupKey: "evidence-lead", name: "Lead owner", normalizedName: "lead owner", sourceIds: [] },
      ],
    })
    await prisma.contact.create({
      data: {
        id: "contact-evidence-owner",
        tenantId: "tenant-evidence-owner",
        dedupKey: "contact-evidence-owner",
        companyId: "company-evidence-contact",
        fullName: "Buyer",
        email: "owner-mismatch@example.com",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "lead-evidence-owner",
        tenantId: "tenant-evidence-owner",
        dedupKey: "lead-evidence-owner",
        companyId: "company-evidence-lead",
        contactId: "contact-evidence-owner",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })

    await expect(createPrismaInboundEmailRepository(prisma)
      .loadEvidenceForSender("tenant-evidence-owner", "owner-mismatch@example.com"))
      .resolves.toEqual({ evidence: [] })
  })

  it("links an accepted inbound conversation only after one CRM identity is resolved", async () => {
    const ingest = await prisma.emailIngest.create({
      data: {
        tenantId: "default",
        channelAccountId: "account-1",
        mailboxName: "INBOX",
        uidValidity: "9001",
        mailboxUid: "61",
        senderAddress: "accepted@new-buyer.example",
        senderName: "Accepted Buyer",
        subject: "Request for quotation",
        retentionExpiresAt: new Date("2026-08-30T00:00:00.000Z"),
      },
    })
    const decision = await prisma.emailClassificationDecision.create({
      data: {
        tenantId: "default",
        emailIngestId: ingest.id,
        category: "new_lead",
        confidence: 0.97,
        route: "accepted",
        reasonCodes: ["sales_subject_detected"],
        evidenceReferences: ["metadata:normalizedSubject"],
        ruleVersion: "sales-mail-rules/v1",
      },
    })
    const repository = createPrismaInboundEmailRepository(prisma)

    const persisted = await repository.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: email({
        uid: "61",
        rfcMessageId: "<accepted-61@new-buyer.example>",
        fromName: "Accepted Buyer",
        fromAddress: "accepted@new-buyer.example",
        subject: "Request for quotation",
        normalizedSubject: "request for quotation",
      }),
      classification: {
        emailIngestId: ingest.id,
        decisionId: decision.id,
      },
    })

    const createdContact = await prisma.contact.findFirstOrThrow({
      where: { tenantId: "default", email: "accepted@new-buyer.example" },
    })
    const createdLead = await prisma.lead.findFirstOrThrow({
      where: { tenantId: "default", contactId: createdContact.id },
    })
    expect(persisted.identityResolution).toMatchObject({
      status: "linked",
      basis: "created_unverified",
      leadId: createdLead.id,
    })
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: persisted.conversationId },
      select: { leadId: true, leadLinkStatus: true },
    })).resolves.toEqual({
      leadId: createdLead.id,
      leadLinkStatus: "linked",
    })
    await expect(prisma.companyDomain.findUniqueOrThrow({
      where: {
        tenantId_normalizedDomain: {
          tenantId: "default",
          normalizedDomain: "new-buyer.example",
        },
      },
      select: { verificationStatus: true, verificationSource: true, verifiedAt: true },
    })).resolves.toEqual({
      verificationStatus: "unverified",
      verificationSource: "inbound_sender_domain",
      verifiedAt: null,
    })
  })

  it("keeps an accepted cross-tenant-linked conversation ambiguous without creating CRM rows", async () => {
    await channelAccount(prisma, "tenant-cross-link", "account-cross-link")
    await prisma.company.create({
      data: { id: "company-cross-foreign", tenantId: "tenant-cross-foreign", dedupKey: "cross-foreign", name: "Foreign", normalizedName: "foreign", sourceIds: [] },
    })
    await prisma.contact.create({
      data: { id: "contact-cross-foreign", tenantId: "tenant-cross-foreign", dedupKey: "cross-foreign", companyId: "company-cross-foreign", fullName: "Foreign", sourceIds: [] },
    })
    await prisma.lead.create({
      data: {
        id: "lead-cross-foreign",
        tenantId: "tenant-cross-foreign",
        dedupKey: "cross-foreign",
        companyId: "company-cross-foreign",
        contactId: "contact-cross-foreign",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    const conversation = await prisma.conversation.create({
      data: {
        id: "conversation-cross-link",
        tenantId: "tenant-cross-link",
        leadId: "lead-cross-foreign",
        channel: "email",
        externalThreadId: "thread:cross-link",
      },
    })
    const classification = await acceptedClassification(
      prisma,
      "tenant-cross-link",
      "account-cross-link",
      "701",
      "buyer@cross-link.example",
    )
    const before = await crmCounts(prisma, "tenant-cross-link")

    const result = await createPrismaInboundEmailRepository(prisma).persistInboundMessage({
      tenantId: "tenant-cross-link",
      channelAccountId: "account-cross-link",
      conversationId: conversation.id,
      message: email({
        uid: "701",
        rfcMessageId: "<701@cross-link.example>",
        fromAddress: "buyer@cross-link.example",
      }),
      classification,
    })

    expect(result.identityResolution).toMatchObject({ status: "ambiguous", reason: "conflicting_identity" })
    expect(await crmCounts(prisma, "tenant-cross-link")).toEqual(before)
    expect(await prisma.message.count({ where: { tenantId: "tenant-cross-link" } })).toBe(1)
  })

  it("rolls back speculative CRM rows when a competing Lead wins the guarded link", async () => {
    await channelAccount(prisma, "tenant-link-race", "account-link-race")
    await prisma.company.create({
      data: { id: "company-link-race-winner", tenantId: "tenant-link-race", dedupKey: "winner", name: "Winner", normalizedName: "winner", sourceIds: [] },
    })
    await prisma.contact.create({
      data: { id: "contact-link-race-winner", tenantId: "tenant-link-race", dedupKey: "winner", companyId: "company-link-race-winner", fullName: "Winner", sourceIds: [] },
    })
    await prisma.lead.create({
      data: {
        id: "lead-link-race-winner",
        tenantId: "tenant-link-race",
        dedupKey: "winner",
        companyId: "company-link-race-winner",
        contactId: "contact-link-race-winner",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    await prisma.conversation.create({
      data: { id: "conversation-link-race", tenantId: "tenant-link-race", channel: "email", externalThreadId: "thread:link-race" },
    })
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER inject_competing_lead AFTER INSERT ON Contact
      WHEN NEW.tenantId = 'tenant-link-race'
      BEGIN
        UPDATE Conversation SET leadId = 'lead-link-race-winner'
        WHERE id = 'conversation-link-race';
      END
    `)
    const classification = await acceptedClassification(
      prisma,
      "tenant-link-race",
      "account-link-race",
      "702",
      "buyer@link-race.example",
    )
    const before = await crmCounts(prisma, "tenant-link-race")

    try {
      const result = await createPrismaInboundEmailRepository(prisma).persistInboundMessage({
        tenantId: "tenant-link-race",
        channelAccountId: "account-link-race",
        conversationId: "conversation-link-race",
        message: email({
          uid: "702",
          rfcMessageId: "<702@link-race.example>",
          fromAddress: "buyer@link-race.example",
        }),
        classification,
      })
      expect(result.identityResolution).toMatchObject({ status: "ambiguous", reason: "conflicting_identity" })
      expect(result.identityResolution).toMatchObject({
        possibleMatches: [{
          basis: "existing_linkage",
          leadId: "lead-link-race-winner",
        }],
      })
      await expectPersistedCandidates(
        prisma,
        "tenant-link-race",
        (result.identityResolution as { possibleMatches: PossibleIdentityMatch[] }).possibleMatches,
      )
      expect(await crmCounts(prisma, "tenant-link-race")).toEqual(before)
      expect(await prisma.message.count({ where: { tenantId: "tenant-link-race" } })).toBe(1)
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS inject_competing_lead")
    }
  })

  it("rolls back domain-claim contention and preserves both accepted messages as ambiguous", async () => {
    await channelAccount(prisma, "tenant-domain-race", "account-domain-race")
    await prisma.company.create({
      data: { id: "company-domain-race-winner", tenantId: "tenant-domain-race", dedupKey: "domain-winner", name: "Winner", normalizedName: "winner", sourceIds: [] },
    })
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER inject_domain_claim AFTER INSERT ON Company
      WHEN NEW.tenantId = 'tenant-domain-race'
      BEGIN
        INSERT INTO CompanyDomain (
          id, tenantId, companyId, domain, normalizedDomain, verificationStatus,
          verificationSource, createdAt, updatedAt
        ) VALUES (
          'domain-race-trigger', 'tenant-domain-race', 'company-domain-race-winner', 'race-domain.example',
          'race-domain.example', 'unverified', 'race', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        );
      END
    `)
    const classifications = await Promise.all([
      acceptedClassification(prisma, "tenant-domain-race", "account-domain-race", "703", "first@race-domain.example"),
      acceptedClassification(prisma, "tenant-domain-race", "account-domain-race", "704", "second@race-domain.example"),
    ])
    const before = await crmCounts(prisma, "tenant-domain-race")

    try {
      const settled = await Promise.allSettled([
        createPrismaInboundEmailRepository(prisma).persistInboundMessage({
          tenantId: "tenant-domain-race",
          channelAccountId: "account-domain-race",
          message: email({ uid: "703", rfcMessageId: "<703@race-domain.example>", fromAddress: "first@race-domain.example" }),
          classification: classifications[0],
        }),
        createPrismaInboundEmailRepository(prisma).persistInboundMessage({
          tenantId: "tenant-domain-race",
          channelAccountId: "account-domain-race",
          message: email({ uid: "704", rfcMessageId: "<704@race-domain.example>", fromAddress: "second@race-domain.example" }),
          classification: classifications[1],
        }),
      ])

      expect(settled).toEqual([
        expect.objectContaining({ status: "fulfilled", value: expect.objectContaining({ identityResolution: expect.objectContaining({
          status: "ambiguous",
          possibleMatches: [{ basis: "domain_claim", companyId: "company-domain-race-winner" }],
        }) }) }),
        expect.objectContaining({ status: "fulfilled", value: expect.objectContaining({ identityResolution: expect.objectContaining({
          status: "ambiguous",
          possibleMatches: [{ basis: "domain_claim", companyId: "company-domain-race-winner" }],
        }) }) }),
      ])
      for (const item of settled) {
        if (item.status === "fulfilled" && item.value.identityResolution?.status === "ambiguous") {
          await expectPersistedCandidates(
            prisma,
            "tenant-domain-race",
            item.value.identityResolution.possibleMatches,
          )
        }
      }
      expect(await crmCounts(prisma, "tenant-domain-race")).toEqual(before)
      expect(await prisma.message.count({ where: { tenantId: "tenant-domain-race" } })).toBe(2)
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS inject_domain_claim")
    }
  })

  it("recovers a duplicate mailbox UID when concurrent requests both enter rollback retry", async () => {
    await channelAccount(prisma, "tenant-rollback-duplicate", "account-rollback-duplicate")
    await prisma.company.create({
      data: {
        id: "company-rollback-duplicate-winner",
        tenantId: "tenant-rollback-duplicate",
        dedupKey: "rollback-duplicate-winner",
        name: "Winner",
        normalizedName: "winner",
        sourceIds: [],
      },
    })
    await prisma.contact.create({
      data: {
        id: "contact-rollback-duplicate-winner",
        tenantId: "tenant-rollback-duplicate",
        dedupKey: "rollback-duplicate-winner",
        companyId: "company-rollback-duplicate-winner",
        fullName: "Winner",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "lead-rollback-duplicate-winner",
        tenantId: "tenant-rollback-duplicate",
        dedupKey: "rollback-duplicate-winner",
        companyId: "company-rollback-duplicate-winner",
        contactId: "contact-rollback-duplicate-winner",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    await prisma.conversation.create({
      data: {
        id: "conversation-rollback-duplicate",
        tenantId: "tenant-rollback-duplicate",
        channel: "email",
        externalThreadId: "thread:rollback-duplicate",
      },
    })
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER inject_duplicate_competing_lead AFTER INSERT ON Contact
      WHEN NEW.tenantId = 'tenant-rollback-duplicate'
      BEGIN
        UPDATE Conversation SET leadId = 'lead-rollback-duplicate-winner'
        WHERE id = 'conversation-rollback-duplicate';
      END
    `)
    const classification = await acceptedClassification(
      prisma,
      "tenant-rollback-duplicate",
      "account-rollback-duplicate",
      "705",
      "buyer@rollback-duplicate.example",
    )
    const repository = createPrismaInboundEmailRepository(prisma)
    const input = {
      tenantId: "tenant-rollback-duplicate",
      channelAccountId: "account-rollback-duplicate",
      conversationId: "conversation-rollback-duplicate",
      message: email({
        uid: "705",
        rfcMessageId: "<705@rollback-duplicate.example>",
        fromAddress: "buyer@rollback-duplicate.example",
      }),
      classification,
    }

    try {
      const settled = await Promise.allSettled([
        repository.persistInboundMessage(input),
        repository.persistInboundMessage(input),
      ])

      expect(settled.every((item) => item.status === "fulfilled")).toBe(true)
      const values = settled.flatMap((item) => item.status === "fulfilled" ? [item.value] : [])
      expect(values).toHaveLength(2)
      expect(new Set(values.map((item) => item.conversationId))).toEqual(
        new Set(["conversation-rollback-duplicate"]),
      )
      expect(values.map((item) => item.identityResolution)).toEqual([
        expect.objectContaining({
          status: "ambiguous",
          possibleMatches: [{ basis: "existing_linkage", leadId: "lead-rollback-duplicate-winner" }],
        }),
        expect.objectContaining({
          status: "ambiguous",
          possibleMatches: [{ basis: "existing_linkage", leadId: "lead-rollback-duplicate-winner" }],
        }),
      ])
      for (const value of values) {
        if (value.identityResolution?.status === "ambiguous") {
          await expectPersistedCandidates(
            prisma,
            "tenant-rollback-duplicate",
            value.identityResolution.possibleMatches,
          )
        }
      }
      expect(await prisma.message.count({
        where: {
          tenantId: "tenant-rollback-duplicate",
          channelAccountId: "account-rollback-duplicate",
          mailboxUid: "705",
        },
      })).toBe(1)
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS inject_duplicate_competing_lead")
    }
  })

  it("applies duplicate-message recovery to the forced rollback attempt", async () => {
    const resolution: Extract<EmailIdentityResolution, { status: "ambiguous" }> = {
      status: "ambiguous",
      reason: "conflicting_identity",
      normalizedEmail: "buyer@forced-retry.example",
      possibleMatches: [],
    }
    let attempts = 0
    let markedConversationId = ""
    const duplicate = new Prisma.PrismaClientKnownRequestError("duplicate mailbox UID", {
      code: "P2002",
      clientVersion: "test",
    })
    const fakePrisma = {
      $transaction: async () => {
        attempts += 1
        if (attempts === 1) throw new EmailIdentityRollbackError(resolution)
        throw duplicate
      },
      message: {
        findFirst: async () => ({ conversationId: "conversation-forced-retry" }),
      },
      conversation: {
        updateMany: async ({ where }: { where: { id: string } }) => {
          markedConversationId = where.id
          return { count: 1 }
        },
      },
    } as unknown as PrismaClient

    const result = await createPrismaInboundEmailRepository(fakePrisma).persistInboundMessage({
      tenantId: "tenant-forced-retry",
      channelAccountId: "account-forced-retry",
      message: email({
        uid: "706",
        rfcMessageId: "<706@forced-retry.example>",
        fromAddress: "buyer@forced-retry.example",
      }),
    })

    expect(attempts).toBe(2)
    expect(markedConversationId).toBe("conversation-forced-retry")
    expect(result).toEqual({
      conversationId: "conversation-forced-retry",
      inserted: false,
      identityResolution: resolution,
    })
  })

  it("maps LinkedIn-channel message attachments into the live conversation DTO", async () => {
    const repository = createPrismaInboundEmailRepository(prisma)
    await prisma.company.create({
      data: {
        id: "linkedin-attachment-company",
        tenantId: "default",
        dedupKey: "linkedin-attachment-company",
        name: "CRM LinkedIn Company",
        normalizedName: "crm linkedin company",
        sourceIds: [],
      },
    })
    await prisma.contact.create({
      data: {
        id: "linkedin-attachment-contact",
        tenantId: "default",
        dedupKey: "linkedin-attachment-contact",
        companyId: "linkedin-attachment-company",
        fullName: "Morgan CRM",
        title: "Buyer",
        linkedinUrl: "https://www.linkedin.com/in/morgan-chen",
        sourceIds: [],
      },
    })
    await prisma.lead.create({
      data: {
        id: "linkedin-attachment-lead",
        tenantId: "default",
        dedupKey: "linkedin-attachment-lead",
        companyId: "linkedin-attachment-company",
        contactId: "linkedin-attachment-contact",
        sourceIds: [],
        evidenceIds: [],
        scores: {},
      },
    })
    const conversation = await prisma.conversation.create({
      data: {
        id: "linkedin-attachment-conversation",
        tenantId: "default",
        leadId: "linkedin-attachment-lead",
        channel: "linkedin",
        externalThreadId: "linkedin-thread-attachments",
        customerName: "待补全联系人",
        customerCompany: "Stale LinkedIn Company",
        customerHandle: "https://www.linkedin.com/in/morgan-chen",
        subject: "LinkedIn 会话",
      },
    })
    const message = await prisma.message.create({
      data: {
        id: "linkedin-attachment-message",
        tenantId: "default",
        conversationId: conversation.id,
        channel: "linkedin",
        direction: "incoming",
        fromName: "Morgan Chen",
        originalText: "请看附图",
        providerMessageId: "EVT_IMG",
        status: "received",
      },
    })
    await prisma.attachment.create({
      data: {
        tenantId: "default",
        messageId: message.id,
        fileName: "linkedin-photo.png",
        mimeType: "image/png",
        size: 1234,
        storagePath: "abc/linkedin-photo.png",
      },
    })

    const record = await repository.findLiveConversation("default", conversation.id)
    expect(record).toMatchObject({
      channel: "linkedin",
      leadId: "linkedin-attachment-lead",
      customerName: "Morgan CRM",
      customerCompany: "CRM LinkedIn Company",
      customerHandle: "https://www.linkedin.com/in/morgan-chen",
    })
    expect(record?.messages).toHaveLength(1)
    expect(record?.messages[0]?.attachment).toEqual({
      name: "linkedin-photo.png",
      size: 1234,
      mimeType: "image/png",
      url: expect.stringMatching(/^\/api\/v1\/attachments\/.+\/content$/),
    })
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
    classificationMetadata: {
      senderAddress: "postmaster@szyqai.com",
      subject: "Aivoya E2E",
      normalizedSubject: "aivoya e2e",
      rfcMessageId: "<root@szyqai.com>",
      inReplyTo: "",
      references: [],
      headers: {},
    },
    text: "Please send the catalog.",
    receivedAt: new Date("2026-07-29T01:00:00.000Z"),
    attachments: [],
    ...overrides,
  }
}

async function channelAccount(
  prisma: PrismaClient,
  tenantId: string,
  id: string,
  domain = "example.com",
) {
  return prisma.channelAccount.create({
    data: {
      id,
      tenantId,
      provider: "alibaba-mail",
      email: `${id}@${domain}`,
      username: `${id}@${domain}`,
      encryptedSecret: "encrypted",
    },
  })
}

async function acceptedClassification(
  prisma: PrismaClient,
  tenantId: string,
  channelAccountId: string,
  uid: string,
  senderAddress: string,
) {
  const ingest = await prisma.emailIngest.create({
    data: {
      tenantId,
      channelAccountId,
      mailboxName: "INBOX",
      uidValidity: "9001",
      mailboxUid: uid,
      senderAddress,
      subject: "RFQ",
      retentionExpiresAt: new Date("2026-08-30T00:00:00.000Z"),
    },
  })
  const decision = await prisma.emailClassificationDecision.create({
    data: {
      tenantId,
      emailIngestId: ingest.id,
      category: "new_lead",
      confidence: 0.99,
      route: "accepted",
      reasonCodes: ["sales_subject_detected"],
      evidenceReferences: ["metadata:normalizedSubject"],
      ruleVersion: "sales-mail-rules/v1",
    },
  })
  return { emailIngestId: ingest.id, decisionId: decision.id }
}

async function crmCounts(prisma: PrismaClient, tenantId: string) {
  const [companies, contacts, leads, domains] = await Promise.all([
    prisma.company.count({ where: { tenantId } }),
    prisma.contact.count({ where: { tenantId } }),
    prisma.lead.count({ where: { tenantId } }),
    prisma.companyDomain.count({ where: { tenantId } }),
  ])
  return { companies, contacts, leads, domains }
}

async function expectPersistedCandidates(
  prisma: PrismaClient,
  tenantId: string,
  candidates: PossibleIdentityMatch[],
) {
  for (const candidate of candidates) {
    if (candidate.companyId) {
      await expect(prisma.company.count({
        where: { tenantId, id: candidate.companyId },
      })).resolves.toBe(1)
    }
    if (candidate.contactId) {
      await expect(prisma.contact.count({
        where: { tenantId, id: candidate.contactId },
      })).resolves.toBe(1)
    }
    if (candidate.leadId) {
      await expect(prisma.lead.count({
        where: { tenantId, id: candidate.leadId },
      })).resolves.toBe(1)
    }
  }
}
