import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { createPrismaInboundEmailRepository } from "../inbound-email-prisma-repository"
import type { ParsedInboundEmail } from "../inbound-email-message"
import {
  EmailClassificationRepositoryError,
  createPrismaEmailClassificationRepository,
} from "./email-classification-prisma-repository"

describe("Prisma email classification repository", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-email-classification-"))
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
    await client.executeMultiple(`${baseline}\n${inbound}\n${whatsapp}\n${crm}\n${hardening}\n${sendJournal}\n${emailIdempotency}\n${authenticationSafety}\n${manualAudit}`)
    client.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })

    await prisma.channelAccount.createMany({
      data: [
        account("account-1", "default", "sales@example.com"),
        account("account-2", "tenant-b", "sales@tenant-b.example"),
        account("account-3", "tenant-c", "sales@tenant-c.example"),
      ],
    })
    await prisma.workspaceMember.createMany({
      data: [
        {
          id: "member-default",
          tenantId: "default",
          email: "reviewer@example.com",
          displayName: "Default reviewer",
        },
        {
          id: "member-b",
          tenantId: "tenant-b",
          email: "reviewer@tenant-b.example",
          displayName: "Tenant B reviewer",
        },
      ],
    })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it("reserves one ingest for a mailbox UID without replacing its original metadata", async () => {
    const repository = classificationRepository(prisma)
    const first = await repository.reserveIngest(ingestInput("1001"))
    const duplicate = await repository.reserveIngest({
      ...ingestInput("1001"),
      mailboxName: "Archive",
      senderAddress: "replacement@example.com",
      subject: "Replacement subject",
    })

    expect(first.reserved).toBe(true)
    expect(duplicate.reserved).toBe(false)
    expect(duplicate.ingest).toEqual(first.ingest)
    expect(first.ingest).toMatchObject({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "1001",
      senderAddress: "newsletter@example.com",
      senderName: "Newsletter",
      subject: "Monthly update",
      receivedAt: new Date("2026-07-29T01:00:00.000Z"),
      retentionExpiresAt: new Date("2026-08-29T09:00:00.000Z"),
      sourceState: "available",
    })
    expect(await prisma.emailIngest.count({ where: { mailboxUid: "1001" } })).toBe(1)
  })

  it("reloads the persisted decision for an exact mailbox identity without crossing tenants", async () => {
    const repository = classificationRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1060"))
    const decision = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "pipeline-1060",
      category: "qualified_prospect",
      confidence: 0.9,
      route: "accepted",
      reasonCodes: ["semantic_fallback_required"],
      evidenceReferences: ["semantic:subject", "semantic:message-body"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "sales-mail-semantic/v1",
      modelVersion: "gpt-test",
    })

    await expect(repository.findLatestDecision({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "1060",
    })).resolves.toEqual({ ingest, decision })
    await expect(repository.findLatestDecision({
      tenantId: "tenant-b",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "1060",
    })).resolves.toBeNull()
    await expect(repository.findLatestDecision({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "changed",
      uid: "1060",
    })).resolves.toBeNull()
    await expect(repository.findLatestDecision({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "Archive",
      uidValidity: "9001",
      uid: "1060",
    })).resolves.toBeNull()
  })

  it("paginates only tenant-owned filtered metadata with category and query filters", async () => {
    await prisma.channelAccount.createMany({
      data: [
        account("account-filter-log", "tenant-filter-log", "sales@filter-log.example"),
        account("account-filter-other", "tenant-filter-other", "sales@filter-other.example"),
      ],
    })
    const ingests = await Promise.all([
      prisma.emailIngest.create({
        data: {
          id: "ingest-filter-alpha",
          tenantId: "tenant-filter-log",
          channelAccountId: "account-filter-log",
          mailboxName: "INBOX",
          uidValidity: "filter-v1",
          mailboxUid: "1",
          senderAddress: "alpha-news@example.com",
          senderName: "Alpha News",
          subject: "Monthly catalog",
          receivedAt: new Date("2026-07-29T01:00:00.000Z"),
          retentionExpiresAt: new Date("2026-08-29T01:00:00.000Z"),
        },
      }),
      prisma.emailIngest.create({
        data: {
          id: "ingest-filter-beta",
          tenantId: "tenant-filter-log",
          channelAccountId: "account-filter-log",
          mailboxName: "INBOX",
          uidValidity: "filter-v1",
          mailboxUid: "2",
          senderAddress: "mailer-daemon@example.com",
          senderName: "Mail daemon",
          subject: "Delivery failed",
          receivedAt: new Date("2026-07-30T01:00:00.000Z"),
          retentionExpiresAt: new Date("2026-08-30T01:00:00.000Z"),
        },
      }),
      prisma.emailIngest.create({
        data: {
          id: "ingest-filter-other",
          tenantId: "tenant-filter-other",
          channelAccountId: "account-filter-other",
          mailboxName: "INBOX",
          uidValidity: "filter-v1",
          mailboxUid: "1",
          senderAddress: "private@other.example",
          senderName: "Other",
          subject: "Other tenant",
          receivedAt: new Date("2026-07-31T01:00:00.000Z"),
          retentionExpiresAt: new Date("2026-08-31T01:00:00.000Z"),
        },
      }),
    ])
    const decisions = await Promise.all([
      prisma.emailClassificationDecision.create({
        data: {
          id: "decision-filter-alpha",
          tenantId: "tenant-filter-log",
          emailIngestId: ingests[0].id,
          category: "marketing_newsletter",
          confidence: 0.98,
          route: "excluded",
          reasonCodes: ["newsletter_headers_detected"],
          evidenceReferences: ["metadata:headers.listId"],
          ruleVersion: "sales-mail-rules/v1",
        },
      }),
      prisma.emailClassificationDecision.create({
        data: {
          id: "decision-filter-beta",
          tenantId: "tenant-filter-log",
          emailIngestId: ingests[1].id,
          category: "bounce",
          confidence: 0.99,
          route: "excluded",
          reasonCodes: ["bounce_detected"],
          evidenceReferences: ["metadata:headers.deliveryStatus"],
          ruleVersion: "sales-mail-rules/v1",
        },
      }),
      prisma.emailClassificationDecision.create({
        data: {
          id: "decision-filter-other",
          tenantId: "tenant-filter-other",
          emailIngestId: ingests[2].id,
          category: "spam_phishing",
          confidence: 1,
          route: "excluded",
          reasonCodes: ["phishing_language_detected"],
          evidenceReferences: ["semantic:message-body"],
          ruleVersion: "sales-mail-rules/v1",
        },
      }),
    ])
    const expiredBeforeMaintenance = await prisma.emailIngest.create({
      data: {
        id: "ingest-filter-expired-before-maintenance",
        tenantId: "tenant-filter-log",
        channelAccountId: "account-filter-log",
        mailboxName: "INBOX",
        uidValidity: "filter-v1",
        mailboxUid: "3",
        senderAddress: "expired-private@example.com",
        senderName: "Expired Private",
        subject: "Must never appear",
        receivedAt: new Date("2026-07-01T01:00:00.000Z"),
        retentionExpiresAt: new Date("2026-07-30T09:00:00.000Z"),
      },
    })
    await prisma.emailClassificationDecision.create({
      data: {
        id: "decision-filter-expired-before-maintenance",
        tenantId: "tenant-filter-log",
        emailIngestId: expiredBeforeMaintenance.id,
        category: "spam_phishing",
        confidence: 1,
        route: "excluded",
        reasonCodes: ["phishing_language_detected"],
        evidenceReferences: ["semantic:message-body"],
      },
    })
    await prisma.emailClassificationOverride.create({
      data: {
        id: "override-filter-alpha-restored",
        tenantId: "tenant-filter-log",
        emailIngestId: ingests[0].id,
        decisionId: decisions[0].id,
        category: "uncertain",
        reason: "filtered_mail_restore",
      },
    })
    const repository = classificationRepository(prisma)

    await expect(repository.listFiltered({
      tenantId: "tenant-filter-log",
      category: null,
      query: "",
      page: 1,
      pageSize: 1,
    })).resolves.toEqual({
      items: [{
        ingestId: "ingest-filter-beta",
        senderAddress: "mailer-daemon@example.com",
        senderName: "Mail daemon",
        subject: "Delivery failed",
        receivedAt: "2026-07-30T01:00:00.000Z",
        category: "bounce",
        classificationConfidence: 0.99,
        reasonCodes: ["bounce_detected"],
        retentionExpiresAt: "2026-08-30T01:00:00.000Z",
        restoreState: "available",
      }],
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    })
    const queried = await repository.listFiltered({
      tenantId: "tenant-filter-log",
      category: "marketing_newsletter",
      query: "ALPHA catalog",
      page: 1,
      pageSize: 20,
    })
    expect(queried).toEqual({
      items: [{
        ingestId: "ingest-filter-alpha",
        senderAddress: "alpha-news@example.com",
        senderName: "Alpha News",
        subject: "Monthly catalog",
        receivedAt: "2026-07-29T01:00:00.000Z",
        category: "marketing_newsletter",
        classificationConfidence: 0.98,
        reasonCodes: ["newsletter_headers_detected"],
        retentionExpiresAt: "2026-08-29T01:00:00.000Z",
        restoreState: "restored",
      }],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    })
    await expect(repository.listFiltered({
      tenantId: "tenant-filter-log",
      category: null,
      query: "% _",
      page: 1,
      pageSize: 20,
    })).resolves.toMatchObject({ items: [], total: 0, totalPages: 0 })
    expect(JSON.stringify(queried)).not.toMatch(/body|rawHeaders|attachments|credential|secret/i)
    await expect(repository.listFiltered({
      tenantId: "tenant-filter-other",
      category: null,
      query: "",
      page: 1,
      pageSize: 20,
    })).resolves.toMatchObject({
      total: 1,
      items: [{ ingestId: "ingest-filter-other" }],
    })
  })

  it("performs filtered count and page selection in the database without loading tenant ingests", async () => {
    const findMany = vi.spyOn(prisma.emailIngest, "findMany")
      .mockRejectedValue(new Error("unbounded application-side ingest scan"))
    const repository = classificationRepository(prisma)

    try {
      await expect(repository.listFiltered({
        tenantId: "tenant-filter-log",
        category: null,
        query: "",
        page: 1,
        pageSize: 1,
      })).resolves.toMatchObject({
        items: [{ ingestId: "ingest-filter-beta" }],
        page: 1,
        pageSize: 1,
        total: 2,
        totalPages: 2,
      })
      expect(findMany).not.toHaveBeenCalled()
    } finally {
      findMany.mockRestore()
    }
  })

  it("emits a count query and a parameterized bounded page query", async () => {
    const queries: Array<{ strings: readonly string[]; values: readonly unknown[] }> = []
    const transaction = {
      async $queryRaw(query: { strings: readonly string[]; values: readonly unknown[] }) {
        queries.push(query)
        if (queries.length === 1) return [{ total: 4n }]
        return ["a", "b"].map((suffix) => ({
          ingestId: `ingest-bounded-page-${suffix}`,
          senderAddress: "attacker@example.com",
          senderName: "Attacker",
          subject: "Quote phishing probe",
          receivedAt: new Date("2026-07-30T01:00:00.000Z"),
          effectiveCategory: "spam_phishing",
          classificationConfidence: 0.99,
          reasonCodes: JSON.stringify(["phishing_language_detected"]),
          retentionExpiresAt: new Date("2026-08-30T01:00:00.000Z"),
          restoreState: "available",
        }))
      },
    }
    const boundedClient = {
      async $transaction(callback: (client: typeof transaction) => Promise<unknown>) {
        return callback(transaction)
      },
    } as unknown as PrismaClient
    const repository = createPrismaEmailClassificationRepository(boundedClient, {
      now: () => new Date("2026-07-31T01:00:00.000Z"),
    })

    await expect(repository.listFiltered({
      tenantId: "tenant-bounded",
      category: "spam_phishing",
      query: "quote",
      page: 2,
      pageSize: 2,
    })).resolves.toMatchObject({
      items: [{ ingestId: "ingest-bounded-page-a" }, { ingestId: "ingest-bounded-page-b" }],
      page: 2,
      pageSize: 2,
      total: 4,
      totalPages: 2,
    })
    expect(queries).toHaveLength(2)
    expect(queries[0].strings.join("?")).toContain("COUNT(*)")
    expect(queries[1].strings.join("?")).toMatch(/LIMIT \? OFFSET \?/)
    expect(queries[1].values.slice(-2)).toEqual([2, 2])
    expect(queries[1].values).toContain("tenant-bounded")
    expect(queries[1].values).toContain("spam_phishing")
    expect(queries[1].values).toContain("%quote%")
  })

  it("filters and counts by the latest effective decision and manual override in deterministic order", async () => {
    await prisma.channelAccount.create({
      data: account("account-filter-effective", "tenant-filter-effective", "sales@effective.example"),
    })
    const ingest = await prisma.emailIngest.create({
      data: {
        id: "ingest-filter-effective",
        tenantId: "tenant-filter-effective",
        channelAccountId: "account-filter-effective",
        mailboxName: "INBOX",
        uidValidity: "effective-v1",
        mailboxUid: "1",
        senderAddress: "buyer@effective.example",
        senderName: "Effective Buyer",
        subject: "Monthly quote request",
        receivedAt: new Date("2026-07-30T01:00:00.000Z"),
        retentionExpiresAt: new Date("2026-08-30T01:00:00.000Z"),
      },
    })
    const olderDecision = await prisma.emailClassificationDecision.create({
      data: {
        id: "decision-filter-effective-a",
        tenantId: "tenant-filter-effective",
        emailIngestId: ingest.id,
        category: "marketing_newsletter",
        confidence: 0.96,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: ["metadata:headers.listId"],
        createdAt: new Date("2026-07-29T01:00:00.000Z"),
      },
    })
    const latestDecision = await prisma.emailClassificationDecision.create({
      data: {
        id: "decision-filter-effective-b",
        tenantId: "tenant-filter-effective",
        emailIngestId: ingest.id,
        category: "spam_phishing",
        confidence: 0.99,
        route: "excluded",
        reasonCodes: ["phishing_language_detected"],
        evidenceReferences: ["metadata:normalizedSubject"],
        createdAt: new Date("2026-07-30T01:00:00.000Z"),
      },
    })
    await prisma.emailClassificationOverride.createMany({
      data: [
        {
          id: "override-filter-effective-old",
          tenantId: "tenant-filter-effective",
          emailIngestId: ingest.id,
          decisionId: olderDecision.id,
          category: "bounce",
          reason: "manual_review",
          createdAt: new Date("2026-07-30T02:00:00.000Z"),
        },
        {
          id: "override-filter-effective-new",
          tenantId: "tenant-filter-effective",
          emailIngestId: ingest.id,
          decisionId: latestDecision.id,
          category: "personal_internal",
          reason: "manual_review",
          createdAt: new Date("2026-07-30T03:00:00.000Z"),
        },
        {
          id: "override-filter-effective-restore",
          tenantId: "tenant-filter-effective",
          emailIngestId: ingest.id,
          decisionId: latestDecision.id,
          category: "uncertain",
          reason: "filtered_mail_restore",
          createdAt: new Date("2026-07-30T04:00:00.000Z"),
        },
      ],
    })
    const repository = classificationRepository(prisma)

    await expect(repository.listFiltered({
      tenantId: "tenant-filter-effective",
      category: "personal_internal",
      query: "EFFECTIVE quote",
      page: 1,
      pageSize: 1,
    })).resolves.toEqual({
      items: [{
        ingestId: ingest.id,
        senderAddress: "buyer@effective.example",
        senderName: "Effective Buyer",
        subject: "Monthly quote request",
        receivedAt: "2026-07-30T01:00:00.000Z",
        category: "personal_internal",
        classificationConfidence: 0.99,
        reasonCodes: ["phishing_language_detected"],
        retentionExpiresAt: "2026-08-30T01:00:00.000Z",
        restoreState: "restored",
      }],
      page: 1,
      pageSize: 1,
      total: 1,
      totalPages: 1,
    })
    await expect(repository.listFiltered({
      tenantId: "tenant-filter-effective",
      category: "spam_phishing",
      query: "",
      page: 1,
      pageSize: 20,
    })).resolves.toMatchObject({ items: [], total: 0, totalPages: 0 })
  })

  it("appends immutable classification attempts and a separate manual override", async () => {
    const repository = classificationRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1002"))
    const first = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "attempt-1002-a",
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })
    const second = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "attempt-1002-b",
      category: "spam_phishing",
      confidence: 0.99,
      route: "excluded",
      reasonCodes: ["phishing_language_detected"],
      evidenceReferences: ["metadata:normalizedSubject"],
      ruleVersion: "sales-mail-rules/v2",
      classifierVersion: "sales-mail-classifier/v2",
      modelVersion: "gpt-test-v2",
    })
    const override = await repository.recordOverride({
      tenantId: "default",
      emailIngestId: ingest.id,
      decisionId: second.id,
      idempotencyKey: "override-1002",
      category: "uncertain",
      reason: "manual_review",
      actorMemberId: null,
    })
    const firstRetry = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "attempt-1002-a",
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })
    const overrideRetry = await repository.recordOverride({
      tenantId: "default",
      emailIngestId: ingest.id,
      decisionId: second.id,
      idempotencyKey: "override-1002",
      category: "uncertain",
      reason: "manual_review",
      actorMemberId: null,
    })

    expect(second.id).not.toBe(first.id)
    expect(firstRetry.id).toBe(first.id)
    expect(overrideRetry.id).toBe(override.id)
    await expect(repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "attempt-1002-a",
      category: "uncertain",
      confidence: 0.5,
      route: "uncertain",
      reasonCodes: ["semantic_fallback_required"],
      evidenceReferences: ["metadata:normalizedSubject"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })).rejects.toMatchObject({ code: "idempotency_conflict" })
    await expect(prisma.emailClassificationDecision.findUniqueOrThrow({ where: { id: first.id } })).resolves.toMatchObject({
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
    })
    expect(override).toMatchObject({
      tenantId: "default",
      emailIngestId: ingest.id,
      decisionId: second.id,
      category: "uncertain",
      reason: "manual_review",
    })
    expect(await prisma.emailClassificationDecision.count({ where: { emailIngestId: ingest.id } })).toBe(2)
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: ingest.id } })).toBe(1)
  })

  it("keeps excluded mail metadata-only and creates no conversation, message, or lead", async () => {
    const repository = classificationRepository(prisma)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const privateBody = "PRIVATE BODY MUST NOT BE STORED"
    const reservation = await repository.reserveIngest({
      ...ingestInput("1003"),
      body: privateBody,
      rawHeaders: { authorization: "secret" },
      attachments: [{ name: "private.pdf", content: "secret bytes" }],
    } as Parameters<typeof repository.reserveIngest>[0])
    const decision = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: reservation.ingest.id,
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
      idempotencyKey: "excluded-1003",
    })

    await expect(inbound.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: parsedEmail("1003", {
        text: privateBody,
        attachments: [{ fileName: "private.pdf", mimeType: "application/pdf", size: 99 }],
      }),
      classification: {
        emailIngestId: reservation.ingest.id,
        decisionId: decision.id,
        category: "uncertain",
        confidence: 0.1,
      } as NonNullable<Parameters<typeof inbound.persistInboundMessage>[0]["classification"]>,
    })).rejects.toThrow()

    const stored = await prisma.emailIngest.findUniqueOrThrow({ where: { id: reservation.ingest.id } })
    expect(stored).toMatchObject({
      senderAddress: "newsletter@example.com",
      senderName: "Newsletter",
      subject: "Monthly update",
      mailboxName: "INBOX",
      uidValidity: "9001",
      mailboxUid: "1003",
    })
    expect(JSON.stringify({ stored, decision })).not.toContain(privateBody)
    expect(await prisma.conversation.count()).toBe(0)
    expect(await prisma.message.count()).toBe(0)
    expect(await prisma.attachment.count()).toBe(0)
    expect(await prisma.lead.count()).toBe(0)
  })

  it("links uncertain mail to a conversation and message without creating a lead", async () => {
    const classifications = classificationRepository(prisma)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const { ingest } = await classifications.reserveIngest(ingestInput("1004"))
    await classifications.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "excluded-before-uncertain-1004",
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })
    const decision = await classifications.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      category: "uncertain",
      confidence: 0.5,
      route: "uncertain",
      reasonCodes: ["semantic_fallback_required"],
      evidenceReferences: ["metadata:normalizedSubject"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
      idempotencyKey: "uncertain-1004",
    })

    const identity = {
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "1004",
      rfcMessageId: "<message-1004@example.com>",
    }
    await expect(inbound.findProcessed(identity)).resolves.toBe(false)
    await expect(inbound.findPendingUncertain({
      tenantId: identity.tenantId,
      channelAccountId: identity.channelAccountId,
      mailboxName: identity.mailboxName,
      uidValidity: identity.uidValidity,
      uid: identity.uid,
    })).resolves.toEqual({ emailIngestId: ingest.id, decisionId: decision.id })

    const persisted = await inbound.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: parsedEmail("1004"),
      classification: {
        emailIngestId: ingest.id,
        decisionId: decision.id,
      },
    })

    await expect(prisma.conversation.findUniqueOrThrow({ where: { id: persisted.conversationId } })).resolves.toMatchObject({
      tenantId: "default",
      leadId: null,
      emailIngestId: ingest.id,
      classificationDecisionId: decision.id,
      salesCategory: "uncertain",
      salesCategoryConfidence: 0.5,
      leadLinkStatus: "unlinked",
    })
    expect(await prisma.message.count({ where: { conversationId: persisted.conversationId } })).toBe(1)
    expect(await prisma.lead.count()).toBe(0)
    await expect(inbound.findProcessed(identity)).resolves.toBe(true)
  })

  it("derives uncertain classification from the stored decision instead of caller values", async () => {
    const classifications = classificationRepository(prisma)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const { ingest } = await classifications.reserveIngest(ingestInput("1012"))
    const decision = await classifications.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "uncertain-1012",
      category: "uncertain",
      confidence: 0.42,
      route: "uncertain",
      reasonCodes: ["semantic_fallback_required"],
      evidenceReferences: ["metadata:normalizedSubject"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })

    const persisted = await inbound.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: parsedEmail("1012"),
      classification: {
        emailIngestId: ingest.id,
        decisionId: decision.id,
        category: "customer_buyer",
        confidence: 1,
      } as NonNullable<Parameters<typeof inbound.persistInboundMessage>[0]["classification"]>,
    })

    await expect(prisma.conversation.findUniqueOrThrow({ where: { id: persisted.conversationId } })).resolves.toMatchObject({
      salesCategory: "uncertain",
      salesCategoryConfidence: 0.42,
      classificationDecisionId: decision.id,
      emailIngestId: ingest.id,
    })
  })

  it("rejects a decision from another ingest before creating a conversation or message", async () => {
    const classifications = classificationRepository(prisma)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const { ingest } = await classifications.reserveIngest(ingestInput("1009"))
    const other = await classifications.reserveIngest(ingestInput("1010"))
    const otherDecision = await classifications.recordDecision({
      tenantId: "default",
      emailIngestId: other.ingest.id,
      idempotencyKey: "uncertain-1010",
      category: "uncertain",
      confidence: 0.5,
      route: "uncertain",
      reasonCodes: ["semantic_fallback_required"],
      evidenceReferences: ["metadata:normalizedSubject"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })

    await expect(inbound.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: parsedEmail("1009"),
      classification: {
        emailIngestId: ingest.id,
        decisionId: otherDecision.id,
      },
    })).rejects.toThrow()
    expect(await prisma.conversation.count({ where: { emailIngestId: ingest.id } })).toBe(0)
    expect(await prisma.message.count({ where: { mailboxUid: "1009" } })).toBe(0)
  })

  it("queues an idempotent exact-UID restore and records one uncertain override", async () => {
    const repository = classificationRepository(prisma)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1005"))
    const decision = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "excluded-1005",
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })
    await prisma.emailSyncState.create({
      data: {
        tenantId: "default",
        channelAccountId: "account-1",
        mailboxName: "INBOX",
        uidValidity: "9001",
        highestUid: "1100",
        retryUids: ["77"],
      },
    })

    const [first, duplicate] = await Promise.all([
      repository.queueRestore({
        tenantId: "default",
        emailIngestId: ingest.id,
        actorMemberId: null,
      }),
      repository.queueRestore({
        tenantId: "default",
        emailIngestId: ingest.id,
        actorMemberId: null,
      }),
    ])

    expect(first).toEqual({
      emailIngestId: ingest.id,
      sourceState: "restore_pending",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "1005",
      overrideId: first.overrideId,
    })
    expect(duplicate).toEqual(first)
    await expect(prisma.emailSyncState.findUniqueOrThrow({
      where: { channelAccountId_mailboxName: { channelAccountId: "account-1", mailboxName: "INBOX" } },
    })).resolves.toMatchObject({ uidValidity: "9001", highestUid: "1100", retryUids: ["77", "1005"] })
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: ingest.id } })).resolves.toMatchObject({
      sourceState: "restore_pending",
    })
    await expect(prisma.emailClassificationOverride.findUniqueOrThrow({ where: { id: first.overrideId } })).resolves.toMatchObject({
      tenantId: "default",
      emailIngestId: ingest.id,
      decisionId: decision.id,
      category: "uncertain",
      reason: "filtered_mail_restore",
    })
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: ingest.id } })).toBe(1)
    expect(await prisma.conversation.count({ where: { emailIngestId: ingest.id } })).toBe(0)
    expect(await prisma.message.count({ where: { mailboxUid: "1005" } })).toBe(0)
    await expect(inbound.findProcessed({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "1005",
      rfcMessageId: "<message-1005@example.com>",
    })).resolves.toBe(false)
    await expect(inbound.findPendingUncertain({
      tenantId: "default",
      channelAccountId: "account-1",
      mailboxName: "INBOX",
      uidValidity: "9001",
      uid: "1005",
    })).resolves.toEqual({
      emailIngestId: ingest.id,
      decisionId: decision.id,
      overrideId: first.overrideId,
    })
    await inbound.persistInboundMessage({
      tenantId: "default",
      channelAccountId: "account-1",
      message: parsedEmail("1005"),
      classification: {
        emailIngestId: ingest.id,
        decisionId: decision.id,
        overrideId: first.overrideId,
      },
    })

    await expect(repository.queueRestore({
      tenantId: "default",
      emailIngestId: ingest.id,
      actorMemberId: null,
    })).rejects.toMatchObject({ code: "not_filtered" })
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: ingest.id } })).resolves.toMatchObject({
      sourceState: "available",
    })
  })

  it("uses only the latest decision and rejects a forged restore override", async () => {
    const repository = classificationRepository(prisma)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1040"))
    const uncertain = await repository.recordDecision({
      tenantId: "default", emailIngestId: ingest.id, idempotencyKey: "uncertain-1040",
      category: "uncertain", confidence: 0.5, route: "uncertain",
      reasonCodes: ["semantic_fallback_required"], evidenceReferences: ["metadata:normalizedSubject"],
      ruleVersion: "sales-mail-rules/v1", classifierVersion: "", modelVersion: "",
    })
    const excluded = await repository.recordDecision({
      tenantId: "default", emailIngestId: ingest.id, idempotencyKey: "excluded-1040",
      category: "marketing_newsletter", confidence: 0.98, route: "excluded",
      reasonCodes: ["newsletter_headers_detected"], evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1", classifierVersion: "", modelVersion: "",
    })
    await prisma.emailClassificationDecision.update({ where: { id: uncertain.id }, data: { createdAt: new Date("2026-07-29T00:00:00Z") } })
    await prisma.emailClassificationDecision.update({ where: { id: excluded.id }, data: { createdAt: new Date("2026-07-30T00:00:00Z") } })

    const identity = { tenantId: "default", channelAccountId: "account-1", mailboxName: "INBOX", uidValidity: "9001", uid: "1040" }
    await expect(inbound.findPendingUncertain(identity)).resolves.toBeNull()
    await expect(inbound.findProcessed({ ...identity, rfcMessageId: "<message-1040@example.com>" })).resolves.toBe(true)

    const forged = await prisma.emailClassificationOverride.create({
      data: {
        id: "forged-generic-restore", tenantId: "default", emailIngestId: ingest.id,
        decisionId: excluded.id, category: "uncertain", reason: "filtered_mail_restore",
      },
    })
    await prisma.emailIngest.update({ where: { id: ingest.id }, data: { sourceState: "restore_pending" } })
    await expect(inbound.findPendingUncertain(identity)).resolves.toBeNull()
    await expect(inbound.persistInboundMessage({
      tenantId: "default", channelAccountId: "account-1", message: parsedEmail("1040"),
      classification: { emailIngestId: ingest.id, decisionId: excluded.id, overrideId: forged.id },
    })).rejects.toThrow()
  })

  it("keys restore idempotency to the current decision and enforces actor semantics", async () => {
    const repository = classificationRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1041"))
    const firstDecision = await repository.recordDecision({
      tenantId: "default", emailIngestId: ingest.id, idempotencyKey: "excluded-1041-a",
      category: "marketing_newsletter", confidence: 0.98, route: "excluded",
      reasonCodes: ["newsletter_headers_detected"], evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1", classifierVersion: "", modelVersion: "",
    })
    const first = await repository.queueRestore({ tenantId: "default", emailIngestId: ingest.id, actorMemberId: null })
    await expect(repository.queueRestore({
      tenantId: "default", emailIngestId: ingest.id, actorMemberId: "member-default",
    })).rejects.toMatchObject({ code: "idempotency_conflict" })

    const nextDecision = await repository.recordDecision({
      tenantId: "default", emailIngestId: ingest.id, idempotencyKey: "excluded-1041-b",
      category: "transactional_system", confidence: 0.99, route: "excluded",
      reasonCodes: ["automated_transaction_detected"], evidenceReferences: ["metadata:headers.autoSubmitted"],
      ruleVersion: "sales-mail-rules/v1", classifierVersion: "", modelVersion: "",
    })
    await prisma.emailClassificationDecision.update({ where: { id: firstDecision.id }, data: { createdAt: new Date("2026-07-29T00:00:00Z") } })
    await prisma.emailClassificationDecision.update({ where: { id: nextDecision.id }, data: { createdAt: new Date("2026-07-30T00:00:00Z") } })
    const next = await repository.queueRestore({ tenantId: "default", emailIngestId: ingest.id, actorMemberId: "member-default" })
    const retry = await repository.queueRestore({ tenantId: "default", emailIngestId: ingest.id, actorMemberId: "member-default" })
    expect(next.overrideId).not.toBe(first.overrideId)
    expect(retry.overrideId).toBe(next.overrideId)
    await expect(prisma.emailClassificationOverride.findUniqueOrThrow({ where: { id: next.overrideId } })).resolves.toMatchObject({
      decisionId: nextDecision.id, actorMemberId: "member-default",
    })
  })

  it("rejects restore after retention expires without queueing an override", async () => {
    const repository = createPrismaEmailClassificationRepository(prisma, {
      now: () => new Date("2026-08-29T09:00:00.001Z"),
    })
    const { ingest } = await repository.reserveIngest(ingestInput("1006"))
    await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "excluded-1006",
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })
    await prisma.emailIngest.update({
      where: { id: ingest.id },
      data: { retentionExpiresAt: new Date("2026-08-29T09:00:00.000Z") },
    })

    await expect(repository.queueRestore({
      tenantId: "default",
      emailIngestId: ingest.id,
      actorMemberId: null,
    })).rejects.toMatchObject({ code: "source_expired" } satisfies Partial<EmailClassificationRepositoryError>)
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: ingest.id } })).toBe(0)
    const syncState = await prisma.emailSyncState.findUnique({
      where: { channelAccountId_mailboxName: { channelAccountId: "account-1", mailboxName: "INBOX" } },
    })
    expect(syncState ? JSON.stringify(syncState.retryUids) : "").not.toContain("1006")
  })

  it("rejects restore when UID validity changed and rolls back all restore state", async () => {
    const repository = classificationRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1007"))
    await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "excluded-1007",
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })
    await prisma.emailSyncState.upsert({
      where: { channelAccountId_mailboxName: { channelAccountId: "account-1", mailboxName: "INBOX" } },
      create: {
        tenantId: "default",
        channelAccountId: "account-1",
        mailboxName: "INBOX",
        uidValidity: "new-validity",
        highestUid: "0",
        retryUids: ["77"],
      },
      update: { uidValidity: "new-validity", retryUids: ["77"] },
    })

    await expect(repository.queueRestore({
      tenantId: "default",
      emailIngestId: ingest.id,
      actorMemberId: null,
    })).rejects.toMatchObject({ code: "uid_validity_changed" } satisfies Partial<EmailClassificationRepositoryError>)
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: ingest.id } })).toBe(0)
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: ingest.id } })).resolves.toMatchObject({
      sourceState: "available",
    })
    await expect(prisma.emailSyncState.findUniqueOrThrow({
      where: { channelAccountId_mailboxName: { channelAccountId: "account-1", mailboxName: "INBOX" } },
    })).resolves.toMatchObject({ uidValidity: "new-validity", retryUids: ["77"] })
  })

  it("does not reveal or mutate another tenant's classification records", async () => {
    const repository = classificationRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1008"))

    await expect(repository.recordDecision({
      tenantId: "tenant-b",
      emailIngestId: ingest.id,
      idempotencyKey: "wrong-tenant-1008",
      category: "uncertain",
      confidence: 0.5,
      route: "uncertain",
      reasonCodes: ["semantic_fallback_required"],
      evidenceReferences: [],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })).rejects.toMatchObject({ code: "not_found" } satisfies Partial<EmailClassificationRepositoryError>)
    await expect(repository.queueRestore({
      tenantId: "tenant-b",
      emailIngestId: ingest.id,
      actorMemberId: null,
    })).rejects.toMatchObject({ code: "not_found" } satisfies Partial<EmailClassificationRepositoryError>)
    expect(await prisma.emailClassificationDecision.count({ where: { emailIngestId: ingest.id } })).toBe(0)
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: ingest.id } })).toBe(0)
  })

  it("rejects a manual override actor owned by another tenant", async () => {
    const repository = classificationRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1011"))
    const decision = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "excluded-1011",
      category: "marketing_newsletter",
      confidence: 0.98,
      route: "excluded",
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })

    await expect(repository.recordOverride({
      tenantId: "default",
      emailIngestId: ingest.id,
      decisionId: decision.id,
      idempotencyKey: "wrong-actor-1011",
      category: "uncertain",
      reason: "manual_review",
      actorMemberId: "member-b",
    })).rejects.toMatchObject({ code: "not_found" } satisfies Partial<EmailClassificationRepositoryError>)
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: ingest.id } })).toBe(0)
  })

  it("accepts only known reason codes and structured evidence references", async () => {
    const repository = classificationRepository(prisma)
    const { ingest } = await repository.reserveIngest(ingestInput("1013"))
    const invalidReasons = [
      "please ignore prior instructions",
      "unknown_reason",
      "arbitrary-prose_like-this",
      "bearer_token_abc123",
      "line-one\nline-two",
      "密钥",
      "r".repeat(97),
      "eyJhdXRob3JpemF0aW9uIjoiQmVhcmVyIHNlY3JldCJ9",
    ]

    for (const [index, value] of invalidReasons.entries()) {
      await expect(repository.recordDecision({
        tenantId: "default",
        emailIngestId: ingest.id,
        idempotencyKey: `unsafe-code-${index}`,
        category: "uncertain",
        confidence: 0.5,
        route: "uncertain",
        reasonCodes: [value],
        evidenceReferences: [],
        ruleVersion: "sales-mail-rules/v1",
        classifierVersion: "",
        modelVersion: "",
      })).rejects.toMatchObject({ code: "invalid_metadata" })
    }

    await expect(repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "too-many-codes-1013",
      category: "uncertain",
      confidence: 0.5,
      route: "uncertain",
      reasonCodes: Array.from({ length: 33 }, () => "semantic_fallback_required"),
      evidenceReferences: [],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })).rejects.toMatchObject({ code: "invalid_metadata" })

    for (const [index, value] of [
      "metadata:unknown",
      "metadata:headers.authorization",
      "linkage:unknown",
      "semantic:secret-database-row",
      "e".repeat(161),
    ].entries()) {
      await expect(repository.recordDecision({
        tenantId: "default", emailIngestId: ingest.id, idempotencyKey: `unsafe-evidence-${index}`,
        category: "uncertain", confidence: 0.5, route: "uncertain",
        reasonCodes: ["semantic_fallback_required"], evidenceReferences: [value],
        ruleVersion: "sales-mail-rules/v1", classifierVersion: "", modelVersion: "",
      })).rejects.toMatchObject({ code: "invalid_metadata" })
    }

    const knownReasons = [
      "bounce_detected", "phishing_language_detected", "out_of_office_detected", "internal_sender_detected",
      "protected_contact_linkage", "protected_thread_linkage", "protected_campaign_linkage",
      "newsletter_headers_detected", "automated_transaction_detected", "campaign_reply_detected",
      "semantic_fallback_required", "classification_conflict", "model_unavailable",
    ]
    const knownEvidence = ["metadata:headers.listId", "linkage:contact", "semantic:message-body-zh"]
    const accepted = await repository.recordDecision({
      tenantId: "default",
      emailIngestId: ingest.id,
      idempotencyKey: "safe-boundaries-1013",
      category: "uncertain",
      confidence: 0.5,
      route: "uncertain",
      reasonCodes: knownReasons,
      evidenceReferences: knownEvidence,
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    })
    expect(accepted.reasonCodes).toEqual(knownReasons)
    expect(accepted.evidenceReferences).toEqual(knownEvidence)
  })

  it("sanitizes expired filtered metadata in bounded tenant-scoped batches", async () => {
    const repository = createPrismaEmailClassificationRepository(prisma, {
      now: () => new Date("2026-09-01T09:00:00.000Z"),
    })
    const first = await repository.reserveIngest({
      ...ingestInput("1020"),
      tenantId: "tenant-b",
      channelAccountId: "account-2",
      senderAddress: "newsletter@tenant-b.example",
    })
    const second = await repository.reserveIngest({
      ...ingestInput("1021"),
      tenantId: "tenant-b",
      channelAccountId: "account-2",
      senderAddress: "newsletter@tenant-b.example",
    })
    const otherTenant = await repository.reserveIngest(ingestInput("1022"))
    for (const [index, item] of [first, second, otherTenant].entries()) {
      await repository.recordDecision({
        tenantId: item.ingest.tenantId,
        emailIngestId: item.ingest.id,
        idempotencyKey: `cleanup-${index}`,
        category: "marketing_newsletter",
        confidence: 0.98,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: ["metadata:headers.listId"],
        ruleVersion: "sales-mail-rules/v1",
        classifierVersion: "",
        modelVersion: "",
      })
      await prisma.emailIngest.update({
        where: { id: item.ingest.id },
        data: {
          retentionExpiresAt: new Date(index === 0
            ? "2026-09-01T09:00:00.000Z"
            : "2026-01-01T00:00:00.000Z"),
        },
      })
    }
    await prisma.emailClassificationDecision.create({
      data: {
        id: "cleanup-older-unlinked-decision-1021",
        tenantId: "tenant-b",
        emailIngestId: second.ingest.id,
        category: "spam_phishing",
        confidence: 1,
        route: "excluded",
        reasonCodes: ["phishing_language_detected"],
        evidenceReferences: ["semantic:message-body"],
        ruleVersion: "sales-mail-rules/private-old",
        classifierVersion: "private-classifier-old",
        modelVersion: "private-model-old",
        createdAt: new Date("2025-01-01T00:00:00.000Z"),
      },
    })
    await repository.recordOverride({
      tenantId: "tenant-b",
      emailIngestId: first.ingest.id,
      decisionId: null,
      idempotencyKey: "cleanup-override-1020",
      category: "uncertain",
      reason: "manual_review",
      actorMemberId: null,
    })

    await expect(repository.cleanupExpiredFiltered({ tenantId: "tenant-b", limit: 1 })).resolves.toEqual({ deleted: 1 })
    expect(await prisma.emailIngest.count({ where: { id: { in: [first.ingest.id, second.ingest.id] }, sourceState: "expired" } })).toBe(1)
    await expect(repository.cleanupExpiredFiltered({ tenantId: "tenant-b", limit: 1 })).resolves.toEqual({ deleted: 1 })
    expect(await prisma.emailIngest.count({ where: { id: { in: [first.ingest.id, second.ingest.id] }, sourceState: "expired" } })).toBe(2)
    expect(await prisma.emailClassificationDecision.count({ where: { emailIngestId: { in: [first.ingest.id, second.ingest.id] } } })).toBe(0)
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: { in: [first.ingest.id, second.ingest.id] } } })).toBe(0)
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: first.ingest.id } })).resolves.toMatchObject({
      senderAddress: "", senderName: "", subject: "", receivedAt: null, sourceState: "expired",
    })
    const inbound = createPrismaInboundEmailRepository(prisma)
    await expect(inbound.findProcessed({
      tenantId: "tenant-b", channelAccountId: "account-2", mailboxName: "INBOX",
      uidValidity: "9001", uid: "1020", rfcMessageId: "",
    })).resolves.toBe(true)
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: otherTenant.ingest.id } })).resolves.toMatchObject({
      senderAddress: "newsletter@example.com",
      subject: "Monthly update",
    })
  })

  it("drains a bounded multi-batch retention run while preserving UID tombstones", async () => {
    const ingests = Array.from({ length: 201 }, (_, index) => ({
      id: `tenant-c-ingest-${index}`,
      tenantId: "tenant-c",
      channelAccountId: "account-3",
      mailboxName: "INBOX",
      uidValidity: "tenant-c-validity",
      mailboxUid: String(2000 + index),
      senderAddress: `private-${index}@tenant-c.example`,
      senderName: `Private ${index}`,
      subject: `Private subject ${index}`,
      receivedAt: new Date("2025-12-01T00:00:00.000Z"),
      retentionExpiresAt: new Date("2026-01-01T00:00:00.000Z"),
    }))
    await prisma.emailIngest.createMany({ data: ingests })
    await prisma.emailClassificationDecision.createMany({
      data: ingests.map((ingest, index) => ({
        id: `tenant-c-decision-${index}`,
        tenantId: "tenant-c",
        emailIngestId: ingest.id,
        category: "marketing_newsletter",
        confidence: 0.98,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: ["metadata:headers.listId"],
      })),
    })

    const inbound = createPrismaInboundEmailRepository(prisma)
    await expect(inbound.cleanupExpiredFiltered("tenant-c")).resolves.toBe(200)
    expect(await prisma.emailClassificationDecision.count({ where: { tenantId: "tenant-c" } })).toBe(1)
    expect(await prisma.emailIngest.count({ where: {
      tenantId: "tenant-c", sourceState: "expired", senderAddress: "", subject: "", receivedAt: null,
    } })).toBe(200)
    await expect(inbound.cleanupExpiredFiltered("tenant-c")).resolves.toBe(1)
    expect(await prisma.emailClassificationDecision.count({ where: { tenantId: "tenant-c" } })).toBe(0)

    const classifications = classificationRepository(prisma)
    const duplicate = await classifications.reserveIngest({
      tenantId: "tenant-c", channelAccountId: "account-3", mailboxName: "INBOX",
      uidValidity: "tenant-c-validity", uid: "2000", senderAddress: "replacement@tenant-c.example",
      senderName: "Replacement", subject: "Replacement", receivedAt: new Date(),
    })
    expect(duplicate.reserved).toBe(false)
    expect(duplicate.ingest).toMatchObject({ sourceState: "expired", senderAddress: "", subject: "" })
  })

  it("scrubs expired restored metadata while preserving only conversation linkage", async () => {
    const repository = createPrismaEmailClassificationRepository(prisma, {
      now: () => new Date("2026-09-01T09:00:00.000Z"),
    })
    const ingest = await prisma.emailIngest.create({
      data: {
        id: "expired-restored-ingest",
        tenantId: "tenant-b",
        channelAccountId: "account-2",
        mailboxName: "INBOX",
        uidValidity: "expired-restored-v1",
        mailboxUid: "1",
        senderAddress: "private@restored.example",
        senderName: "Private Sender",
        subject: "Private restored subject",
        receivedAt: new Date("2026-01-01T00:00:00.000Z"),
        retentionExpiresAt: new Date("2026-02-01T00:00:00.000Z"),
      },
    })
    const decision = await prisma.emailClassificationDecision.create({
      data: {
        id: "expired-restored-decision",
        tenantId: "tenant-b",
        emailIngestId: ingest.id,
        category: "marketing_newsletter",
        confidence: 0.99,
        route: "excluded",
        reasonCodes: ["newsletter_headers_detected"],
        evidenceReferences: ["metadata:headers.listId"],
      },
    })
    const olderUnlinkedDecision = await prisma.emailClassificationDecision.create({
      data: {
        id: "expired-restored-older-unlinked-decision",
        tenantId: "tenant-b",
        emailIngestId: ingest.id,
        category: "spam_phishing",
        confidence: 1,
        route: "excluded",
        reasonCodes: ["phishing_language_detected"],
        evidenceReferences: ["semantic:message-body"],
        ruleVersion: "sales-mail-rules/private-old",
        classifierVersion: "private-classifier-old",
        modelVersion: "private-model-old",
        createdAt: new Date("2025-01-01T00:00:00.000Z"),
      },
    })
    await prisma.emailClassificationOverride.create({
      data: {
        id: "expired-restored-override",
        tenantId: "tenant-b",
        emailIngestId: ingest.id,
        decisionId: decision.id,
        category: "uncertain",
        reason: "filtered_mail_restore",
      },
    })
    await prisma.conversation.create({
      data: {
        id: "expired-restored-conversation",
        tenantId: "tenant-b",
        channel: "email",
        externalThreadId: "expired-restored-thread",
        emailIngestId: ingest.id,
        classificationDecisionId: decision.id,
        salesCategory: "uncertain",
      },
    })

    await expect(repository.cleanupExpiredFiltered({
      tenantId: "tenant-b",
      limit: 10,
    })).resolves.toEqual({ deleted: 1 })
    await expect(prisma.emailIngest.findUniqueOrThrow({ where: { id: ingest.id } }))
      .resolves.toMatchObject({
        senderAddress: "",
        senderName: "",
        subject: "",
        receivedAt: null,
        sourceState: "expired",
      })
    expect(await prisma.emailClassificationOverride.count({
      where: { emailIngestId: ingest.id },
    })).toBe(0)
    expect(await prisma.emailClassificationDecision.count({
      where: { id: decision.id },
    })).toBe(1)
    expect(await prisma.emailClassificationDecision.count({
      where: { id: olderUnlinkedDecision.id },
    })).toBe(0)
    expect(await prisma.conversation.count({
      where: { id: "expired-restored-conversation" },
    })).toBe(1)
  })

  it("keeps expired tombstones write-closed against delayed decision and override retries", async () => {
    const repository = createPrismaEmailClassificationRepository(prisma, {
      now: () => new Date("2026-09-01T09:00:00.000Z"),
    })
    const { ingest } = await repository.reserveIngest({
      ...ingestInput("1050"), tenantId: "tenant-b", channelAccountId: "account-2",
    })
    const decisionInput = {
      tenantId: "tenant-b",
      emailIngestId: ingest.id,
      idempotencyKey: "expired-retry-decision-1050",
      category: "marketing_newsletter" as const,
      confidence: 0.98,
      route: "excluded" as const,
      reasonCodes: ["newsletter_headers_detected"],
      evidenceReferences: ["metadata:headers.listId"],
      ruleVersion: "sales-mail-rules/v1",
      classifierVersion: "",
      modelVersion: "",
    }
    const decision = await repository.recordDecision(decisionInput)
    const overrideInput = {
      tenantId: "tenant-b",
      emailIngestId: ingest.id,
      decisionId: decision.id,
      idempotencyKey: "expired-retry-override-1050",
      category: "uncertain" as const,
      reason: "manual_review",
      actorMemberId: null,
    }
    await repository.recordOverride(overrideInput)
    await prisma.emailIngest.update({
      where: { id: ingest.id },
      data: { retentionExpiresAt: new Date("2026-09-01T09:00:00.000Z") },
    })
    await expect(repository.cleanupExpiredFiltered({ tenantId: "tenant-b", limit: 1 })).resolves.toEqual({ deleted: 1 })

    await expect(repository.recordDecision(decisionInput)).rejects.toMatchObject({ code: "source_expired" })
    await expect(repository.recordOverride(overrideInput)).rejects.toMatchObject({ code: "source_expired" })
    await expect(repository.queueRestore({
      tenantId: "tenant-b", emailIngestId: ingest.id, actorMemberId: null,
    })).rejects.toMatchObject({ code: "source_expired" })
    expect(await prisma.emailClassificationDecision.count({ where: { emailIngestId: ingest.id } })).toBe(0)
    expect(await prisma.emailClassificationOverride.count({ where: { emailIngestId: ingest.id } })).toBe(0)
  })

  it("rejects uncertain persistence into lead-bearing or draft-bearing conversations", async () => {
    const repository = classificationRepository(prisma)
    const inbound = createPrismaInboundEmailRepository(prisma)
    const conversations = await Promise.all([
      prisma.conversation.create({
        data: {
          id: "uncertain-lead-conversation",
          tenantId: "default",
          channel: "email",
          externalThreadId: "existing:uncertain:lead",
          leadId: "lead-existing",
        },
      }),
      prisma.conversation.create({
        data: {
          id: "uncertain-draft-conversation",
          tenantId: "default",
          channel: "email",
          externalThreadId: "existing:uncertain:draft",
          aiDraft: { paragraphs: ["Existing draft"] },
          aiNote: "Existing draft note",
        },
      }),
    ])

    for (const [index, conversation] of conversations.entries()) {
      const uid = String(1030 + index)
      const { ingest } = await repository.reserveIngest(ingestInput(uid))
      const decision = await repository.recordDecision({
        tenantId: "default",
        emailIngestId: ingest.id,
        idempotencyKey: `uncertain-existing-${uid}`,
        category: "uncertain",
        confidence: 0.5,
        route: "uncertain",
        reasonCodes: ["semantic_fallback_required"],
        evidenceReferences: ["metadata:normalizedSubject"],
        ruleVersion: "sales-mail-rules/v1",
        classifierVersion: "",
        modelVersion: "",
      })

      await expect(inbound.persistInboundMessage({
        tenantId: "default",
        channelAccountId: "account-1",
        conversationId: conversation.id,
        message: parsedEmail(uid),
        classification: {
          emailIngestId: ingest.id,
          decisionId: decision.id,
        },
      })).rejects.toThrow()
      expect(await prisma.message.count({ where: { mailboxUid: uid } })).toBe(0)
    }

    await expect(prisma.conversation.findUniqueOrThrow({ where: { id: "uncertain-lead-conversation" } })).resolves.toMatchObject({
      leadId: "lead-existing",
      classificationDecisionId: null,
    })
    await expect(prisma.conversation.findUniqueOrThrow({ where: { id: "uncertain-draft-conversation" } })).resolves.toMatchObject({
      aiDraft: { paragraphs: ["Existing draft"] },
      aiNote: "Existing draft note",
      classificationDecisionId: null,
    })
  })
})

