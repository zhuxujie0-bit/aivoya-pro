import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { CrmRepositoryError } from "./crm-api"
import { createPrismaCrmActionRepository } from "./crm-prisma-repository"

describe("Prisma CRM-lite action repository", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-crm-actions-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const migrationClient = createClient({ url: databaseUrl })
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
    await migrationClient.executeMultiple(`${baseline}\n${inbound}\n${whatsapp}\n${crm}\n${hardening}\n${sendJournal}\n${emailIdempotency}\n${authenticationSafety}\n${manualAudit}\n${companySocialLinks}`)
    migrationClient.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it("builds a tenant-scoped 360 view with safe message and attachment metadata", async () => {
    await seedLead(prisma, "tenant-360", "lead-360")
    await seedLead(prisma, "tenant-other-360", "lead-other-360")
    await prisma.conversation.create({
      data: {
        id: "conversation-360",
        tenantId: "tenant-360",
        leadId: "lead-360",
        channel: "email",
        externalThreadId: "thread-360",
        subject: "Request for Widget A",
        salesCategory: "customer_buyer",
      },
    })
    await prisma.message.create({
      data: {
        id: "message-360",
        tenantId: "tenant-360",
        conversationId: "conversation-360",
        direction: "incoming",
        originalText: "Please quote Widget A\nwith delivery to Shanghai.",
      },
    })
    await prisma.attachment.create({
      data: {
        id: "attachment-360",
        tenantId: "tenant-360",
        messageId: "message-360",
        fileName: "drawing.pdf",
        mimeType: "application/pdf",
        size: 421,
        storagePath: "/secret/private/drawing.pdf",
      },
    })
    await prisma.interactionEvent.create({
      data: {
        id: "touch-360",
        tenantId: "tenant-360",
        leadId: "lead-360",
        channel: "email",
        type: "replied",
        meta: { rawProviderError: "must-not-leak" },
      },
    })

    const view = await createPrismaCrmActionRepository(prisma).customer360("tenant-360", "lead-360")

    expect(view.lead.id).toBe("lead-360")
    expect(view.conversations[0].messages[0]).toMatchObject({
      summary: "Please quote Widget A with delivery to Shanghai.",
      attachments: [{ name: "drawing.pdf", mimeType: "application/pdf", size: 421 }],
    })
    expect(JSON.stringify(view)).not.toContain("storagePath")
    expect(JSON.stringify(view)).not.toContain("rawProviderError")
    await expect(
      createPrismaCrmActionRepository(prisma).customer360("tenant-other-360", "lead-360"),
    ).rejects.toMatchObject({ code: "not_found" })
  })

  it("caps Customer 360 conversations, messages, and attachments with truncation metadata", async () => {
    const tenantId = "tenant-360-bounds"
    const leadId = "lead-360-bounds"
    await seedLead(prisma, tenantId, leadId)
    const conversations = Array.from({ length: 51 }, (_, index) => ({
      id: `bounded-conversation-${index}`,
      tenantId,
      leadId,
      channel: "email",
      externalThreadId: `bounded-thread-${index}`,
      salesCategory: "customer_buyer",
      lastMessageAt: new Date(Date.UTC(2026, 6, 31, 12, 0, 0) - index * 1_000),
    }))
    await prisma.conversation.createMany({ data: conversations })
    await prisma.quoteTask.create({
      data: {
        id: "bounded-older-conversation-quote",
        tenantId,
        leadId,
        sourceConversationId: conversations[50].id,
        requestedProducts: ["Legacy Widget"],
      },
    })
    const messages = Array.from({ length: 501 }, (_, index) => ({
      id: `bounded-message-${index}`,
      tenantId,
      conversationId: conversations[0].id,
      direction: "incoming",
      originalText: `bounded message ${index}`,
      createdAt: new Date(Date.UTC(2026, 6, 31, 12, 0, 0) - index),
    }))
    await prisma.message.createMany({ data: messages })
    await prisma.attachment.createMany({
      data: Array.from({ length: 501 }, (_, index) => ({
        id: `bounded-attachment-${index}`,
        tenantId,
        messageId: messages[0].id,
        fileName: `drawing-${index}.pdf`,
        mimeType: "application/pdf",
        size: index + 1,
        storagePath: `/private/${index}`,
      })),
    })

    const view = await createPrismaCrmActionRepository(prisma).customer360(tenantId, leadId)

    expect(view.conversations).toHaveLength(50)
    expect(view.conversations.flatMap((conversation) => conversation.messages)).toHaveLength(500)
    expect(view.conversations.flatMap((conversation) =>
      conversation.messages.flatMap((message) => message.attachments))).toHaveLength(500)
    expect(view.dataWindow).toEqual({
      limits: { conversations: 50, messages: 500, attachments: 500 },
      truncated: { conversations: true, messages: true, attachments: true },
    })
  })

  it("keeps nullable scores and sanitized semantics while excluding filtered conversations", async () => {
    const tenantId = "tenant-360-safety"
    const leadId = "lead-360-safety"
    await seedLead(prisma, tenantId, leadId)
    await prisma.leadScoreSnapshot.create({
      data: {
        id: "score-360-safety",
        tenantId,
        leadId,
        credibilityScore: null,
        maturityScore: null,
        priorityScore: null,
        conversionProbability: null,
        conversionState: "uncalibrated",
        evidenceReferences: {
          messageIds: ["safe-message-id"],
          rawProviderError: "provider database password",
        },
        reasons: [],
        warnings: [],
      },
    })
    await prisma.leadSemanticAnalysis.create({
      data: {
        id: "semantic-360-safety",
        tenantId,
        leadId,
        signals: {
          values: [{ reason: "Buyer requested a quote", strength: 0.8 }],
          body: "filtered body must not leak",
          credential: "smtp-secret",
        },
        evidenceReferences: { messageIds: ["safe-message-id"] },
        warnings: [],
      },
    })
    await prisma.conversation.create({
      data: {
        id: "excluded-conversation-360",
        tenantId,
        leadId,
        channel: "email",
        externalThreadId: "excluded-thread-360",
        salesCategory: "marketing_newsletter",
        subject: "Filtered newsletter",
      },
    })
    await prisma.message.create({
      data: {
        id: "excluded-message-360",
        tenantId,
        conversationId: "excluded-conversation-360",
        direction: "incoming",
        originalText: "EXCLUDED_BODY_SENTINEL",
      },
    })

    const view = await createPrismaCrmActionRepository(prisma).customer360(tenantId, leadId)
    const serialized = JSON.stringify(view)

    expect(view.lead.currentScore).toMatchObject({
      credibility: null,
      maturity: null,
      priority: null,
      conversionProbability: null,
      conversionState: "uncalibrated",
    })
    expect(view.scoreHistory[0]).toMatchObject({
      credibility: null,
      maturity: null,
      priority: null,
    })
    expect(view.semanticAnalyses[0].signals).toEqual({
      values: [{ reason: "Buyer requested a quote", strength: 0.8 }],
    })
    expect(view.conversations).toEqual([])
    expect(serialized).not.toContain("EXCLUDED_BODY_SENTINEL")
    expect(serialized).not.toContain("smtp-secret")
    expect(serialized).not.toContain("provider database password")
  })

  it("persists normalized real workspace members and rejects conflicting reprovisioning", async () => {
    const repository = createPrismaCrmActionRepository(prisma)
    const first = await repository.createWorkspaceMember({
      tenantId: "tenant-members",
      email: "Owner@Example.COM",
      displayName: "Owner",
      role: "admin",
    })
    const retry = await repository.createWorkspaceMember({
      tenantId: "tenant-members",
      email: " owner@example.com ",
      displayName: "Owner",
      role: "admin",
    })

    expect(retry).toEqual(first)
    await expect(repository.listWorkspaceMembers("tenant-members")).resolves.toEqual([first])
    await expect(repository.createWorkspaceMember({
      tenantId: "tenant-members",
      email: "owner@example.com",
      displayName: "Different Owner",
      role: "member",
    })).rejects.toBeInstanceOf(CrmRepositoryError)
  })

  it("recognizes a legacy mixed-case member email instead of creating a duplicate", async () => {
    await prisma.workspaceMember.create({
      data: {
        id: "member-legacy-case",
        tenantId: "tenant-members-legacy",
        email: "Legacy.Owner@Example.COM",
        displayName: "Legacy Owner",
        role: "member",
        status: "active",
      },
    })

    const member = await createPrismaCrmActionRepository(prisma).createWorkspaceMember({
      tenantId: "tenant-members-legacy",
      email: "legacy.owner@example.com",
      displayName: "Legacy Owner",
      role: "member",
    })

    expect(member.id).toBe("member-legacy-case")
    expect(await prisma.workspaceMember.count({ where: { tenantId: "tenant-members-legacy" } })).toBe(1)
  })

  it("creates one transactional quote task and score trigger across retries", async () => {
    await seedLead(prisma, "tenant-quote", "lead-quote")
    await seedMember(prisma, "tenant-quote", "member-quote")
    await prisma.conversation.create({
      data: {
        id: "conversation-quote",
        tenantId: "tenant-quote",
        leadId: "lead-quote",
        channel: "email",
        externalThreadId: "thread-quote",
      },
    })
    const repository = createPrismaCrmActionRepository(prisma)
    const input = {
      tenantId: "tenant-quote",
      leadId: "lead-quote",
      ownerMemberId: "member-quote",
      sourceConversationId: "conversation-quote",
      requestedProducts: ["Widget A"],
      dueAt: new Date("2026-08-07T00:00:00.000Z"),
      notes: "Prepare FOB quote",
      idempotencyKey: "quote-key",
    }

    const first = await repository.createQuoteTask(input)
    const retry = await repository.createQuoteTask(input)

    expect(retry).toEqual(first)
    expect(await prisma.quoteTask.count({ where: { tenantId: "tenant-quote" } })).toBe(1)
    expect(await prisma.leadScoreJob.count({ where: { tenantId: "tenant-quote" } })).toBe(1)
    await expect(repository.createQuoteTask({
      ...input,
      requestedProducts: ["Changed product"],
    })).rejects.toMatchObject({ code: "idempotency_conflict" })
    expect(await prisma.quoteTask.count({ where: { tenantId: "tenant-quote" } })).toBe(1)

    await prisma.workspaceMember.update({
      where: { id: "member-quote" },
      data: { status: "inactive" },
    })
    await expect(repository.createQuoteTask(input)).resolves.toEqual(first)
  })

  it("converges concurrent quote retries on one committed task", async () => {
    await seedLead(prisma, "tenant-quote-race", "lead-quote-race")
    const repository = createPrismaCrmActionRepository(prisma)
    const request = () => repository.createQuoteTask({
      tenantId: "tenant-quote-race",
      leadId: "lead-quote-race",
      ownerMemberId: null,
      sourceConversationId: null,
      requestedProducts: ["Widget"],
      dueAt: null,
      notes: "",
      idempotencyKey: "quote-race-key",
    })

    const [first, second] = await Promise.all([request(), request()])

    expect(second).toEqual(first)
    expect(await prisma.quoteTask.count({ where: { tenantId: "tenant-quote-race" } })).toBe(1)
    expect(await prisma.leadScoreJob.count({ where: { tenantId: "tenant-quote-race" } })).toBe(1)
  })

  it("does not expose cross-tenant quote owners through customer 360", async () => {
    await seedLead(prisma, "tenant-360-owner", "lead-360-owner")
    await seedMember(prisma, "tenant-other-owner", "member-other-owner")
    await prisma.quoteTask.create({
      data: {
        id: "quote-cross-owner",
        tenantId: "tenant-360-owner",
        leadId: "lead-360-owner",
        ownerMemberId: "member-other-owner",
        requestedProducts: ["Widget"],
      },
    })

    await expect(
      createPrismaCrmActionRepository(prisma).customer360("tenant-360-owner", "lead-360-owner"),
    ).rejects.toMatchObject({ code: "conflict" })
  })

  it("rolls back quote creation when the conversation belongs to another lead", async () => {
    await seedLead(prisma, "tenant-quote-rollback", "lead-quote-rollback")
    await seedLead(prisma, "tenant-quote-rollback", "lead-quote-other")
    await prisma.conversation.create({
      data: {
        id: "conversation-quote-other",
        tenantId: "tenant-quote-rollback",
        leadId: "lead-quote-other",
        channel: "email",
        externalThreadId: "thread-quote-other",
      },
    })

    await expect(createPrismaCrmActionRepository(prisma).createQuoteTask({
      tenantId: "tenant-quote-rollback",
      leadId: "lead-quote-rollback",
      ownerMemberId: null,
      sourceConversationId: "conversation-quote-other",
      requestedProducts: ["Widget"],
      dueAt: null,
      notes: "",
      idempotencyKey: "rollback-key",
    })).rejects.toMatchObject({ code: "conversation_not_found" })
    expect(await prisma.quoteTask.count({ where: { tenantId: "tenant-quote-rollback" } })).toBe(0)
    expect(await prisma.leadScoreJob.count({ where: { tenantId: "tenant-quote-rollback" } })).toBe(0)
  })

  it("rolls back a quote when durable score enqueue fails", async () => {
    const tenantId = "tenant-quote-score-rollback"
    const leadId = "lead-quote-score-rollback"
    await seedLead(prisma, tenantId, leadId)
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER reject_quote_score BEFORE INSERT ON LeadScoreJob
      WHEN NEW.tenantId = '${tenantId}'
      BEGIN
        SELECT RAISE(ABORT, 'forced score enqueue failure');
      END
    `)
    try {
      await expect(createPrismaCrmActionRepository(prisma).createQuoteTask({
        tenantId,
        leadId,
        ownerMemberId: null,
        sourceConversationId: null,
        requestedProducts: ["Widget"],
        dueAt: null,
        notes: "",
        idempotencyKey: "score-rollback-key",
      })).rejects.toThrow()
      expect(await prisma.quoteTask.count({ where: { tenantId } })).toBe(0)
      expect(await prisma.leadScoreJob.count({ where: { tenantId } })).toBe(0)
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS reject_quote_score")
    }
  })

  it("assigns active members transactionally, records immutable history, and no-ops same owner", async () => {
    await seedLead(prisma, "tenant-assignment", "lead-assignment")
    await seedMember(prisma, "tenant-assignment", "member-assignment")
    await seedMember(prisma, "tenant-assignment", "member-inactive", "inactive")
    const repository = createPrismaCrmActionRepository(prisma)
    const first = await repository.assignOwner({
      tenantId: "tenant-assignment",
      leadId: "lead-assignment",
      ownerMemberId: "member-assignment",
      actorMemberId: null,
      reason: "manual_assignment",
      idempotencyKey: "assign-key",
    })
    const sameOwner = await repository.assignOwner({
      tenantId: "tenant-assignment",
      leadId: "lead-assignment",
      ownerMemberId: "member-assignment",
      actorMemberId: null,
      reason: "manual_assignment",
      idempotencyKey: "another-key",
    })

    expect(first.assignmentId).toEqual(expect.any(String))
    expect(sameOwner.assignmentId).toEqual(expect.any(String))
    expect(await prisma.assignmentHistory.count({ where: { tenantId: "tenant-assignment" } })).toBe(2)
    await prisma.workspaceMember.update({
      where: { id: "member-assignment" },
      data: { status: "inactive" },
    })
    await expect(repository.assignOwner({
      tenantId: "tenant-assignment",
      leadId: "lead-assignment",
      ownerMemberId: "member-assignment",
      actorMemberId: null,
      reason: "manual_assignment",
      idempotencyKey: "assign-key",
    })).resolves.toMatchObject({ assignmentId: first.assignmentId })
    await expect(repository.assignOwner({
      tenantId: "tenant-assignment",
      leadId: "lead-assignment",
      ownerMemberId: "member-inactive",
      actorMemberId: null,
      reason: "manual_assignment",
      idempotencyKey: "inactive-key",
    })).rejects.toMatchObject({ code: "member_inactive" })
  })

  it("durably consumes a same-owner idempotency key across intervening assignments", async () => {
    const tenantId = "tenant-assignment-noop"
    const leadId = "lead-assignment-noop"
    await seedLead(prisma, tenantId, leadId)
    await seedMember(prisma, tenantId, "member-noop-a")
    await seedMember(prisma, tenantId, "member-noop-b")
    const repository = createPrismaCrmActionRepository(prisma)
    await repository.assignOwner({
      tenantId,
      leadId,
      ownerMemberId: "member-noop-a",
      actorMemberId: null,
      reason: "initial",
      idempotencyKey: "initial-key",
    })
    const noOp = await repository.assignOwner({
      tenantId,
      leadId,
      ownerMemberId: "member-noop-a",
      actorMemberId: null,
      reason: "confirmed",
      idempotencyKey: "durable-noop-key",
    })
    await repository.assignOwner({
      tenantId,
      leadId,
      ownerMemberId: "member-noop-b",
      actorMemberId: null,
      reason: "intervening",
      idempotencyKey: "intervening-key",
    })

    const replay = await repository.assignOwner({
      tenantId,
      leadId,
      ownerMemberId: "member-noop-a",
      actorMemberId: null,
      reason: "confirmed",
      idempotencyKey: "durable-noop-key",
    })

    expect(noOp.assignmentId).toEqual(expect.any(String))
    expect(replay).toEqual(noOp)
    await expect(prisma.lead.findUniqueOrThrow({
      where: { id: leadId },
      select: { ownerMemberId: true },
    })).resolves.toEqual({ ownerMemberId: "member-noop-b" })
    await expect(repository.assignOwner({
      tenantId,
      leadId,
      ownerMemberId: "member-noop-b",
      actorMemberId: null,
      reason: "changed payload",
      idempotencyKey: "durable-noop-key",
    })).rejects.toMatchObject({ code: "idempotency_conflict" })
    await expect(repository.assignOwner({
      tenantId,
      leadId,
      ownerMemberId: "member-does-not-exist",
      actorMemberId: null,
      reason: "changed payload",
      idempotencyKey: "durable-noop-key",
    })).rejects.toMatchObject({ code: "idempotency_conflict" })
  })

  it("returns a conflict when a concurrent owner change defeats the compare-and-set", async () => {
    let historyCreated = false
    const transaction = {
      assignmentHistory: {
        async findFirst() { return null },
        async create() {
          historyCreated = true
          throw new Error("history must not be written after a lost CAS")
        },
      },
      workspaceMember: {
        async findFirst() {
          return {
            id: "member-cas",
            tenantId: "tenant-cas",
            email: "member-cas@example.test",
            displayName: "CAS owner",
            role: "member",
            status: "active",
            createdAt: new Date("2026-07-31T07:00:00.000Z"),
          }
        },
      },
      lead: {
        async findFirst() { return { id: "lead-cas", ownerMemberId: null } },
        async updateMany() { return { count: 0 } },
      },
    }
    const client = {
      async $transaction<T>(operation: (value: typeof transaction) => Promise<T>) {
        return operation(transaction)
      },
    } as unknown as PrismaClient

    await expect(createPrismaCrmActionRepository(client).assignOwner({
      tenantId: "tenant-cas",
      leadId: "lead-cas",
      ownerMemberId: "member-cas",
      actorMemberId: null,
      reason: "manual_assignment",
      idempotencyKey: "cas-key",
    })).rejects.toMatchObject({ code: "conflict" })
    expect(historyCreated).toBe(false)
  })

  it("scrubs a cross-tenant previous owner from Customer 360 assignment history", async () => {
    const tenantId = "tenant-assignment-history"
    const leadId = "lead-assignment-history"
    await seedLead(prisma, tenantId, leadId)
    await seedMember(prisma, tenantId, "member-history-current")
    await seedMember(prisma, "tenant-history-other", "member-history-foreign")
    await prisma.assignmentHistory.create({
      data: {
        id: "assignment-history-cross-tenant",
        tenantId,
        leadId,
        assigneeMemberId: "member-history-current",
        previousOwnerMemberId: "member-history-foreign",
        reason: "legacy",
      },
    })

    const view = await createPrismaCrmActionRepository(prisma).customer360(tenantId, leadId)

    expect(view.assignmentHistory).toEqual([
      expect.objectContaining({ previousOwnerMemberId: null }),
    ])
    expect(JSON.stringify(view)).not.toContain("member-history-foreign")
  })

  it("queues one manual rescore job per idempotency key and blocks cross-tenant leads", async () => {
    await seedLead(prisma, "tenant-rescore", "lead-rescore")
    const repository = createPrismaCrmActionRepository(prisma)
    const input = {
      tenantId: "tenant-rescore",
      leadId: "lead-rescore",
      actorMemberId: "actor-1",
      idempotencyKey: "rescore-key",
    }

    const first = await repository.rescore(input)
    const retry = await repository.rescore(input)

    expect(retry).toEqual(first)
    expect(await prisma.leadScoreJob.count({ where: { tenantId: "tenant-rescore" } })).toBe(1)
    await expect(repository.rescore({
      ...input,
      tenantId: "tenant-rescore-other",
    })).rejects.toMatchObject({ code: "not_found" })
  })
})

async function seedLead(prisma: PrismaClient, tenantId: string, leadId: string) {
  const companyId = `company:${leadId}`
  const contactId = `contact:${leadId}`
  await prisma.company.create({
    data: {
      id: companyId,
      tenantId,
      dedupKey: companyId,
      name: `${leadId} company`,
      normalizedName: `${leadId} company`,
      sourceIds: [],
    },
  })
  await prisma.contact.create({
    data: {
      id: contactId,
      tenantId,
      dedupKey: contactId,
      companyId,
      fullName: `${leadId} contact`,
      email: `${leadId}@example.test`,
      sourceIds: [],
    },
  })
  await prisma.lead.create({
    data: {
      id: leadId,
      tenantId,
      dedupKey: leadId,
      companyId,
      contactId,
      sourceIds: [],
      evidenceIds: [],
      scores: {},
    },
  })
}

async function seedMember(
  prisma: PrismaClient,
  tenantId: string,
  memberId: string,
  status = "active",
) {
  return prisma.workspaceMember.create({
    data: {
      id: memberId,
      tenantId,
      email: `${memberId}@example.test`,
      displayName: memberId,
      role: "member",
      status,
    },
  })
}
