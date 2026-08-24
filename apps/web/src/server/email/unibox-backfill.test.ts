import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import {
  cleanupUniboxRolloutData,
  createPrismaUniboxBackfill,
  type LegacyConversationClassification,
} from "./unibox-backfill"
import { createPrismaInboundEmailRepository } from "../inbound-email-prisma-repository"

describe("Unibox legacy rollout backfill", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-unibox-backfill-"))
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

  it("caps a tenant batch at 50 and resumes after its last durable cursor", async () => {
    const tenantId = "backfill-batch"
    await account(prisma, tenantId)
    await account(prisma, "backfill-other")
    for (let index = 0; index < 52; index += 1) {
      await legacyConversation(prisma, tenantId, `batch-${String(index).padStart(2, "0")}`)
    }
    await legacyConversation(prisma, "backfill-other", "batch-00")
    const classify = vi.fn(async (): Promise<LegacyConversationClassification> => accepted())
    const backfill = createPrismaUniboxBackfill(prisma, { classify })

    const first = await backfill.runBatch({ tenantId, cursor: null, limit: 500 })
    expect(first).toMatchObject({ processed: 50, failedConversationId: null, done: false })
    expect(first.cursor).toBe("batch-49")
    expect(classify).toHaveBeenCalledTimes(50)
    expect(await prisma.conversation.count({ where: { tenantId, salesCategory: "customer_buyer" } })).toBe(50)
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "batch-50" } })).toMatchObject({
      salesCategory: null,
      classificationDecisionId: null,
    })

    const second = await backfill.runBatch({ tenantId, cursor: first.cursor, limit: 50 })
    expect(second).toEqual({ processed: 2, cursor: "batch-51", failedConversationId: null, done: true })
    const duplicate = await backfill.runBatch({ tenantId, cursor: null, limit: 50 })
    expect(duplicate).toEqual({ processed: 0, cursor: null, failedConversationId: null, done: true })
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "batch-00-other" } })).toMatchObject({
      salesCategory: null,
    })
  })

  it("does not advance past a retryable failure or hide that conversation", async () => {
    const tenantId = "backfill-retry"
    await account(prisma, tenantId)
    await legacyConversation(prisma, tenantId, "retry-a")
    await legacyConversation(prisma, tenantId, "retry-b")
    await legacyConversation(prisma, tenantId, "retry-c")
    let fail = true
    const backfill = createPrismaUniboxBackfill(prisma, {
      classify: async (candidate) => {
        if (candidate.id === "retry-b" && fail) throw new Error("classifier unavailable")
        return candidate.id === "retry-b" ? excluded() : accepted()
      },
    })

    const first = await backfill.runBatch({ tenantId, cursor: null })
    expect(first).toEqual({ processed: 1, cursor: "retry-a", failedConversationId: "retry-b", done: false })
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "retry-b" } })).toMatchObject({
      salesCategory: null,
      classificationDecisionId: null,
      emailIngestId: null,
    })
    fail = false
    const restarted = await backfill.runBatch({ tenantId, cursor: first.cursor })
    expect(restarted).toEqual({ processed: 2, cursor: "retry-c", failedConversationId: null, done: true })
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "retry-b" } })).toMatchObject({
      salesCategory: "marketing_newsletter",
    })
  })

  it("keeps an unclassified legacy conversation visible until an excluded decision commits", async () => {
    const tenantId = "backfill-visibility"
    await account(prisma, tenantId)
    await legacyConversation(prisma, tenantId, "visibility-one")
    const inbound = createPrismaInboundEmailRepository(prisma)
    const failing = createPrismaUniboxBackfill(prisma, {
      classify: async () => { throw new Error("classifier unavailable") },
    })

    expect((await inbound.listLiveConversations(tenantId)).map((item) => item.id)).toContain("visibility-one")
    expect(await inbound.countLiveConversations(tenantId)).toMatchObject({ all_valid: 1, uncertain: 1 })
    await failing.runBatch({ tenantId, cursor: null })
    expect((await inbound.listLiveConversations(tenantId, "uncertain")).map((item) => item.id)).toContain("visibility-one")

    const successful = createPrismaUniboxBackfill(prisma, { classify: async () => excluded() })
    await successful.runBatch({ tenantId, cursor: null })
    expect((await inbound.listLiveConversations(tenantId)).map((item) => item.id)).not.toContain("visibility-one")
  })

  it("keeps mailbox-unrecoverable legacy mail visible and continues the bounded batch", async () => {
    const tenantId = "backfill-unrecoverable"
    await account(prisma, tenantId)
    await legacyConversation(prisma, tenantId, "unrecoverable-0", { message: false })
    await legacyConversation(prisma, tenantId, "unrecoverable-a", { recoverable: false })
    await legacyConversation(prisma, tenantId, "unrecoverable-b")
    const backfill = createPrismaUniboxBackfill(prisma, { classify: async () => excluded() })

    const result = await backfill.runBatch({ tenantId, cursor: null })

    expect(result).toEqual({ processed: 3, cursor: "unrecoverable-b", failedConversationId: null, done: true })
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "unrecoverable-0" } })).toMatchObject({
      salesCategory: "uncertain",
    })
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "unrecoverable-a" } })).toMatchObject({
      salesCategory: "uncertain",
      leadLinkStatus: "unlinked",
    })
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "unrecoverable-b" } })).toMatchObject({
      salesCategory: "marketing_newsletter",
    })
    expect(await prisma.emailIngest.findFirstOrThrow({
      where: { tenantId, mailboxUid: "unrecoverable-a" },
    })).toMatchObject({
      sourceState: "expired",
      uidValidity: "legacy-unrecoverable/v1",
    })
  })

  it("is idempotent under concurrent duplicate runners", async () => {
    const tenantId = "backfill-concurrent"
    await account(prisma, tenantId)
    await legacyConversation(prisma, tenantId, "concurrent-one")
    const firstRunner = createPrismaUniboxBackfill(prisma, { classify: async () => accepted() })
    const secondRunner = createPrismaUniboxBackfill(prisma, { classify: async () => accepted() })

    const results = await Promise.all([
      firstRunner.runBatch({ tenantId, cursor: null }),
      secondRunner.runBatch({ tenantId, cursor: null }),
    ])
    expect(results.reduce((sum, result) => sum + result.processed, 0)).toBeLessThanOrEqual(2)
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: "concurrent-one" } })
    expect(conversation.classificationDecisionId).toBeTruthy()
    expect(await prisma.emailIngest.count({ where: { tenantId } })).toBe(1)
    expect(await prisma.emailClassificationDecision.count({ where: { tenantId } })).toBe(1)
  })

  it("preserves finite legacy scores including real zero without inventing conversion", async () => {
    const tenantId = "backfill-scores"
    await account(prisma, tenantId)
    await legacyConversation(prisma, tenantId, "score-zero", {
      scores: { credibility: 0, maturity: 0, priority: 0 },
    })
    await legacyConversation(prisma, tenantId, "score-valid", {
      scores: { credibility: 81, maturity: 72.5, priority: 63 },
    })
    await legacyConversation(prisma, tenantId, "score-missing", { scores: null })
    await legacyConversation(prisma, tenantId, "score-malformed", {
      scores: { credibility: "90", maturity: null, priority: 101, conversion: 95 },
    })
    const backfill = createPrismaUniboxBackfill(prisma, { classify: async () => accepted() })

    await backfill.runBatch({ tenantId, cursor: null })

    const zero = await prisma.lead.findUniqueOrThrow({ where: { id: "lead-score-zero" } })
    expect(zero).toMatchObject({
      currentCredibilityScore: 0,
      currentMaturityScore: 0,
      currentPriorityScore: 0,
      conversionProbability: null,
      conversionState: "uncalibrated",
    })
    const valid = await prisma.lead.findUniqueOrThrow({ where: { id: "lead-score-valid" } })
    expect(valid).toMatchObject({
      currentCredibilityScore: 81,
      currentMaturityScore: 72.5,
      currentPriorityScore: 63,
      conversionProbability: null,
      conversionState: "uncalibrated",
    })
    expect(await prisma.leadScoreSnapshot.count({ where: { tenantId, leadId: "lead-score-zero" } })).toBe(1)
    expect(await prisma.leadScoreSnapshot.count({ where: { tenantId, leadId: "lead-score-valid" } })).toBe(1)
    expect(await prisma.leadScoreSnapshot.count({ where: { tenantId, leadId: "lead-score-missing" } })).toBe(0)
    expect(await prisma.leadScoreSnapshot.count({ where: { tenantId, leadId: "lead-score-malformed" } })).toBe(0)

    await backfill.runBatch({ tenantId, cursor: null })
    expect(await prisma.leadScoreSnapshot.count({ where: { tenantId } })).toBe(2)
  })

  it("rolls back decision, visibility, and score projection together on a commit failure", async () => {
    const tenantId = "backfill-rollback"
    await account(prisma, tenantId)
    await legacyConversation(prisma, tenantId, "rollback-one", {
      scores: { credibility: 55, maturity: 44, priority: 33 },
    })
    const backfill = createPrismaUniboxBackfill(prisma, {
      classify: async () => accepted(),
      commitGuard: async () => { throw new Error("simulated transaction failure") },
    })

    await expect(backfill.runBatch({ tenantId, cursor: null })).resolves.toEqual({
      processed: 0,
      cursor: null,
      failedConversationId: "rollback-one",
      done: false,
    })
    expect(await prisma.emailIngest.count({ where: { tenantId } })).toBe(0)
    expect(await prisma.emailClassificationDecision.count({ where: { tenantId } })).toBe(0)
    expect(await prisma.leadScoreSnapshot.count({ where: { tenantId } })).toBe(0)
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "rollback-one" } })).toMatchObject({
      salesCategory: null,
      classificationDecisionId: null,
    })
  })

  it("retains tombstones, linked decisions, and current scores while bounding safe orphan and terminal-job cleanup", async () => {
    const tenantId = "backfill-retention"
    const otherTenant = "backfill-retention-other"
    await account(prisma, tenantId)
    await account(prisma, otherTenant)
    await legacyConversation(prisma, tenantId, "retention-linked", { scores: { credibility: 10, maturity: 20, priority: 30 } })
    const backfill = createPrismaUniboxBackfill(prisma, { classify: async () => excluded() })
    await backfill.runBatch({ tenantId, cursor: null })
    const linked = await prisma.conversation.findUniqueOrThrow({ where: { id: "retention-linked" } })
    await prisma.emailIngest.update({
      where: { id: linked.emailIngestId! },
      data: { retentionExpiresAt: new Date("2026-06-01T00:00:00.000Z") },
    })
    await terminalJobs(prisma, tenantId, 4)
    await terminalJobs(prisma, otherTenant, 1)
    await orphanAttachment(prisma, tenantId, "orphan-a")
    await orphanAttachment(prisma, tenantId, "orphan-b")
    await orphanAttachment(prisma, otherTenant, "orphan-other")
    await prisma.attachment.create({
      data: {
        id: "orphan-young",
        tenantId,
        messageId: "missing-young",
        fileName: "young.txt",
        createdAt: new Date("2026-07-30T00:00:00.000Z"),
      },
    })

    const result = await cleanupUniboxRolloutData(prisma, {
      tenantId,
      now: new Date("2026-07-31T00:00:00.000Z"),
      limit: 1,
    })

    expect(result).toEqual({ classificationMetadata: 1, orphanAttachments: 1, terminalScoreJobs: 1 })
    expect(await prisma.emailIngest.findUniqueOrThrow({ where: { id: linked.emailIngestId! } })).toMatchObject({
      sourceState: "expired",
      senderAddress: "",
      subject: "",
    })
    expect(await prisma.emailClassificationDecision.count({ where: { tenantId } })).toBe(1)
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: "retention-linked" } })).toMatchObject({
      classificationDecisionId: linked.classificationDecisionId,
    })
    expect(await prisma.leadScoreSnapshot.count({ where: { tenantId } })).toBe(1)
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: "lead-retention-linked" } })).toMatchObject({
      currentCredibilityScore: 10,
    })
    expect(await prisma.attachment.count({ where: { tenantId } })).toBe(2)
    expect(await prisma.attachment.findUnique({ where: { id: "orphan-young" } })).not.toBeNull()
    expect(await prisma.attachment.count({ where: { tenantId: otherTenant } })).toBe(1)
    expect(await prisma.leadScoreJob.count({ where: { tenantId } })).toBe(3)
    expect(await prisma.leadScoreJob.count({ where: { tenantId: otherTenant } })).toBe(1)
    expect(await prisma.message.count({ where: { tenantId } })).toBe(1)
  })
})

