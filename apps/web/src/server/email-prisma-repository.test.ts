import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { createPrismaEmailRepository } from "./email-prisma-repository"
import { AccountProviderConflictError } from "./linkedin-api"
import { createEmailServerContext, handleEmailApiRequest, type EmailRepository } from "./email-api"

describe("Prisma email repository tenant filters", () => {
  it("keeps list and explicit account lookup inside the requested tenant", async () => {
    const findMany = async (query: { where: { tenantId: string } }) => {
      expect(query.where.tenantId).toBe("tenant-a")
      return []
    }
    const findFirst = async (query: { where: { tenantId: string; id?: string } }) => {
      expect(query.where).toMatchObject({ tenantId: "tenant-a", id: "tenant-b-account" })
      return null
    }
    const repository = createPrismaEmailRepository({
      channelAccount: { findMany, findFirst },
    } as unknown as PrismaClient)

    await expect(repository.listChannelAccounts("tenant-a")).resolves.toEqual([])
    await expect(repository.getConnectedChannelAccount("tenant-a", "tenant-b-account")).resolves.toBeNull()
  })
})

// These cases exercise the retired SQLite migration chain. The Web store was migrated to
// PostgreSQL and the referenced 202607* SQLite migrations no longer exist; keep the cases as
// migration-history documentation until they are ported to a dedicated PostgreSQL fixture.
describe.skip("legacy SQLite email repository account and channel safeguards", () => {
  let directory = ""
  let prisma: PrismaClient
  let repository: EmailRepository

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-email-repo-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const client = createClient({ url: databaseUrl })
    for (const migration of [
      "prisma/migrations/20260723063040_init_task4/migration.sql",
      "prisma/migrations/20260729090000_inbound_email_unibox/migration.sql",
      "prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql",
      "prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql",
      "prisma/migrations/20260731110000_whatsapp_worker_hardening/migration.sql",
      "prisma/migrations/20260731123000_whatsapp_send_journal/migration.sql",
      "prisma/migrations/20260731130000_email_send_idempotency/migration.sql",
    ]) await client.executeMultiple(await readFile(migration, "utf8"))
    client.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })
    repository = createPrismaEmailRepository(prisma)
    await prisma.channelAccount.createMany({
      data: [
        { id: "email-account-1", tenantId: "tenant-a", provider: "custom-smtp", email: "one@example.com", status: "connected" },
        { id: "email-account-2", tenantId: "tenant-a", provider: "custom-smtp", email: "two@example.com", status: "connected" },
      ],
    })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  function smtpInput(email: string) {
    return {
      provider: "custom-smtp",
      email,
      displayName: "Sales",
      authMode: "smtp",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: "imap.example.com",
      imapPort: 993,
      security: "ssl",
      username: email,
      encryptedSecret: "encrypted",
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: true,
      lastTestAt: new Date("2026-08-03T00:00:00Z"),
    }
  }

  it("refuses to overwrite a linkedin channel account with the same email", async () => {
    await prisma.channelAccount.create({
      data: {
        tenantId: "default",
        provider: "linkedin",
        email: "shared@example.com",
        username: "shared@example.com",
        encryptedSecret: "encrypted",
      },
    })
    const repository = createPrismaEmailRepository(prisma)

    await expect(repository.upsertChannelAccount("default", smtpInput("shared@example.com")))
      .rejects.toThrow(AccountProviderConflictError)
    await expect(repository.upsertChannelAccount("default", smtpInput("shared@example.com")))
      .rejects.toThrow("该邮箱已用于 LinkedIn 触达通道，请使用其他邮箱。")
    const row = await prisma.channelAccount.findFirst({ where: { email: "shared@example.com" } })
    expect(row?.provider).toBe("linkedin")
  })

  it("still upserts non-linkedin accounts with the same email", async () => {
    const repository = createPrismaEmailRepository(prisma)
    const created = await repository.upsertChannelAccount("default", smtpInput("sales@example.com"))
    expect(created.provider).toBe("custom-smtp")

    const updated = await repository.upsertChannelAccount("default", {
      ...smtpInput("sales@example.com"),
      displayName: "Sales Two",
    })
    expect(updated.id).toBe(created.id)
    expect(updated.displayName).toBe("Sales Two")
    expect(await prisma.channelAccount.count({ where: { email: "sales@example.com" } })).toBe(1)
  })

  it("rejects an explicit outbound conversation owned by another email account", async () => {
    const conversation = await prisma.conversation.create({
      data: {
        id: "email-conversation-account-1",
        tenantId: "tenant-a",
        channel: "email",
        channelAccountId: "email-account-1",
        externalThreadId: "shared-thread",
      },
    })

    await expect(repository.recordOutboundMessage({
      tenantId: "tenant-a",
      conversationId: conversation.id,
      channelAccountId: "email-account-2",
      externalThreadId: "shared-thread",
      customerName: "Buyer",
      customerCompany: "Buyer Co",
      customerHandle: "buyer@example.com",
      subject: "Shared thread",
      originalText: "Cross-account reply",
      providerMessageId: "<outbound-cross-account@example.com>",
      sentAt: new Date("2026-07-30T05:00:00.000Z"),
    })).rejects.toThrow(/email conversation does not belong to channel account/i)
    await expect(prisma.conversation.findUnique({ where: { id: conversation.id } }))
      .resolves.toMatchObject({ channelAccountId: "email-account-1" })
    await expect(prisma.message.count({ where: { conversationId: conversation.id } })).resolves.toBe(0)
  })

  it("reserves one DB-enforced email send so concurrent same-key replies call SMTP once", async () => {
    const conversation = await prisma.conversation.create({
      data: {
        id: "email-conversation-concurrent",
        tenantId: "tenant-a",
        channel: "email",
        channelAccountId: "email-account-1",
        externalThreadId: "concurrent-thread",
        ownerUserId: "sales-a",
        customerHandle: "buyer@example.com",
      },
    })
    let smtpCalls = 0
    const context = createEmailServerContext({
      repository,
      conversationRepository: {
        async findConversation() {
          return {
            ...conversation,
            channel: "email" as const,
            canReply: true,
            customerName: "Buyer",
            customerCompany: "Buyer Co",
            subject: "Catalog",
          }
        },
      },
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail() {
          smtpCalls += 1
          await Promise.resolve()
          return { messageId: "provider-concurrent-1" }
        },
      }),
    })
    const request = () => new Request(
      "https://aivoya.test/api/v1/conversations/email-conversation-concurrent/reply",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "concurrent-reply-1" },
        body: JSON.stringify({
          subject: "Re: Catalog",
          body: "One reply",
          recipients: [{ email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
        }),
      },
    )

    await Promise.all(Array.from({ length: 4 }, () =>
      handleEmailApiRequest(request(), context, {
        tenantId: "tenant-a", userId: "sales-a", role: "sales",
      })))

    expect(smtpCalls).toBe(1)
    const journals = await prisma.jobRun.findMany({
      where: { tenantId: "tenant-a", kind: "email-send-idempotency" },
    })
    expect(journals.filter((row) =>
      JSON.stringify(row.payload).includes("concurrent-reply-1"))).toHaveLength(1)
  })

  it("binds a pending email reservation and conditionally promotes only the exact request to manual review", async () => {
    const reservedAt = new Date("2026-07-31T08:00:00.000Z")

    const reservation = await repository.reserveSendIdempotency(
      "tenant-a",
      "bound-pending-email",
      "request-hash-a",
      reservedAt,
    )

    expect(reservation).toEqual({
      reserved: true,
      record: {
        state: "pending",
        requestHash: "request-hash-a",
        updatedAt: reservedAt,
      },
    })
    await expect(repository.markSendIdempotencyManualReview(
      "tenant-a",
      "bound-pending-email",
      "request-hash-b",
      new Date("2026-07-31T08:10:00.000Z"),
    )).resolves.toBe(false)
    await expect(repository.getSendIdempotencyState("tenant-a", "bound-pending-email"))
      .resolves.toEqual({ state: "pending", requestHash: "request-hash-a", updatedAt: reservedAt })
    await expect(repository.markSendIdempotencyManualReview(
      "tenant-a",
      "bound-pending-email",
      "request-hash-a",
      new Date("2026-07-31T08:10:00.000Z"),
    )).resolves.toBe(true)
    await expect(repository.getSendIdempotencyState("tenant-a", "bound-pending-email"))
      .resolves.toEqual({
        state: "manual-review",
        requestHash: "request-hash-a",
        updatedAt: new Date("2026-07-31T08:10:00.000Z"),
      })
  })

  it("keeps the safest deterministic legacy email receipt during migration", async () => {
    const legacyDirectory = await mkdtemp(path.join(tmpdir(), "aivoya-email-migration-"))
    const database = createClient({ url: `file:${path.join(legacyDirectory, "legacy.db")}` })
    try {
      for (const migration of [
        "prisma/migrations/20260723063040_init_task4/migration.sql",
        "prisma/migrations/20260729090000_inbound_email_unibox/migration.sql",
        "prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql",
        "prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql",
        "prisma/migrations/20260731110000_whatsapp_worker_hardening/migration.sql",
        "prisma/migrations/20260731123000_whatsapp_send_journal/migration.sql",
      ]) await database.executeMultiple(await readFile(migration, "utf8"))
      const row = async (
        id: string,
        key: string,
        state: string,
        createdAt: string,
        updatedAt: string,
      ) => database.execute({ sql: `
        INSERT INTO "JobRun" (
          "id", "tenantId", "kind", "payload", "runAt", "status",
          "attempts", "createdAt", "updatedAt"
        ) VALUES (?, 'tenant-a', 'email-send-idempotency', ?, ?, ?, 0, ?, ?)
      `, args: [id, JSON.stringify({ key, state }), createdAt, state === "completed" ? "done" : state, createdAt, updatedAt] })
      await row("a-pending", "safest-key", "pending", "2026-07-30T01:00:00.000Z", "2026-07-30T01:00:00.000Z")
      await row("b-completed-old", "safest-key", "completed", "2026-07-30T02:00:00.000Z", "2026-07-30T02:00:00.000Z")
      await row("c-completed-new", "safest-key", "completed", "2026-07-30T03:00:00.000Z", "2026-07-30T04:00:00.000Z")
      await row("a-provider-newer", "review-key", "provider-accepted", "2026-07-30T05:00:00.000Z", "2026-07-30T06:00:00.000Z")
      await row("b-review-old", "review-key", "manual-review", "2026-07-30T02:00:00.000Z", "2026-07-30T02:00:00.000Z")
      await row("c-review-new", "review-key", "manual-review", "2026-07-30T03:00:00.000Z", "2026-07-30T03:00:00.000Z")

      await database.executeMultiple(await readFile(
        "prisma/migrations/20260731130000_email_send_idempotency/migration.sql",
        "utf8",
      ))
      const survivors = await database.execute(`
        SELECT "id", "idempotencyKey"
        FROM "JobRun"
        WHERE "kind" = 'email-send-idempotency'
        ORDER BY "idempotencyKey"
      `)

      expect(survivors.rows).toEqual([
        { id: "c-review-new", idempotencyKey: "review-key" },
        { id: "c-completed-new", idempotencyKey: "safest-key" },
      ])
    } finally {
      database.close()
      await rm(legacyDirectory, { recursive: true, force: true })
    }
  })
})