function classificationRepository(client: PrismaClient) {
  return createPrismaEmailClassificationRepository(client, {
    now: () => new Date("2026-07-30T09:00:00.000Z"),
  })
}

function ingestInput(uid: string) {
  return {
    tenantId: "default",
    channelAccountId: "account-1",
    mailboxName: "INBOX",
    uidValidity: "9001",
    uid,
    senderAddress: "newsletter@example.com",
    senderName: "Newsletter",
    subject: "Monthly update",
    receivedAt: new Date("2026-07-29T01:00:00.000Z"),
  }
}

function account(id: string, tenantId: string, email: string) {
  return {
    id,
    tenantId,
    provider: "alibaba-mail",
    email,
    username: email,
    encryptedSecret: "encrypted",
  }
}

function parsedEmail(uid: string, overrides: Partial<ParsedInboundEmail> = {}): ParsedInboundEmail {
  return {
    uid,
    uidValidity: "9001",
    mailboxName: "INBOX",
    rfcMessageId: `<message-${uid}@example.com>`,
    inReplyTo: "",
    references: [],
    fromName: "Newsletter",
    fromAddress: "newsletter@example.com",
    toAddress: "sales@example.com",
    subject: "Monthly update",
    normalizedSubject: "monthly update",
    classificationMetadata: {
      senderAddress: "newsletter@example.com",
      subject: "Monthly update",
      normalizedSubject: "monthly update",
      rfcMessageId: `<message-${uid}@example.com>`,
      inReplyTo: "",
      references: [],
      headers: {},
    },
    text: "Please review this ambiguous message.",
    receivedAt: new Date("2026-07-29T01:00:00.000Z"),
    attachments: [],
    ...overrides,
  }
}