function accepted(): LegacyConversationClassification {
  return {
    category: "customer_buyer",
    confidence: 0.99,
    route: "accepted",
    reasonCodes: ["protected_contact_linkage"],
    evidenceReferences: ["linkage:contact"],
    ruleVersion: "sales-mail-rules/v1",
    classifierVersion: "",
    modelVersion: "",
  }
}

function excluded(): LegacyConversationClassification {
  return {
    category: "marketing_newsletter",
    confidence: 0.98,
    route: "excluded",
    reasonCodes: ["newsletter_headers_detected"],
    evidenceReferences: ["metadata:headers.listId"],
    ruleVersion: "sales-mail-rules/v1",
    classifierVersion: "",
    modelVersion: "",
  }
}

async function account(client: PrismaClient, tenantId: string) {
  await client.channelAccount.create({
    data: {
      id: `account-${tenantId}`,
      tenantId,
      provider: "custom-smtp",
      email: `${tenantId}@example.com`,
    },
  })
}

async function legacyConversation(
  client: PrismaClient,
  tenantId: string,
  id: string,
  options: { scores?: unknown; recoverable?: boolean; message?: boolean } = {},
) {
  const recordId = tenantId === "backfill-other" ? `${id}-other` : id
  const companyId = `company-${recordId}`
  const leadId = `lead-${recordId}`
  await client.company.create({
    data: { id: companyId, tenantId, dedupKey: companyId, name: id, normalizedName: id, sourceIds: [] },
  })
  await client.lead.create({
    data: {
      id: leadId,
      tenantId,
      dedupKey: leadId,
      companyId,
      sourceIds: [],
      evidenceIds: [],
      scores: options.scores === undefined ? {} : options.scores as object,
    },
  })
  const conversationId = recordId
  await client.conversation.create({
    data: {
      id: conversationId,
      tenantId,
      leadId,
      channel: "email",
      externalThreadId: conversationId,
      customerName: id,
      customerHandle: `${id}@buyer.example`,
      subject: `Question from ${id}`,
      preview: "Please send product information.",
    },
  })
  if (options.message === false) return
  await client.message.create({
    data: {
      id: `message-${conversationId}`,
      tenantId,
      conversationId,
      channelAccountId: `account-${tenantId}`,
      direction: "incoming",
      fromName: id,
      fromHandle: `${id}@buyer.example`,
      toHandle: `${tenantId}@example.com`,
      originalText: "Please send product information.",
      mailboxName: options.recoverable === false ? null : "INBOX",
      uidValidity: options.recoverable === false ? null : "legacy-validity",
      mailboxUid: options.recoverable === false ? null : id,
      rfcMessageId: `<${id}@buyer.example>`,
    },
  })
}

async function terminalJobs(client: PrismaClient, tenantId: string, count: number) {
  const companyId = `jobs-company-${tenantId}`
  const leadId = `jobs-lead-${tenantId}`
  await client.company.create({
    data: { id: companyId, tenantId, dedupKey: companyId, name: companyId, normalizedName: companyId, sourceIds: [] },
  })
  await client.lead.create({
    data: { id: leadId, tenantId, dedupKey: leadId, companyId, sourceIds: [], evidenceIds: [], scores: {} },
  })
  for (let index = 0; index < count; index += 1) {
    await client.leadScoreJob.create({
      data: {
        id: `terminal-${tenantId}-${index}`,
        tenantId,
        leadId,
        dedupeKey: `terminal-${index}`,
        status: index === count - 1 ? "pending" : index % 2 ? "failed" : "completed",
        completedAt: index === count - 1 ? null : new Date("2026-06-01T00:00:00.000Z"),
        createdAt: new Date("2026-06-01T00:00:00.000Z"),
        updatedAt: new Date("2026-06-01T00:00:00.000Z"),
      },
    })
  }
}

async function orphanAttachment(client: PrismaClient, tenantId: string, id: string) {
  await client.attachment.create({
    data: {
      id,
      tenantId,
      messageId: `missing-${id}`,
      fileName: "orphan.txt",
      size: 1,
      createdAt: new Date("2026-06-01T00:00:00.000Z"),
    },
  })
}
