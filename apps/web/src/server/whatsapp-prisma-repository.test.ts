import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { DatabaseSync } from "node:sqlite"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { Prisma, PrismaClient } from "@prisma/client"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  createPrismaWhatsAppRepository,
  WhatsAppLifecycleCooldownError,
} from "./whatsapp-prisma-repository"
import type { WhatsAppAttachmentStore } from "./attachment-storage"
import type { RequestActor } from "./request-actor"

const migrationRoot = fileURLToPath(new URL("../../prisma/migrations", import.meta.url))
const migrationFiles = [
  join(migrationRoot, "20260723063040_init_task4/migration.sql"),
  join(migrationRoot, "20260729090000_inbound_email_unibox/migration.sql"),
]
const whatsappMigration = join(migrationRoot, "20260730120000_native_whatsapp_worker/migration.sql")
const crmMigration = join(migrationRoot, "20260730154000_unibox_crm_scoring_filtering/migration.sql")
const hardeningMigration = join(migrationRoot, "20260731110000_whatsapp_worker_hardening/migration.sql")
const sendJournalMigration = join(migrationRoot, "20260731123000_whatsapp_send_journal/migration.sql")
const authenticationSafetyMigration = join(
  migrationRoot,
  "20260804090000_whatsapp_authentication_safety/migration.sql",
)

describe("native WhatsApp persistence migration", () => {
  const temporaryDirectories: string[] = []

  afterEach(async () => {
    await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
  })

  it("applies all WhatsApp migrations to a fresh SQLite database", async () => {
    const database = await createDatabase(temporaryDirectories)

    applyMigrations(database, [
      ...migrationFiles,
      whatsappMigration,
      crmMigration,
      hardeningMigration,
      sendJournalMigration,
      authenticationSafetyMigration,
    ])

    expect(tableNames(database)).toEqual(expect.arrayContaining([
      "Conversation",
      "WhatsAppAccount",
      "WhatsAppJob",
      "WhatsAppEvent",
    ]))
    expect(columnNames(database, "Conversation")).toEqual(expect.arrayContaining(["channelAccountId", "ownerUserId"]))
    expect(columnNames(database, "Message")).toEqual(expect.arrayContaining([
      "sendAttemptToken",
      "sendStartedAt",
      "sendReviewRequiredAt",
    ]))
    expect(columnNames(database, "WhatsAppAccount")).toEqual(expect.arrayContaining([
      "authAttemptStartedAt",
      "authAttemptExpiresAt",
      "reconnectAllowedAt",
      "consecutiveAuthFailures",
    ]))
    database.close()
  })

  it("adds durable event attempt limits and WhatsApp-only provider-message uniqueness", async () => {
    const database = await createDatabase(temporaryDirectories)

    applyMigrations(database, [...migrationFiles, whatsappMigration, hardeningMigration])

    expect(columnNames(database, "WhatsAppEvent")).toContain("maxAttempts")
    const index = database.prepare(`
      SELECT "sql"
      FROM "sqlite_master"
      WHERE "type" = 'index'
        AND "name" = 'Message_whatsapp_channelAccountId_providerMessageId_key'
    `).get() as { sql?: string } | undefined
    expect(index?.sql).toMatch(
      /UNIQUE INDEX[\s\S]+ON "Message"\("channelAccountId", "providerMessageId"\)[\s\S]+WHERE "channel" = 'whatsapp' AND "providerMessageId" <> ''/i,
    )
    database.close()
  })

  it("backfills a safe token for a legacy provider-accepted outgoing message", async () => {
    const database = await createDatabase(temporaryDirectories)
    applyMigrations(database, [...migrationFiles, whatsappMigration, hardeningMigration])
    database.exec(`
      INSERT INTO "Message" (
        "id", "conversationId", "channelAccountId", "channel", "direction",
        "originalText", "providerMessageId", "status", "sentAt", "createdAt"
      ) VALUES (
        'legacy-provider-accepted-message', 'legacy-conversation', 'legacy-account',
        'whatsapp', 'outgoing', 'accepted before migration',
        'legacy-provider-id', 'provider-accepted',
        '2026-07-30T04:00:01.000Z', '2026-07-30T04:00:00.000Z'
      );
    `)

    applyMigrations(database, [sendJournalMigration])

    const row = database.prepare(`
      SELECT "sendAttemptToken", "sendStartedAt"
      FROM "Message"
      WHERE "id" = 'legacy-provider-accepted-message'
    `).get() as { sendAttemptToken: string | null; sendStartedAt: string | null }
    expect(row).toEqual({
      sendAttemptToken: "legacy-provider-accepted:legacy-provider-accepted-message",
      sendStartedAt: "2026-07-30T04:00:01.000Z",
    })
    database.close()
  })

  it("aborts duplicate WhatsApp provider IDs without partial schema and succeeds after cleanup", async () => {
    const database = await createDatabase(temporaryDirectories)
    applyMigrations(database, [...migrationFiles, whatsappMigration])
    database.exec(`
      INSERT INTO "Message" (
        "id", "conversationId", "channelAccountId", "channel", "direction",
        "originalText", "providerMessageId", "status"
      ) VALUES
        ('duplicate-provider-a', 'conversation-a', 'whatsapp-account-a', 'whatsapp',
         'incoming', 'first duplicate', 'legacy-duplicate-provider', 'received'),
        ('duplicate-provider-b', 'conversation-b', 'whatsapp-account-a', 'whatsapp',
         'incoming', 'second duplicate', 'legacy-duplicate-provider', 'received');
    `)

    expect(() => applyMigrations(database, [hardeningMigration])).toThrow(
      /native WhatsApp hardening migration aborted: duplicate non-empty WhatsApp provider message IDs/i,
    )
    expect(columnNames(database, "WhatsAppEvent")).not.toContain("maxAttempts")
    expect(indexNames(database, "Message")).not.toContain(
      "Message_whatsapp_channelAccountId_providerMessageId_key",
    )

    database.exec(`DELETE FROM "Message" WHERE "id" = 'duplicate-provider-b'`)
    expect(() => applyMigrations(database, [hardeningMigration])).not.toThrow()
    expect(columnNames(database, "WhatsAppEvent")).toContain("maxAttempts")
    expect(indexNames(database, "Message")).toContain(
      "Message_whatsapp_channelAccountId_providerMessageId_key",
    )
    database.close()
  })

  it("backfills a legacy email conversation account before replacing thread uniqueness", async () => {
    const database = await createDatabase(temporaryDirectories)
    applyMigrations(database, migrationFiles)
    seedLegacyConversation(database, ["email-account-1"])

    applyMigrations(database, [whatsappMigration])

    const row = database.prepare(
      `SELECT "channelAccountId" FROM "Conversation" WHERE "id" = 'legacy-conversation'`,
    ).get() as { channelAccountId: string | null }
    expect(row.channelAccountId).toBe("email-account-1")
    expect(indexNames(database, "Conversation")).toContain(
      "Conversation_tenantId_channel_channelAccountId_externalThreadId_key",
    )
    expect(indexNames(database, "Conversation")).not.toContain(
      "Conversation_tenantId_channel_externalThreadId_key",
    )
    database.close()
  })

  it("aborts an ambiguous legacy upgrade instead of choosing one message account", async () => {
    const database = await createDatabase(temporaryDirectories)
    applyMigrations(database, migrationFiles)
    seedLegacyConversation(database, ["email-account-1", "email-account-2"])

    expect(() => applyMigrations(database, [whatsappMigration])).toThrow(
      /native WhatsApp migration aborted: ambiguous legacy conversation has messages from multiple channel accounts/i,
    )
    database.close()
  })

  it("aborts a legacy upgrade when an email conversation has no account-bearing message", async () => {
    const database = await createDatabase(temporaryDirectories)
    applyMigrations(database, migrationFiles)
    seedLegacyConversation(database, [])

    expect(() => applyMigrations(database, [whatsappMigration])).toThrow(
      /native WhatsApp migration aborted: legacy email conversation has no channel account/i,
    )
    database.close()
  })
})

describe("WhatsApp Prisma repository", () => {
  const temporaryDirectories: string[] = []
  let primaryClient: PrismaClient
  let competingClient: PrismaClient

  beforeEach(async () => {
    const databasePath = await createMigratedDatabase(temporaryDirectories)
    const databaseUrl = `file:${databasePath}`
    primaryClient = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })
    competingClient = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })
  })

  afterEach(async () => {
    await Promise.all([primaryClient.$disconnect(), competingClient.$disconnect()])
    await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
  })

  it("projects literal authentication safety defaults from a migrated account", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-auth-defaults"), {
      sessionKey: "opaque-session-auth-defaults",
      credentialStorageKey: "credentials/auth-defaults",
    })

    expect(account).toMatchObject({
      authAttemptStartedAt: null,
      authAttemptExpiresAt: null,
      reconnectAllowedAt: null,
      consecutiveAuthFailures: 0,
    })
  })

  it("keeps the same external chat separate per account and singular within one account", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const firstAccount = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-a",
      credentialStorageKey: "credentials/session-a",
    })
    const secondAccount = await repository.createAccount(salesActor("tenant-a", "sales-b"), {
      sessionKey: "opaque-session-b",
      credentialStorageKey: "credentials/session-b",
    })

    const first = await repository.persistInboundMessage({
      accountId: firstAccount.id,
      externalChatId: "15551234567@c.us",
      providerMessageId: "provider-message-a1",
      senderHandle: "+15551234567",
      text: "Hello from account A",
      occurredAt: new Date("2026-07-30T01:00:00.000Z"),
    })
    const second = await repository.persistInboundMessage({
      accountId: secondAccount.id,
      externalChatId: "15551234567@c.us",
      providerMessageId: "provider-message-b1",
      senderHandle: "+15551234567",
      text: "Hello from account B",
      occurredAt: new Date("2026-07-30T01:01:00.000Z"),
    })
    const followUp = await repository.persistInboundMessage({
      accountId: firstAccount.id,
      externalChatId: "15551234567@c.us",
      providerMessageId: "provider-message-a2",
      senderHandle: "+15551234567",
      text: "Follow-up through account A",
      occurredAt: new Date("2026-07-30T01:02:00.000Z"),
    })

    expect(first.conversationId).not.toBe(second.conversationId)
    expect(followUp.conversationId).toBe(first.conversationId)
    await expect(primaryClient.conversation.count({
      where: { tenantId: "tenant-a", channel: "whatsapp", externalThreadId: "15551234567@c.us" },
    })).resolves.toBe(2)
  })

  it("does not overwrite an existing WhatsApp customer name with a later empty sender name", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-name"), {
      sessionKey: "opaque-session-customer-name",
      credentialStorageKey: "credentials/customer-name",
    })
    const first = await repository.persistInboundMessage({
      accountId: account.id,
      externalChatId: "15551234567@c.us",
      providerMessageId: "provider-name-1",
      senderHandle: "+15551234567",
      senderName: "Known Buyer",
      text: "Initial message",
      occurredAt: new Date("2026-07-30T01:00:00.000Z"),
    })
    await repository.persistInboundMessage({
      accountId: account.id,
      externalChatId: "15551234567@c.us",
      providerMessageId: "provider-name-2",
      senderHandle: "+15551234567",
      senderName: "   ",
      text: "Follow-up without a sender name",
      occurredAt: new Date("2026-07-30T01:01:00.000Z"),
    })

    await expect(primaryClient.conversation.findUnique({ where: { id: first.conversationId } }))
      .resolves.toMatchObject({ customerName: "Known Buyer" })
  })

  it("deduplicates provider events within an account but not across accounts", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const firstAccount = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-event-a",
      credentialStorageKey: "credentials/event-a",
    })
    const secondAccount = await repository.createAccount(salesActor("tenant-a", "sales-b"), {
      sessionKey: "opaque-session-event-b",
      credentialStorageKey: "credentials/event-b",
    })

    const first = await repository.enqueueEvent({
      accountId: firstAccount.id,
      providerEventId: "event-1",
      type: "message-received",
      payload: { body: "first" },
    })
    const duplicate = await repository.enqueueEvent({
      accountId: firstAccount.id,
      providerEventId: "event-1",
      type: "message-received",
      payload: { body: "ignored duplicate" },
    })
    const otherAccount = await repository.enqueueEvent({
      accountId: secondAccount.id,
      providerEventId: "event-1",
      type: "message-received",
      payload: { body: "second account" },
    })

    expect(duplicate.id).toBe(first.id)
    expect(otherAccount.id).not.toBe(first.id)
    await expect(primaryClient.whatsAppEvent.count()).resolves.toBe(2)
  })

  it("scopes job idempotency to its account", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const firstAccount = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-job-a",
      credentialStorageKey: "credentials/job-a",
    })
    const secondAccount = await repository.createAccount(salesActor("tenant-a", "sales-b"), {
      sessionKey: "opaque-session-job-b",
      credentialStorageKey: "credentials/job-b",
    })

    const first = await repository.enqueueJob({
      accountId: firstAccount.id,
      type: "send-text",
      idempotencyKey: "send-1",
      payload: { recipient: "+15551234567", text: "first" },
    })
    const duplicate = await repository.enqueueJob({
      accountId: firstAccount.id,
      type: "send-text",
      idempotencyKey: "send-1",
      payload: { recipient: "+15551234567", text: "ignored duplicate" },
    })
    const otherAccount = await repository.enqueueJob({
      accountId: secondAccount.id,
      type: "send-text",
      idempotencyKey: "send-1",
      payload: { recipient: "+15551234567", text: "second account" },
    })

    expect(duplicate.id).toBe(first.id)
    expect(otherAccount.id).not.toBe(first.id)
    await expect(primaryClient.whatsAppJob.count()).resolves.toBe(2)
  })

  it("atomically accepts owner-scoped lifecycle state and durable work", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-lifecycle")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-lifecycle",
      credentialStorageKey: "credentials/lifecycle",
    })

    const accepted = await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: { pairingPhoneNumber: "+15551234567" },
      idempotencyKey: "lifecycle:connect:1",
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      maxAttempts: 5,
    })

    expect(accepted).toMatchObject({
      account: { id: account.id, status: "connecting" },
      job: { accountId: account.id, status: "pending", type: "start-session" },
    })
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ status: "connecting" })
    await expect(primaryClient.whatsAppJob.count({
      where: { accountId: account.id, idempotencyKey: "lifecycle:connect:1" },
    })).resolves.toBe(1)
    await primaryClient.whatsAppAccount.update({
      where: { id: account.id },
      data: { status: "connected" },
    })
    const replay = await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "lifecycle:connect:1",
      availableAt: new Date("2026-07-31T08:02:00.000Z"),
      maxAttempts: 5,
    })
    expect(replay).toMatchObject({
      account: { status: "connected" },
      job: { id: accepted?.job.id },
    })
    await expect(repository.acceptLifecycle({
      actor: salesActor("tenant-a", "different-owner"),
      accountId: account.id,
      status: "stopped",
      type: "stop-session",
      payload: {},
      idempotencyKey: "lifecycle:stop:forbidden",
      availableAt: new Date("2026-07-31T08:01:00.000Z"),
      maxAttempts: 5,
    })).resolves.toBeNull()
  })

  it("reuses an active connection job when repeated clicks have different idempotency keys", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-connect-deduplication")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-connect-deduplication",
      credentialStorageKey: "credentials/connect-deduplication",
    })
    const first = await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "lifecycle:connect:first-click",
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
      maxAttempts: 5,
    })
    const repeated = await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "lifecycle:connect:second-click",
      availableAt: new Date("2026-07-31T08:00:01.000Z"),
      authAttemptExpiresAt: new Date("2026-07-31T09:00:00.000Z"),
      maxAttempts: 5,
    })

    expect(repeated?.job.id).toBe(first?.job.id)
    expect(repeated?.account).toMatchObject({
      authAttemptStartedAt: new Date("2026-07-31T08:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
    })
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({
        authAttemptStartedAt: new Date("2026-07-31T08:00:00.000Z"),
        authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
      })
    await expect(primaryClient.whatsAppJob.count({
      where: { accountId: account.id, type: "start-session" },
    })).resolves.toBe(1)
  })

  it("rejects an invalid authentication deadline before changing lifecycle state", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-invalid-auth-deadline")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-invalid-auth-deadline",
      credentialStorageKey: "credentials/invalid-auth-deadline",
    })

    await expect(repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "lifecycle:connect:invalid-auth-deadline",
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      authAttemptExpiresAt: new Date(Number.NaN),
      maxAttempts: 5,
    })).rejects.toThrow("authAttemptExpiresAt must be a valid date")
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ status: "disconnected", authAttemptStartedAt: null })
    await expect(primaryClient.whatsAppJob.count({ where: { accountId: account.id } })).resolves.toBe(0)
  })

  it("rejects a start during cooldown without creating work or changing timestamps", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-auth-cooldown")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-auth-cooldown",
      credentialStorageKey: "credentials/auth-cooldown",
    })
    const reconnectAllowedAt = new Date("2026-07-31T14:00:00.000Z")
    await primaryClient.whatsAppAccount.update({
      where: { id: account.id },
      data: { reconnectAllowedAt },
    })
    const before = await primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } })

    let cooldownError: unknown
    try {
      await repository.acceptLifecycle({
        actor,
        accountId: account.id,
        status: "connecting",
        type: "start-session",
        payload: {},
        idempotencyKey: "lifecycle:connect:during-cooldown",
        availableAt: new Date("2026-07-31T08:00:00.000Z"),
        authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
        maxAttempts: 5,
      })
    } catch (error) {
      cooldownError = error
    }
    expect(cooldownError).toBeInstanceOf(WhatsAppLifecycleCooldownError)
    expect(cooldownError).toMatchObject({ reconnectAllowedAt })

    await expect(primaryClient.whatsAppJob.count({ where: { accountId: account.id } })).resolves.toBe(0)
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        authAttemptStartedAt: before.authAttemptStartedAt,
        authAttemptExpiresAt: before.authAttemptExpiresAt,
        reconnectAllowedAt: before.reconnectAllowedAt,
        createdAt: before.createdAt,
        updatedAt: before.updatedAt,
      })
  })

  it.each([
    ["stop", "stop-session", "stopped"],
    ["delete", "delete-session", "deleting"],
  ] as const)("%s acceptance clears active authentication timestamps", async (suffix, type, status) => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", `sales-auth-${suffix}`)
    const account = await repository.createAccount(actor, {
      sessionKey: `opaque-session-auth-${suffix}`,
      credentialStorageKey: `credentials/auth-${suffix}`,
    })
    await primaryClient.whatsAppAccount.update({
      where: { id: account.id },
      data: {
        status: "connecting",
        authAttemptStartedAt: new Date("2026-07-31T08:00:00.000Z"),
        authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
      },
    })

    const accepted = await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status,
      type,
      payload: {},
      idempotencyKey: `lifecycle:${suffix}:clear-auth-attempt`,
      availableAt: new Date("2026-07-31T08:01:00.000Z"),
      maxAttempts: 5,
    })

    expect(accepted?.account).toMatchObject({
      status,
      authAttemptStartedAt: null,
      authAttemptExpiresAt: null,
    })
  })

  it("counts one authentication failure per attempt and starts cooldown at the second failure", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-auth-failure-counting")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-auth-failure-counting",
      credentialStorageKey: "credentials/auth-failure-counting",
    })
    const firstAttempt = new Date("2026-07-31T08:00:00.000Z")
    await primaryClient.whatsAppAccount.update({
      where: { id: account.id },
      data: {
        status: "connecting",
        authAttemptStartedAt: firstAttempt,
        authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
      },
    })

    const firstFailure = {
      accountId: account.id,
      authAttemptStartedAt: firstAttempt,
      failedAt: new Date("2026-07-31T08:04:00.000Z"),
      error: "First authentication failed",
      failureThreshold: 2 as const,
      cooldownMs: 21_600_000 as const,
    }
    const competingRepository = createPrismaWhatsAppRepository(competingClient)
    await expect(Promise.all([
      repository.failAuthenticationAttempt(firstFailure),
      competingRepository.failAuthenticationAttempt(firstFailure),
    ])).resolves.toEqual(expect.arrayContaining([true, false]))
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        status: "action-required",
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        reconnectAllowedAt: null,
        consecutiveAuthFailures: 1,
        lastError: "First authentication failed",
      })

    const secondAttempt = new Date("2026-07-31T09:00:00.000Z")
    await primaryClient.whatsAppAccount.update({
      where: { id: account.id },
      data: {
        status: "reconnecting",
        authAttemptStartedAt: secondAttempt,
        authAttemptExpiresAt: new Date("2026-07-31T09:05:00.000Z"),
      },
    })
    await expect(repository.failAuthenticationAttempt({
      accountId: account.id,
      authAttemptStartedAt: secondAttempt,
      failedAt: new Date("2026-07-31T09:04:00.000Z"),
      error: "Second authentication failed",
      failureThreshold: 2,
      cooldownMs: 21_600_000,
    })).resolves.toBe(true)
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        status: "action-required",
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        reconnectAllowedAt: new Date("2026-07-31T15:04:00.000Z"),
        consecutiveAuthFailures: 2,
        lastError: "Second authentication failed",
      })
  })

  it("completes only the current authentication attempt and resets all guard state", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-auth-completion")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-auth-completion",
      credentialStorageKey: "credentials/auth-completion",
    })
    const currentAttempt = new Date("2026-07-31T10:00:00.000Z")
    await primaryClient.whatsAppAccount.update({
      where: { id: account.id },
      data: {
        status: "reconnecting",
        authAttemptStartedAt: currentAttempt,
        authAttemptExpiresAt: new Date("2026-07-31T10:05:00.000Z"),
        reconnectAllowedAt: new Date("2026-07-31T09:00:00.000Z"),
        consecutiveAuthFailures: 2,
        lastError: "Earlier failure",
      },
    })
    const beforeStaleCallbacks = await primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } })
    const staleAttempt = new Date("2026-07-31T08:00:00.000Z")

    await expect(repository.completeAuthenticationAttempt({
      accountId: account.id,
      authAttemptStartedAt: staleAttempt,
      connectedAt: new Date("2026-07-31T10:01:00.000Z"),
      phoneNumber: "+15551234567",
      displayName: "Stale Name",
    })).resolves.toBe(false)
    await expect(repository.failAuthenticationAttempt({
      accountId: account.id,
      authAttemptStartedAt: staleAttempt,
      failedAt: new Date("2026-07-31T10:01:00.000Z"),
      error: "Stale failure",
      failureThreshold: 2,
      cooldownMs: 21_600_000,
    })).resolves.toBe(false)
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toEqual(beforeStaleCallbacks)

    await expect(repository.completeAuthenticationAttempt({
      accountId: account.id,
      authAttemptStartedAt: currentAttempt,
      connectedAt: new Date("2026-07-31T10:02:00.000Z"),
      phoneNumber: "+15557654321",
      displayName: "  Connected Account  ",
    })).resolves.toBe(true)
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        status: "connected",
        phoneNumber: "+15557654321",
        displayName: "Connected Account",
        lastConnectedAt: new Date("2026-07-31T10:02:00.000Z"),
        lastError: null,
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        reconnectAllowedAt: null,
        consecutiveAuthFailures: 0,
      })
  })

  it("interrupts every unfinished start job without mutating non-authenticating accounts", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-auth-recovery")
    const createAttempt = async (
      suffix: string,
      status: "connecting" | "reconnecting" | "connected" | "action-required",
      failures: number,
    ) => {
      const account = await repository.createAccount(actor, {
        sessionKey: `opaque-session-auth-recovery-${suffix}`,
        credentialStorageKey: `credentials/auth-recovery-${suffix}`,
      })
      const attemptHour = String(failures + 7).padStart(2, "0")
      return primaryClient.whatsAppAccount.update({
        where: { id: account.id },
        data: {
          status,
          authAttemptStartedAt: new Date(`2026-07-31T${attemptHour}:00:00.000Z`),
          authAttemptExpiresAt: new Date(`2026-07-31T${attemptHour}:05:00.000Z`),
          consecutiveAuthFailures: failures,
        },
      })
    }
    const connecting = await createAttempt("connecting", "connecting", 0)
    const reconnecting = await createAttempt("reconnecting", "reconnecting", 1)
    const connected = await createAttempt("connected", "connected", 2)
    const actionRequired = await createAttempt("action-required", "action-required", 3)
    const addStartJob = (
      accountId: string,
      suffix: string,
      status: "pending" | "processing" | "retryable",
    ) =>
      primaryClient.whatsAppJob.create({
        data: {
          tenantId: actor.tenantId,
          accountId,
          type: "start-session",
          payload: {},
          idempotencyKey: `recovery:${suffix}`,
          status,
          availableAt: new Date("2026-07-31T07:00:00.000Z"),
          ...(status === "processing" ? {
            lockedAt: new Date("2026-07-31T08:00:00.000Z"),
            leaseExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
            lockedBy: "crashed-worker",
          } : {}),
        },
      })
    const [connectingJob, reconnectingJob, retryableJob, connectedJob, actionRequiredJob] = await Promise.all([
      addStartJob(connecting.id, "connecting", "pending"),
      addStartJob(reconnecting.id, "reconnecting", "processing"),
      addStartJob(reconnecting.id, "retryable", "retryable"),
      addStartJob(connected.id, "connected", "pending"),
      addStartJob(actionRequired.id, "action-required", "processing"),
    ])
    const connectedBefore = await primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: connected.id } })
    const actionRequiredBefore = await primaryClient.whatsAppAccount.findUniqueOrThrow({
      where: { id: actionRequired.id },
    })
    const interruptedAt = new Date("2026-07-31T12:00:00.000Z")

    await expect(repository.interruptAuthenticationAttempts(interruptedAt)).resolves.toBe(2)

    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: connecting.id } }))
      .resolves.toMatchObject({
        status: "action-required",
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        consecutiveAuthFailures: 0,
      })
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: reconnecting.id } }))
      .resolves.toMatchObject({
        status: "action-required",
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        consecutiveAuthFailures: 1,
      })
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: connected.id } }))
      .resolves.toEqual(connectedBefore)
    await expect(primaryClient.whatsAppAccount.findUniqueOrThrow({ where: { id: actionRequired.id } }))
      .resolves.toEqual(actionRequiredBefore)
    await expect(primaryClient.whatsAppJob.findMany({
      where: {
        id: {
          in: [connectingJob.id, reconnectingJob.id, retryableJob.id, connectedJob.id, actionRequiredJob.id],
        },
      },
      orderBy: { id: "asc" },
    })).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: connectingJob.id,
        status: "failed",
        failedAt: interruptedAt,
        lockedBy: null,
      }),
      expect.objectContaining({
        id: reconnectingJob.id,
        status: "failed",
        failedAt: interruptedAt,
        lockedBy: null,
      }),
      expect.objectContaining({
        id: retryableJob.id,
        status: "failed",
        failedAt: interruptedAt,
        lockedBy: null,
      }),
      expect.objectContaining({
        id: connectedJob.id,
        status: "failed",
        failedAt: interruptedAt,
        lockedBy: null,
      }),
      expect.objectContaining({
        id: actionRequiredJob.id,
        status: "failed",
        failedAt: interruptedAt,
        lockedBy: null,
      }),
    ]))
    await expect(repository.claimJob({
      workerId: "replacement-worker",
      now: interruptedAt,
      leaseDurationMs: 30_000,
    })).resolves.toBeNull()
  })

  it("atomically fences new lifecycle and send work once deletion is accepted", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const actor = salesActor("tenant-a", "sales-delete-fence")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-delete-fence",
      credentialStorageKey: "credentials/delete-fence",
    })
    const existingConversation = await repository.persistInboundMessage({
      accountId: account.id,
      externalChatId: "15551234567@c.us",
      providerMessageId: "provider-before-delete-fence",
      senderHandle: "+15551234567",
      text: "Existing conversation",
      occurredAt: new Date("2026-07-31T07:59:00.000Z"),
    })
    const deletion = await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "deleting",
      type: "delete-session",
      payload: {},
      idempotencyKey: "lifecycle:delete:fence",
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      maxAttempts: 5,
    })

    const lifecycleInputs = [
      [repository, "connecting", "start-session", "connect"],
      [competitor, "reconnecting", "start-session", "reconnect"],
      [repository, "stopped", "stop-session", "stop"],
    ] as const
    for (const [candidate, status, type, key] of lifecycleInputs) {
      await expect(candidate.acceptLifecycle({
        actor,
        accountId: account.id,
        status,
        type,
        payload: {},
        idempotencyKey: `lifecycle:${key}:after-delete`,
        availableAt: new Date("2026-07-31T08:00:01.000Z"),
        maxAttempts: 5,
      })).resolves.toBeNull()
    }
    await expect(repository.acceptPendingSend({
        accountId: account.id,
        externalChatId: "+15550000001",
        recipientHandle: "+15550000001",
        text: "Manual after delete",
        idempotencyKey: "manual:after-delete",
        createdAt: new Date("2026-07-31T08:00:01.000Z"),
        availableAt: new Date("2026-07-31T08:00:01.000Z"),
        maxAttempts: 5,
      })).rejects.toThrow()
    await expect(competitor.acceptPendingSend({
        accountId: account.id,
        conversationId: existingConversation.conversationId,
        externalChatId: "15551234567@c.us",
        recipientHandle: "+15551234567",
        text: "Reply after delete",
        idempotencyKey: "reply:after-delete",
        createdAt: new Date("2026-07-31T08:00:01.000Z"),
        availableAt: new Date("2026-07-31T08:00:01.000Z"),
        maxAttempts: 5,
      })).rejects.toThrow()
    await expect(competitor.enqueueJob({
        accountId: account.id,
        type: "start-session",
        payload: {},
        idempotencyKey: "internal:start:after-delete",
        availableAt: new Date("2026-07-31T08:00:01.000Z"),
        maxAttempts: 5,
      })).rejects.toThrow()
    await expect(repository.updateAccountLifecycle(account.id, { status: "connected" })).resolves.toBeNull()
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ status: "deleting" })
    await expect(primaryClient.whatsAppJob.findMany({ where: { accountId: account.id } }))
      .resolves.toEqual([expect.objectContaining({ id: deletion?.job.id, type: "delete-session" })])
    await expect(primaryClient.message.count({
      where: { channelAccountId: account.id, direction: "outgoing" },
    })).resolves.toBe(0)
  })

  it("keeps the deletion fence under concurrent repository callers", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const actor = salesActor("tenant-a", "sales-delete-race")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-delete-race",
      credentialStorageKey: "credentials/delete-race",
    })
    const deletion = await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "deleting",
      type: "delete-session",
      payload: {},
      idempotencyKey: "lifecycle:delete:race",
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      maxAttempts: 5,
    })

    const results = await Promise.allSettled([
      repository.acceptLifecycle({
        actor,
        accountId: account.id,
        status: "connecting",
        type: "start-session",
        payload: {},
        idempotencyKey: "lifecycle:connect:racing-delete",
        availableAt: new Date("2026-07-31T08:00:01.000Z"),
        maxAttempts: 5,
      }),
      competitor.acceptPendingSend({
        accountId: account.id,
        externalChatId: "+15550000002",
        recipientHandle: "+15550000002",
        text: "Racing delete",
        idempotencyKey: "manual:racing-delete",
        createdAt: new Date("2026-07-31T08:00:01.000Z"),
        availableAt: new Date("2026-07-31T08:00:01.000Z"),
        maxAttempts: 5,
      }),
    ])

    expect(results.every((result) => result.status === "rejected" || result.value === null)).toBe(true)
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ status: "deleting" })
    await expect(primaryClient.whatsAppJob.findMany({ where: { accountId: account.id } }))
      .resolves.toEqual([expect.objectContaining({ id: deletion?.job.id, type: "delete-session" })])
    await expect(primaryClient.message.count({
      where: { channelAccountId: account.id, direction: "outgoing" },
    })).resolves.toBe(0)
  })

  it("directly recovers restorable accounts without unfinished lifecycle jobs", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-recovery")
    const createConnectedAccount = async (suffix: string) => {
      const account = await repository.createAccount(actor, {
        sessionKey: `opaque-session-recovery-${suffix}`,
        credentialStorageKey: `credentials/recovery-${suffix}`,
      })
      await primaryClient.whatsAppAccount.update({
        where: { id: account.id },
        data: { status: "connected" },
      })
      return account
    }
    const addJob = async (
      accountId: string,
      idempotencyKey: string,
      type: "start-session" | "stop-session" | "delete-session" | "send-text",
      status: "pending" | "processing" | "retryable" | "completed" | "failed",
    ) => primaryClient.whatsAppJob.create({
      data: {
        tenantId: actor.tenantId,
        accountId,
        type,
        payload: {},
        idempotencyKey,
        status,
        maxAttempts: 5,
        ...(status === "processing" ? {
          lockedAt: new Date("2026-07-31T08:00:00.000Z"),
          leaseExpiresAt: new Date("2026-07-31T08:00:01.000Z"),
          lockedBy: "crashed-worker",
        } : {}),
      },
    })

    const noLifecycleWork = await createConnectedAccount("none")
    const sendWork = await createConnectedAccount("send")
    const startPending = await createConnectedAccount("start-pending")
    const startProcessing = await createConnectedAccount("start-processing")
    const startRetryable = await createConnectedAccount("start-retryable")
    const stopPending = await createConnectedAccount("stop-pending")
    const deletePending = await createConnectedAccount("delete-pending")
    const startCompleted = await createConnectedAccount("start-completed")
    const startFailed = await createConnectedAccount("start-failed")
    const connecting = await createConnectedAccount("connecting")
    const reconnecting = await createConnectedAccount("reconnecting")
    await Promise.all([
      primaryClient.whatsAppAccount.update({ where: { id: connecting.id }, data: { status: "connecting" } }),
      primaryClient.whatsAppAccount.update({ where: { id: reconnecting.id }, data: { status: "reconnecting" } }),
    ])

    await Promise.all([
      addJob(sendWork.id, "send", "send-text", "pending"),
      addJob(startPending.id, "start-pending", "start-session", "pending"),
      addJob(startProcessing.id, "start-processing", "start-session", "processing"),
      addJob(startRetryable.id, "start-retryable", "start-session", "retryable"),
      addJob(stopPending.id, "stop-pending", "stop-session", "pending"),
      addJob(deletePending.id, "delete-pending", "delete-session", "pending"),
      addJob(startCompleted.id, "start-completed", "start-session", "completed"),
      addJob(startFailed.id, "start-failed", "start-session", "failed"),
    ])

    const recovered = await repository.listRecoveryAccounts()

    expect(recovered.map((account) => account.id).sort()).toEqual([
      noLifecycleWork.id,
      sendWork.id,
      startCompleted.id,
      startFailed.id,
      connecting.id,
      reconnecting.id,
    ].sort())
  })

  it("rolls back lifecycle state when durable job insertion fails", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-rollback")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-lifecycle-rollback",
      credentialStorageKey: "credentials/lifecycle-rollback",
    })

    await expect(repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "lifecycle:connect:rollback",
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      maxAttempts: 0,
    })).rejects.toThrow("maxAttempts")
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ status: "disconnected" })
    await expect(primaryClient.whatsAppJob.count({ where: { accountId: account.id } })).resolves.toBe(0)
  })

  it("does not expose a lifecycle job before its state transaction commits", async () => {
    const actor = salesActor("tenant-a", "sales-precommit")
    const baseRepository = createPrismaWhatsAppRepository(primaryClient)
    const account = await baseRepository.createAccount(actor, {
      sessionKey: "opaque-session-lifecycle-precommit",
      credentialStorageKey: "credentials/lifecycle-precommit",
    })
    let observedJob: unknown = "not-probed"
    let observedStatus: unknown = "not-probed"
    const repository = createPrismaWhatsAppRepository(withLifecyclePrecommitProbe(primaryClient, async () => {
      observedJob = await competingClient.whatsAppJob.findFirst({
        where: { accountId: account.id, idempotencyKey: "lifecycle:connect:precommit" },
      })
      observedStatus = (await competingClient.whatsAppAccount.findUnique({
        where: { id: account.id },
        select: { status: true },
      }))?.status
    }))

    await repository.acceptLifecycle({
      actor,
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "lifecycle:connect:precommit",
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      maxAttempts: 5,
    })

    expect(observedJob).toBeNull()
    expect(observedStatus).toBe("disconnected")
    await expect(competingClient.whatsAppJob.findFirst({
      where: { accountId: account.id, idempotencyKey: "lifecycle:connect:precommit" },
    })).resolves.toMatchObject({ status: "pending" })
    await expect(competingClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ status: "connecting" })
  })

  it("atomically accepts a manual first contact once for one account idempotency key", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-first-contact",
      credentialStorageKey: "credentials/first-contact",
    })
    const input = {
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Hello Alice",
      idempotencyKey: "manual:first-contact:1",
      createdAt: new Date("2026-07-30T01:30:00.000Z"),
      availableAt: new Date("2026-07-30T01:30:05.000Z"),
      maxAttempts: 3,
    }

    const first = await repository.acceptPendingSend(input)
    const duplicate = await repository.acceptPendingSend(input)

    expect(duplicate).toEqual(first)
    expect(first).toMatchObject({ jobStatus: "pending", messageStatus: "pending" })
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: first.jobId } }))
      .resolves.toMatchObject({
        tenantId: "tenant-a",
        accountId: account.id,
        type: "send-text",
        status: "pending",
        idempotencyKey: "manual:first-contact:1",
        payload: {
          messageId: first.messageId,
          recipient: "+15551234567",
          text: "Hello Alice",
        },
      })
    await expect(primaryClient.conversation.findUnique({ where: { id: first.conversationId } }))
      .resolves.toMatchObject({
        tenantId: "tenant-a",
        ownerUserId: "sales-a",
        channelAccountId: account.id,
        externalThreadId: "+15551234567",
      })
    await expect(primaryClient.message.count({ where: { channelAccountId: account.id } })).resolves.toBe(1)
    await expect(primaryClient.whatsAppJob.count({ where: { accountId: account.id } })).resolves.toBe(1)

    await expect(repository.acceptPendingSend({
      ...input,
      conversationId: first.conversationId,
      text: "This conflicting replay must be rejected",
    })).rejects.toThrow(/idempotency key conflicts with another whatsapp reply/i)
  })

  it("persists outbound media attachments and enqueues one send job per attachment", async () => {
    const stored = new Map<string, Buffer>()
    const attachmentStore: WhatsAppAttachmentStore = {
      async save({ fileName, bytes }) {
        const storagePath = `mem/${stored.size + 1}/${fileName}`
        stored.set(storagePath, Buffer.from(bytes))
        return { storagePath }
      },
      async read(storagePath) { return stored.get(storagePath) ?? null },
      async remove(storagePath) { stored.delete(storagePath) },
    }
    const repository = createPrismaWhatsAppRepository(primaryClient, { attachmentStore })
    const account = await repository.createAccount(salesActor("tenant-a", "sales-media"), {
      sessionKey: "opaque-session-media",
      credentialStorageKey: "credentials/media",
    })
    const input = {
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Catalog attached",
      attachments: [
        { fileName: "catalog.pdf", mimeType: "application/pdf", content: Buffer.from("catalog-bytes") },
        { fileName: "photo.png", mimeType: "image/png", content: Buffer.from("photo-bytes") },
      ],
      idempotencyKey: "reply:media:1",
      createdAt: new Date("2026-07-31T09:00:00.000Z"),
      availableAt: new Date("2026-07-31T09:00:00.000Z"),
      maxAttempts: 5,
    }

    const first = await repository.acceptPendingSend(input)
    const duplicate = await repository.acceptPendingSend(input)

    expect(duplicate).toEqual(first)
    expect(first).toMatchObject({ jobStatus: "pending", messageStatus: "pending" })
    const jobs = await primaryClient.whatsAppJob.findMany({ where: { accountId: account.id } })
    expect(jobs).toHaveLength(2)
    const captionJob = jobs.find((job) => job.idempotencyKey === "reply:media:1")
    const mediaOnlyJob = jobs.find((job) => job.idempotencyKey === "reply:media:1:media:1")
    if (!captionJob || !mediaOnlyJob) throw new Error("expected one job per attachment")
    expect(captionJob.payload).toMatchObject({
      recipient: "+15551234567",
      text: "Catalog attached",
      media: { fileName: "catalog.pdf", mimeType: "application/pdf" },
    })
    expect(mediaOnlyJob.payload).toMatchObject({
      text: "",
      media: { fileName: "photo.png", mimeType: "image/png" },
    })

    const messages = await primaryClient.message.findMany({ where: { channelAccountId: account.id } })
    expect(messages).toHaveLength(2)
    const attachments = await primaryClient.attachment.findMany({ where: { tenantId: "tenant-a" } })
    expect(attachments).toHaveLength(2)
    for (const attachment of attachments) {
      expect(attachment.storagePath).not.toBe("")
      expect(stored.has(attachment.storagePath)).toBe(true)
      expect(messages.map((message) => message.id)).toContain(attachment.messageId)
    }

    const captionMedia = (captionJob.payload as { media: { attachmentId: string } }).media
    await expect(repository.loadOutboundAttachment(captionMedia.attachmentId)).resolves.toEqual({
      fileName: "catalog.pdf",
      mimeType: "application/pdf",
      data: Buffer.from("catalog-bytes").toString("base64"),
    })
  })

  it("reloads the winning WhatsApp receipt after a concurrent unique insert", async () => {
    const client = {
      async $transaction() {
        throw Object.assign(new Error("concurrent insert"), { code: "P2002" })
      },
      whatsAppJob: {
        async findUnique() {
          return {
            id: "winning-job",
            type: "send-text",
            status: "pending",
            payload: {
              conversationId: "winning-conversation",
              messageId: "winning-message",
              recipient: "+15551234568",
              text: "Race-safe reply",
              externalChatId: "+15551234568",
            },
          }
        },
      },
      message: {
        async findUnique() {
          return {
            id: "winning-message",
            conversationId: "winning-conversation",
            status: "pending",
          }
        },
      },
    }
    const repository = createPrismaWhatsAppRepository(client as unknown as PrismaClient)
    const input = {
      accountId: "winning-account",
      conversationId: "winning-conversation",
      externalChatId: "+15551234568",
      recipientHandle: "+15551234568",
      text: "Race-safe reply",
      idempotencyKey: "manual:race-safe",
      createdAt: new Date("2026-07-30T01:35:00.000Z"),
      availableAt: new Date("2026-07-30T01:35:00.000Z"),
      maxAttempts: 3,
    }

    await expect(repository.acceptPendingSend(input)).resolves.toEqual({
      jobId: "winning-job",
      jobStatus: "pending",
      conversationId: "winning-conversation",
      messageId: "winning-message",
      messageStatus: "pending",
    })
  })

  it("returns persisted receipt states on manual replay and rejects lifecycle collisions", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-replay"), {
      sessionKey: "opaque-session-replay-receipt",
      credentialStorageKey: "credentials/replay-receipt",
    })
    const input = {
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Hello",
      idempotencyKey: "manual:replay-1",
      createdAt: new Date("2026-07-31T08:00:00.000Z"),
      availableAt: new Date("2026-07-31T08:00:00.000Z"),
      maxAttempts: 5,
    }
    const first = await repository.acceptPendingSend(input)
    await primaryClient.whatsAppJob.update({
      where: { id: first.jobId },
      data: { status: "failed", failedAt: new Date("2026-07-31T08:01:00.000Z") },
    })
    await primaryClient.message.update({
      where: { id: first.messageId },
      data: { status: "manual-review" },
    })

    await expect(repository.acceptPendingSend(input)).resolves.toMatchObject({
      jobId: first.jobId,
      jobStatus: "failed",
      messageId: first.messageId,
      messageStatus: "manual-review",
    })

    await repository.enqueueJob({
      accountId: account.id,
      type: "stop-session",
      payload: {},
      idempotencyKey: "manual:collision",
    })
    await expect(repository.acceptPendingSend({
      ...input,
      idempotencyKey: "manual:collision",
    })).rejects.toThrow(/idempotency key conflicts with another whatsapp reply/i)
  })

  it("transactionally completes deletion, fails queued work, and removes only the account row", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const actor = salesActor("tenant-a", "sales-delete-finalize")
    const account = await repository.createAccount(actor, {
      sessionKey: "opaque-session-delete-finalize",
      credentialStorageKey: "credentials/delete-finalize",
    })
    const pending = await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Preserve me",
      idempotencyKey: "manual:before-delete",
      createdAt: new Date("2026-07-31T08:00:00.000Z"),
      availableAt: new Date("2026-07-31T09:00:00.000Z"),
      maxAttempts: 5,
    })
    const deletion = await repository.enqueueJob({
      accountId: account.id,
      type: "delete-session",
      payload: {},
      idempotencyKey: "lifecycle:delete:1",
      availableAt: new Date("2026-07-31T08:00:01.000Z"),
    })
    await repository.claimJob({
      workerId: "delete-worker",
      now: new Date("2026-07-31T08:00:02.000Z"),
      leaseDurationMs: 30_000,
    })

    await expect(repository.finalizeAccountDeletion({
      accountId: account.id,
      jobId: deletion.id,
      workerId: "delete-worker",
      completedAt: new Date("2026-07-31T08:00:03.000Z"),
    })).resolves.toBe(true)

    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } })).resolves.toBeNull()
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: deletion.id } }))
      .resolves.toMatchObject({ status: "completed" })
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: pending.jobId } }))
      .resolves.toMatchObject({ status: "failed", lastError: "WhatsApp account deleted" })
    await expect(primaryClient.message.findUnique({ where: { id: pending.messageId } }))
      .resolves.toMatchObject({ status: "failed", originalText: "Preserve me" })
    await expect(primaryClient.conversation.findUnique({ where: { id: pending.conversationId } }))
      .resolves.toMatchObject({ id: pending.conversationId })
  })

  it("lets only the live reclaimed lease owner finalize account deletion", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-delete-lease"), {
      sessionKey: "opaque-session-delete-lease",
      credentialStorageKey: "credentials/delete-lease",
    })
    const pending = await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Keep until a live owner deletes",
      idempotencyKey: "manual:delete-lease",
      createdAt: new Date("2026-07-31T08:10:00.000Z"),
      availableAt: new Date("2026-07-31T09:10:00.000Z"),
      maxAttempts: 5,
    })
    const deletion = await repository.enqueueJob({
      accountId: account.id,
      type: "delete-session",
      payload: {},
      idempotencyKey: "lifecycle:delete:lease",
      availableAt: new Date("2026-07-31T08:10:00.000Z"),
      maxAttempts: 3,
    })
    await expect(repository.claimJob({
      workerId: "expired-delete-worker",
      now: new Date("2026-07-31T08:10:01.000Z"),
      leaseDurationMs: 1_000,
    })).resolves.toMatchObject({
      id: deletion.id,
      status: "processing",
      lockedBy: "expired-delete-worker",
    })

    await expect(repository.finalizeAccountDeletion({
      accountId: account.id,
      jobId: deletion.id,
      workerId: "expired-delete-worker",
      completedAt: new Date("2026-07-31T08:10:02.001Z"),
    })).resolves.toBe(false)

    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ id: account.id })
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: deletion.id } }))
      .resolves.toMatchObject({ status: "processing", lockedBy: "expired-delete-worker" })
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: pending.jobId } }))
      .resolves.toMatchObject({ status: "pending", lastError: null })
    await expect(primaryClient.message.findUnique({ where: { id: pending.messageId } }))
      .resolves.toMatchObject({ status: "pending", originalText: "Keep until a live owner deletes" })
    await expect(primaryClient.conversation.findUnique({ where: { id: pending.conversationId } }))
      .resolves.toMatchObject({ id: pending.conversationId })

    await expect(competitor.claimJob({
      workerId: "live-delete-worker",
      now: new Date("2026-07-31T08:10:03.000Z"),
      leaseDurationMs: 30_000,
    })).resolves.toMatchObject({
      id: deletion.id,
      status: "processing",
      lockedBy: "live-delete-worker",
      attempts: 2,
    })
    await expect(repository.finalizeAccountDeletion({
      accountId: account.id,
      jobId: deletion.id,
      workerId: "expired-delete-worker",
      completedAt: new Date("2026-07-31T08:10:04.000Z"),
    })).resolves.toBe(false)
    await expect(competitor.finalizeAccountDeletion({
      accountId: account.id,
      jobId: deletion.id,
      workerId: "live-delete-worker",
      completedAt: new Date("2026-07-31T08:10:04.000Z"),
    })).resolves.toBe(true)

    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } })).resolves.toBeNull()
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: deletion.id } }))
      .resolves.toMatchObject({ status: "completed" })
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: pending.jobId } }))
      .resolves.toMatchObject({ status: "failed", lastError: "WhatsApp account deleted" })
    await expect(primaryClient.message.findUnique({ where: { id: pending.messageId } }))
      .resolves.toMatchObject({ status: "failed", originalText: "Keep until a live owner deletes" })
    await expect(primaryClient.conversation.findUnique({ where: { id: pending.conversationId } }))
      .resolves.toMatchObject({ id: pending.conversationId })
  })

  it("atomically gives a queued job to only one concurrent claimer", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-claim",
      credentialStorageKey: "credentials/claim",
    })
    await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      idempotencyKey: "start-1",
      payload: {},
      availableAt: new Date("2026-07-30T02:00:00.000Z"),
    })

    const claims = await Promise.all([
      repository.claimJob({
        workerId: "worker-a",
        now: new Date("2026-07-30T02:00:01.000Z"),
        leaseDurationMs: 30_000,
      }),
      competitor.claimJob({
        workerId: "worker-b",
        now: new Date("2026-07-30T02:00:01.000Z"),
        leaseDurationMs: 30_000,
      }),
    ])

    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(claims.find(Boolean)).toMatchObject({ status: "processing", attempts: 1 })
  })

  it("leases only one send at a time for an account", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-serial-send",
      credentialStorageKey: "credentials/serial-send",
    })
    for (const sequence of [1, 2]) {
      await repository.enqueueJob({
        accountId: account.id,
        type: "send-text",
        idempotencyKey: `serial-send-${sequence}`,
        payload: { recipient: "+15551234567", text: `message ${sequence}` },
        availableAt: new Date("2026-07-30T02:30:00.000Z"),
      })
    }

    const first = await repository.claimJob({
      workerId: "worker-a",
      now: new Date("2026-07-30T02:30:01.000Z"),
      leaseDurationMs: 30_000,
    })
    const blocked = await repository.claimJob({
      workerId: "worker-b",
      now: new Date("2026-07-30T02:30:01.000Z"),
      leaseDurationMs: 30_000,
    })

    expect(first).toMatchObject({ type: "send-text", lockedBy: "worker-a" })
    expect(blocked).toBeNull()
  })

  it.each([
    ["start then send", "start-session", "send-text"],
    ["delete then start", "delete-session", "start-session"],
  ] as const)("serializes %s jobs for one account across workers", async (
    _name,
    firstType,
    secondType,
  ) => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", `sales-${firstType}`), {
      sessionKey: `opaque-session-${firstType}-${secondType}`,
      credentialStorageKey: `credentials/${firstType}-${secondType}`,
    })
    const availableAt = new Date("2026-07-30T02:40:00.000Z")
    const first = await repository.enqueueJob({
      accountId: account.id,
      type: firstType,
      idempotencyKey: `first-${firstType}`,
      payload: {},
      availableAt,
    })
    const second = await repository.enqueueJob({
      accountId: account.id,
      type: secondType,
      idempotencyKey: `second-${secondType}`,
      payload: {},
      availableAt: new Date(availableAt.getTime() + 1),
    })

    await expect(repository.claimJob({
      workerId: "worker-a",
      now: new Date("2026-07-30T02:40:01.000Z"),
      leaseDurationMs: 30_000,
    })).resolves.toMatchObject({ id: first.id, type: firstType })
    await expect(competitor.claimJob({
      workerId: "worker-b",
      now: new Date("2026-07-30T02:40:01.000Z"),
      leaseDurationMs: 30_000,
    })).resolves.toBeNull()

    await repository.completeJob(first.id, "worker-a", new Date("2026-07-30T02:40:02.000Z"))
    await expect(competitor.claimJob({
      workerId: "worker-b",
      now: new Date("2026-07-30T02:40:03.000Z"),
      leaseDurationMs: 30_000,
    })).resolves.toMatchObject({ id: second.id, type: secondType })
  })

  it("terminally sweeps an expired final-attempt job after worker death", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-crashed-job"), {
      sessionKey: "opaque-session-crashed-job",
      credentialStorageKey: "credentials/crashed-job",
    })
    const job = await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      idempotencyKey: "crashed-final-job",
      payload: {},
      availableAt: new Date("2026-07-30T02:50:00.000Z"),
      maxAttempts: 1,
    })
    await repository.claimJob({
      workerId: "worker-that-died",
      now: new Date("2026-07-30T02:50:01.000Z"),
      leaseDurationMs: 1_000,
    })

    await expect(competitor.claimJob({
      workerId: "worker-after-restart",
      now: new Date("2026-07-30T02:50:02.001Z"),
      leaseDurationMs: 30_000,
    })).resolves.toBeNull()
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: job.id } }))
      .resolves.toMatchObject({
        status: "failed",
        attempts: 1,
        lockedBy: null,
        leaseExpiresAt: null,
        failedAt: new Date("2026-07-30T02:50:02.001Z"),
        lastError: "WhatsApp job lease expired after maximum attempts",
      })
  })

  it("atomically fails the pending message when restart sweeps an exhausted send job", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-crashed-send"), {
      sessionKey: "opaque-session-crashed-send",
      credentialStorageKey: "credentials/crashed-send",
    })
    const accepted = await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Show a terminal UI state after restart",
      idempotencyKey: "crashed-final-send",
      createdAt: new Date("2026-07-30T02:55:00.000Z"),
      availableAt: new Date("2026-07-30T02:55:00.000Z"),
      maxAttempts: 1,
    })
    await repository.claimJob({
      workerId: "worker-that-died-after-send-claim",
      now: new Date("2026-07-30T02:55:01.000Z"),
      leaseDurationMs: 1_000,
    })

    await expect(competitor.claimJob({
      workerId: "worker-restart-send-sweep",
      now: new Date("2026-07-30T02:55:02.001Z"),
      leaseDurationMs: 30_000,
    })).resolves.toBeNull()
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({
        status: "failed",
        lastError: "WhatsApp job lease expired after maximum attempts",
      })
    await expect(primaryClient.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "failed",
        originalText: "Show a terminal UI state after restart",
      })
  })

  it("reclaims a processing job only after its lease expires", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-expiry",
      credentialStorageKey: "credentials/expiry",
    })
    await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      idempotencyKey: "start-expiry",
      payload: {},
      availableAt: new Date("2026-07-30T03:00:00.000Z"),
    })
    const first = await repository.claimJob({
      workerId: "worker-a",
      now: new Date("2026-07-30T03:00:01.000Z"),
      leaseDurationMs: 1_000,
    })

    await expect(competitor.claimJob({
      workerId: "worker-b",
      now: new Date("2026-07-30T03:00:01.999Z"),
      leaseDurationMs: 1_000,
    })).resolves.toBeNull()
    await expect(competitor.claimJob({
      workerId: "worker-b",
      now: new Date("2026-07-30T03:00:02.001Z"),
      leaseDurationMs: 1_000,
    })).resolves.toMatchObject({ id: first?.id, lockedBy: "worker-b", attempts: 2 })
  })

  it("returns the atomic job claim snapshot even if the lease is reclaimed before the call returns", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-claim-snapshot",
      credentialStorageKey: "credentials/claim-snapshot",
    })
    await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      idempotencyKey: "start-claim-snapshot",
      payload: { requestedBy: "worker-a" },
      availableAt: new Date("2026-07-30T03:10:00.000Z"),
    })
    let reclaimed: Awaited<ReturnType<typeof competitor.claimJob>> = null
    const racingRepository = createPrismaWhatsAppRepository(withAfterRawQuery(primaryClient, async () => {
      reclaimed = await competitor.claimJob({
        workerId: "worker-b",
        now: new Date("2026-07-30T03:10:02.001Z"),
        leaseDurationMs: 1_000,
      })
    }))

    const claimed = await racingRepository.claimJob({
      workerId: "worker-a",
      now: new Date("2026-07-30T03:10:01.000Z"),
      leaseDurationMs: 1_000,
    })

    expect(claimed).toMatchObject({
      lockedBy: "worker-a",
      attempts: 1,
      payload: { requestedBy: "worker-a" },
    })
    expect(reclaimed).toMatchObject({ lockedBy: "worker-b", attempts: 2 })
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: claimed!.id } }))
      .resolves.toMatchObject({ lockedBy: "worker-b", attempts: 2 })
  })

  it("atomically gives a queued event to only one concurrent claimer", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-event-claim",
      credentialStorageKey: "credentials/event-claim",
    })
    await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "incoming-event-claim",
      type: "message-received",
      payload: { body: "hello" },
      availableAt: new Date("2026-07-30T03:30:00.000Z"),
    })

    const claims = await Promise.all([
      repository.claimEvent({
        workerId: "worker-a",
        now: new Date("2026-07-30T03:30:01.000Z"),
        leaseDurationMs: 30_000,
      }),
      competitor.claimEvent({
        workerId: "worker-b",
        now: new Date("2026-07-30T03:30:01.000Z"),
        leaseDurationMs: 30_000,
      }),
    ])

    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(claims.find(Boolean)).toMatchObject({ status: "processing", attempts: 1 })
  })

  it("terminally sweeps an expired final-attempt event after worker death", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-crashed-event"), {
      sessionKey: "opaque-session-crashed-event",
      credentialStorageKey: "credentials/crashed-event",
    })
    const event = await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "crashed-final-event",
      type: "message-received",
      payload: { body: "worker died" },
      availableAt: new Date("2026-07-30T03:40:00.000Z"),
      maxAttempts: 1,
    })
    await repository.claimEvent({
      workerId: "event-worker-that-died",
      now: new Date("2026-07-30T03:40:01.000Z"),
      leaseDurationMs: 1_000,
    })

    await expect(competitor.claimEvent({
      workerId: "event-worker-after-restart",
      now: new Date("2026-07-30T03:40:02.001Z"),
      leaseDurationMs: 30_000,
    })).resolves.toBeNull()
    await expect(primaryClient.whatsAppEvent.findUnique({ where: { id: event.id } }))
      .resolves.toMatchObject({
        status: "failed",
        attempts: 1,
        maxAttempts: 1,
        lockedBy: null,
        leaseExpiresAt: null,
        lastError: "WhatsApp event lease expired after maximum attempts",
      })
  })

  it("enforces tenant and owner policy for account lookups", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const owner = salesActor("tenant-a", "sales-a")
    const account = await repository.createAccount(owner, {
      sessionKey: "opaque-session-policy",
      credentialStorageKey: "credentials/policy",
    })

    await expect(repository.findAccount(owner, account.id)).resolves.toMatchObject({ id: account.id })
    await expect(repository.findAccount(salesActor("tenant-a", "sales-b"), account.id)).resolves.toBeNull()
    await expect(repository.findAccount({ tenantId: "tenant-b", userId: "admin-b", role: "admin" }, account.id)).resolves.toBeNull()
    await expect(repository.findAccount({ tenantId: "tenant-a", userId: "admin-a", role: "admin" }, account.id))
      .resolves.toMatchObject({ id: account.id })
    await expect(repository.findOwnedAccount({ tenantId: "tenant-a", userId: "admin-a", role: "admin" }, account.id))
      .resolves.toBeNull()
  })

  it("guards non-empty provider message dedupe without treating empty IDs as duplicates", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-message",
      credentialStorageKey: "credentials/message",
    })
    const base = {
      accountId: account.id,
      externalChatId: "15559876543@c.us",
      senderHandle: "+15559876543",
      occurredAt: new Date("2026-07-30T04:00:00.000Z"),
    }

    const first = await repository.persistInboundMessage({ ...base, providerMessageId: "message-1", text: "one" })
    const duplicate = await repository.persistInboundMessage({ ...base, providerMessageId: "message-1", text: "duplicate" })
    const emptyFirst = await repository.persistInboundMessage({ ...base, providerMessageId: "", text: "empty one" })
    const emptySecond = await repository.persistInboundMessage({ ...base, providerMessageId: "", text: "empty two" })

    expect(duplicate).toMatchObject({ messageId: first.messageId, duplicate: true })
    expect(emptyFirst.messageId).not.toBe(emptySecond.messageId)
    await expect(primaryClient.message.count({ where: { conversationId: first.conversationId } })).resolves.toBe(3)
  })

  it("keeps acknowledgments monotonic and preserves the original outgoing text on failure", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-ack",
      credentialStorageKey: "credentials/ack",
    })
    const pending = await repository.persistPendingMessage({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Original outgoing text",
      createdAt: new Date("2026-07-30T04:10:00.000Z"),
    })
    await repository.markMessageSent(
      pending.messageId,
      account.id,
      "provider-outgoing-1",
      new Date("2026-07-30T04:10:01.000Z"),
    )
    await repository.updateMessageAcknowledgement(
      account.id,
      "provider-outgoing-1",
      "read",
      new Date("2026-07-30T04:10:03.000Z"),
    )
    await repository.updateMessageAcknowledgement(
      account.id,
      "provider-outgoing-1",
      "delivered",
      new Date("2026-07-30T04:10:04.000Z"),
    )
    await expect(primaryClient.message.findUnique({ where: { id: pending.messageId } }))
      .resolves.toMatchObject({
        status: "read",
        originalText: "Original outgoing text",
        providerMessageId: "provider-outgoing-1",
        readAt: new Date("2026-07-30T04:10:03.000Z"),
      })

    const failed = await repository.persistPendingMessage({
      accountId: account.id,
      externalChatId: "+15557654321",
      recipientHandle: "+15557654321",
      text: "Keep this after failure",
      createdAt: new Date("2026-07-30T04:11:00.000Z"),
    })
    await expect(repository.markMessageFailed(failed.messageId, account.id)).resolves.toBe(true)
    await expect(primaryClient.message.findUnique({ where: { id: failed.messageId } }))
      .resolves.toMatchObject({ status: "failed", originalText: "Keep this after failure" })
  })

  it("atomically finalizes a provider send under the live job ownership fence", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-finalize"), {
      sessionKey: "opaque-session-finalize",
      credentialStorageKey: "credentials/finalize",
    })
    const accepted = await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Atomic send",
      idempotencyKey: "atomic-send",
      createdAt: new Date("2026-07-30T04:20:00.000Z"),
      availableAt: new Date("2026-07-30T04:20:00.000Z"),
      maxAttempts: 3,
    })
    await repository.claimJob({
      workerId: "worker-finalize",
      now: new Date("2026-07-30T04:20:01.000Z"),
      leaseDurationMs: 30_000,
    })
    const sendAttemptToken = "00000000-0000-4000-8000-000000000101"
    await expect(repository.beginSendAttempt({
      jobId: accepted.jobId,
      workerId: "worker-finalize",
      accountId: account.id,
      messageId: accepted.messageId,
      sendAttemptToken,
      startedAt: new Date("2026-07-30T04:20:01.500Z"),
      now: new Date("2026-07-30T04:20:01.500Z"),
    })).resolves.toBe("started")
    await repository.persistProviderAcceptance({
      jobId: accepted.jobId,
      accountId: account.id,
      messageId: accepted.messageId,
      providerMessageId: "provider-atomic-send",
      sendAttemptToken,
      acceptedAt: new Date("2026-07-30T04:20:02.000Z"),
    })

    await expect(repository.finalizeSentJob({
      jobId: accepted.jobId,
      workerId: "worker-finalize",
      accountId: account.id,
      messageId: accepted.messageId,
      providerMessageId: "provider-atomic-send",
      sendAttemptToken,
      sentAt: new Date("2026-07-30T04:20:02.000Z"),
      now: new Date("2026-07-30T04:20:03.000Z"),
    })).resolves.toBe("finalized")

    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({
        status: "completed",
        completedAt: new Date("2026-07-30T04:20:03.000Z"),
        lockedBy: null,
      })
    await expect(primaryClient.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "sent",
        providerMessageId: "provider-atomic-send",
        sentAt: new Date("2026-07-30T04:20:02.000Z"),
      })
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({
        sentToday: 1,
        sentTodayDate: "2026-07-30",
        lastActivityAt: new Date("2026-07-30T04:20:02.000Z"),
      })
  })

  it("durably records provider acceptance under the live job ownership fence", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-provider-accepted"), {
      sessionKey: "opaque-session-provider-accepted",
      credentialStorageKey: "credentials/provider-accepted",
    })
    const accepted = await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Persist provider acceptance first",
      idempotencyKey: "provider-accepted",
      createdAt: new Date("2026-07-30T04:20:30.000Z"),
      availableAt: new Date("2026-07-30T04:20:30.000Z"),
      maxAttempts: 3,
    })
    await repository.claimJob({
      workerId: "worker-provider-accepted",
      now: new Date("2026-07-30T04:20:31.000Z"),
      leaseDurationMs: 30_000,
    })
    const sendAttemptToken = "00000000-0000-4000-8000-000000000102"
    await expect(repository.beginSendAttempt({
      jobId: accepted.jobId,
      workerId: "worker-provider-accepted",
      accountId: account.id,
      messageId: accepted.messageId,
      sendAttemptToken,
      startedAt: new Date("2026-07-30T04:20:31.500Z"),
      now: new Date("2026-07-30T04:20:31.500Z"),
    })).resolves.toBe("started")
    const persistProviderAcceptance = Reflect.get(repository, "persistProviderAcceptance")
    expect(persistProviderAcceptance).toBeTypeOf("function")

    await expect(persistProviderAcceptance.call(repository, {
      jobId: accepted.jobId,
      accountId: account.id,
      messageId: accepted.messageId,
      providerMessageId: "provider-wrong-token",
      sendAttemptToken: "00000000-0000-4000-8000-000000000999",
      acceptedAt: new Date("2026-07-30T04:20:32.000Z"),
    })).resolves.toBe("stale-attempt")
    await expect(primaryClient.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({ status: "sending", providerMessageId: "" })

    await expect(persistProviderAcceptance.call(repository, {
      jobId: accepted.jobId,
      accountId: account.id,
      messageId: accepted.messageId,
      providerMessageId: "provider-durable-acceptance",
      sendAttemptToken,
      acceptedAt: new Date("2026-07-30T04:20:32.000Z"),
    })).resolves.toBe("persisted")

    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "processing", lockedBy: "worker-provider-accepted" })
    await expect(primaryClient.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "provider-accepted",
        providerMessageId: "provider-durable-acceptance",
        sentAt: new Date("2026-07-30T04:20:32.000Z"),
      })
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ sentToday: 0 })
    await expect(repository.updateMessageAcknowledgement(
      account.id,
      "provider-durable-acceptance",
      "read",
      new Date("2026-07-30T04:20:33.000Z"),
    )).resolves.toBe(true)
    await expect(primaryClient.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "read",
        readAt: new Date("2026-07-30T04:20:33.000Z"),
      })
  })

  it("refuses stale finalization without changing message, counter, or the new owner", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-stale-finalize"), {
      sessionKey: "opaque-session-stale-finalize",
      credentialStorageKey: "credentials/stale-finalize",
    })
    const accepted = await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Do not stale-finalize",
      idempotencyKey: "stale-finalize",
      createdAt: new Date("2026-07-30T04:21:00.000Z"),
      availableAt: new Date("2026-07-30T04:21:00.000Z"),
      maxAttempts: 3,
    })
    await repository.claimJob({
      workerId: "worker-stale",
      now: new Date("2026-07-30T04:21:01.000Z"),
      leaseDurationMs: 1_000,
    })
    await competitor.claimJob({
      workerId: "worker-new-owner",
      now: new Date("2026-07-30T04:21:02.001Z"),
      leaseDurationMs: 30_000,
    })

    await expect(repository.finalizeSentJob({
      jobId: accepted.jobId,
      workerId: "worker-stale",
      accountId: account.id,
      messageId: accepted.messageId,
      providerMessageId: "provider-must-not-commit",
      sendAttemptToken: "00000000-0000-4000-8000-000000000103",
      sentAt: new Date("2026-07-30T04:21:03.000Z"),
      now: new Date("2026-07-30T04:21:03.000Z"),
    })).resolves.toBe("lost-lease")
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "processing", lockedBy: "worker-new-owner" })
    await expect(primaryClient.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({ status: "pending", providerMessageId: "" })
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ sentToday: 0, sentTodayDate: "" })
  })

  it("reconciles an already-sent replay without incrementing the account twice", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-reconcile"), {
      sessionKey: "opaque-session-reconcile",
      credentialStorageKey: "credentials/reconcile",
    })
    const accepted = await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Legacy partial commit",
      idempotencyKey: "reconcile-send",
      createdAt: new Date("2026-07-30T04:22:00.000Z"),
      availableAt: new Date("2026-07-30T04:22:00.000Z"),
      maxAttempts: 3,
    })
    await primaryClient.message.update({
      where: { id: accepted.messageId },
      data: {
        status: "sent",
        providerMessageId: "provider-already-sent",
        sentAt: new Date("2026-07-30T04:22:01.000Z"),
      },
    })
    await repository.claimJob({
      workerId: "worker-reconcile",
      now: new Date("2026-07-30T04:22:02.000Z"),
      leaseDurationMs: 30_000,
    })

    await expect(repository.reconcileSentJob({
      jobId: accepted.jobId,
      workerId: "worker-reconcile",
      accountId: account.id,
      messageId: accepted.messageId,
      now: new Date("2026-07-30T04:22:03.000Z"),
    })).resolves.toBe("completed")
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed", lockedBy: null })
    await expect(primaryClient.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ sentToday: 0 })
  })

  it("does not deduplicate a WhatsApp provider ID against an email message", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-cross-channel-message",
      credentialStorageKey: "credentials/cross-channel-message",
    })
    const emailConversation = await primaryClient.conversation.create({
      data: {
        tenantId: "tenant-a",
        channel: "email",
        channelAccountId: account.id,
        externalThreadId: "email-thread-with-shared-provider-id",
      },
    })
    await primaryClient.message.create({
      data: {
        tenantId: "tenant-a",
        conversationId: emailConversation.id,
        channelAccountId: account.id,
        channel: "email",
        direction: "incoming",
        originalText: "Email message",
        providerMessageId: "shared-provider-message-id",
      },
    })

    const persisted = await repository.persistInboundMessage({
      accountId: account.id,
      externalChatId: "15557654321@c.us",
      providerMessageId: "shared-provider-message-id",
      senderHandle: "+15557654321",
      text: "WhatsApp message",
      occurredAt: new Date("2026-07-30T04:30:00.000Z"),
    })

    expect(persisted).toMatchObject({ duplicate: false })
    expect(persisted.conversationId).not.toBe(emailConversation.id)
    await expect(primaryClient.message.count({
      where: { channelAccountId: account.id, providerMessageId: "shared-provider-message-id" },
    })).resolves.toBe(2)
  })

  it("database-enforces one WhatsApp message when separate clients race a provider ID", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-provider-race"), {
      sessionKey: "opaque-session-provider-race",
      credentialStorageKey: "credentials/provider-race",
    })
    const base = {
      accountId: account.id,
      providerMessageId: "provider-race-1",
      senderHandle: "+15551234567",
      text: "Only one row may survive",
      occurredAt: new Date("2026-07-30T04:40:00.000Z"),
    }

    const results = await Promise.all([
      repository.persistInboundMessage({ ...base, externalChatId: "+15551234567" }),
      competitor.persistInboundMessage({ ...base, externalChatId: "+15557654321" }),
    ])

    expect(results.filter(({ duplicate }) => duplicate)).toHaveLength(1)
    expect(new Set(results.map(({ messageId }) => messageId))).toHaveLength(1)
    await expect(primaryClient.message.count({
      where: {
        channelAccountId: account.id,
        channel: "whatsapp",
        providerMessageId: "provider-race-1",
      },
    })).resolves.toBe(1)
  })

  it("turns a stale-read provider uniqueness conflict into the existing duplicate", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-provider-conflict"), {
      sessionKey: "opaque-session-provider-conflict",
      credentialStorageKey: "credentials/provider-conflict",
    })
    const first = await repository.persistInboundMessage({
      accountId: account.id,
      externalChatId: "+15551234567",
      providerMessageId: "provider-conflict-1",
      senderHandle: "+15551234567",
      text: "Original",
      occurredAt: new Date("2026-07-30T04:41:00.000Z"),
    })
    const staleRepository = createPrismaWhatsAppRepository(withHiddenProviderLookup(primaryClient))

    await expect(staleRepository.persistInboundMessage({
      accountId: account.id,
      externalChatId: "+15557654321",
      providerMessageId: "provider-conflict-1",
      senderHandle: "+15557654321",
      text: "Conflicting duplicate",
      occurredAt: new Date("2026-07-30T04:41:01.000Z"),
    })).resolves.toEqual({
      conversationId: first.conversationId,
      messageId: first.messageId,
      duplicate: true,
    })
  })

  it("acknowledges only the unique WhatsApp row when an email shares its provider ID", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-ack-channel"), {
      sessionKey: "opaque-session-ack-channel",
      credentialStorageKey: "credentials/ack-channel",
    })
    const pending = await repository.persistPendingMessage({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "WhatsApp outgoing",
      createdAt: new Date("2026-07-30T04:42:00.000Z"),
    })
    await repository.markMessageSent(
      pending.messageId,
      account.id,
      "shared-ack-provider-id",
      new Date("2026-07-30T04:42:01.000Z"),
    )
    const emailConversation = await primaryClient.conversation.create({
      data: {
        tenantId: "tenant-a",
        channel: "email",
        channelAccountId: account.id,
        externalThreadId: "email-shared-ack-id",
      },
    })
    const email = await primaryClient.message.create({
      data: {
        tenantId: "tenant-a",
        conversationId: emailConversation.id,
        channelAccountId: account.id,
        channel: "email",
        direction: "incoming",
        originalText: "Email with shared provider ID",
        providerMessageId: "shared-ack-provider-id",
        status: "received",
      },
    })

    await repository.updateMessageAcknowledgement(
      account.id,
      "shared-ack-provider-id",
      "read",
      new Date("2026-07-30T04:42:02.000Z"),
    )

    await expect(primaryClient.message.findUnique({ where: { id: pending.messageId } }))
      .resolves.toMatchObject({ status: "read" })
    await expect(primaryClient.message.findUnique({ where: { id: email.id } }))
      .resolves.toMatchObject({ status: "received", readAt: null })
  })

  it("lets an expired lease reclaim win over a concurrent stale retry without SQLITE_BUSY", async () => {
    const repository = createPrismaWhatsAppRepository(primaryClient)
    const competitor = createPrismaWhatsAppRepository(competingClient)
    const account = await repository.createAccount(salesActor("tenant-a", "sales-a"), {
      sessionKey: "opaque-session-retry-race",
      credentialStorageKey: "credentials/retry-race",
    })
    const job = await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      idempotencyKey: "start-retry-race",
      payload: {},
      availableAt: new Date("2026-07-30T05:00:00.000Z"),
    })
    await repository.claimJob({
      workerId: "worker-a",
      now: new Date("2026-07-30T05:00:01.000Z"),
      leaseDurationMs: 1_000,
    })
    let reclaimed: Awaited<ReturnType<typeof competitor.claimJob>> = null
    const racingRepository = createPrismaWhatsAppRepository(withRetryReclaimRace(primaryClient, async () => {
      reclaimed = await competitor.claimJob({
        workerId: "worker-b",
        now: new Date("2026-07-30T05:00:02.001Z"),
        leaseDurationMs: 30_000,
      })
    }))

    await expect(racingRepository.retryJob(
      job.id,
      "worker-a",
      new Date("2026-07-30T05:00:03.000Z"),
      "stale worker retry",
    )).resolves.toBe(false)
    expect(reclaimed).toMatchObject({ id: job.id, lockedBy: "worker-b", attempts: 2 })
    await expect(primaryClient.whatsAppJob.findUnique({ where: { id: job.id } }))
      .resolves.toMatchObject({ status: "processing", lockedBy: "worker-b", attempts: 2 })
  })
})

async function createDatabase(temporaryDirectories: string[]): Promise<DatabaseSync> {
  const directory = await mkdtemp(join(tmpdir(), "aivoya-whatsapp-migration-"))
  temporaryDirectories.push(directory)
  return new DatabaseSync(join(directory, "test.db"))
}

async function createMigratedDatabase(temporaryDirectories: string[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "aivoya-whatsapp-repository-"))
  temporaryDirectories.push(directory)
  const databasePath = join(directory, "test.db")
  const database = new DatabaseSync(databasePath)
  applyMigrations(database, [
    ...migrationFiles,
    whatsappMigration,
    crmMigration,
    hardeningMigration,
    sendJournalMigration,
    authenticationSafetyMigration,
  ])
  database.close()
  return databasePath
}

function applyMigrations(database: DatabaseSync, files: string[]): void {
  for (const file of files) database.exec(readFileSync(file, "utf8"))
}

function tableNames(database: DatabaseSync): string[] {
  return database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    .map((row) => String(row.name))
}

function columnNames(database: DatabaseSync, table: string): string[] {
  return database.prepare(`PRAGMA table_info('${table}')`).all().map((row) => String(row.name))
}

function indexNames(database: DatabaseSync, table: string): string[] {
  return database.prepare(`PRAGMA index_list('${table}')`).all().map((row) => String(row.name))
}

function seedLegacyConversation(database: DatabaseSync, accountIds: string[]): void {
  database.prepare(`
    INSERT INTO "Conversation" (
      "id", "tenantId", "channel", "externalThreadId", "updatedAt"
    ) VALUES (?, ?, ?, ?, ?)
  `).run("legacy-conversation", "tenant-a", "email", "legacy-thread", "2026-07-30T00:00:00.000Z")

  const insertMessage = database.prepare(`
    INSERT INTO "Message" (
      "id", "tenantId", "conversationId", "channelAccountId", "channel",
      "direction", "originalText", "providerMessageId"
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  accountIds.forEach((accountId, index) => insertMessage.run(
    `legacy-message-${index + 1}`,
    "tenant-a",
    "legacy-conversation",
    accountId,
    "email",
    "incoming",
    "Legacy email",
    `legacy-provider-${index + 1}`,
  ))
}

function salesActor(tenantId: string, userId: string): RequestActor {
  return { tenantId, userId, role: "sales" }
}

function withAfterRawQuery(client: PrismaClient, afterQuery: () => Promise<void>): PrismaClient {
  return new Proxy(client, {
    get(target, property) {
      if (property === "$queryRaw") {
        return async (query: Prisma.Sql) => {
          const result = await target.$queryRaw<unknown[]>(query)
          await afterQuery()
          return result
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

function withRetryReclaimRace(client: PrismaClient, reclaim: () => Promise<void>): PrismaClient {
  let reclaimed = false
  const reclaimOnce = async () => {
    if (reclaimed) return
    reclaimed = true
    await reclaim()
  }
  return new Proxy(client, {
    get(target, property) {
      if (property === "$queryRaw") {
        return async (query: Prisma.Sql) => {
          await reclaimOnce()
          return target.$queryRaw<unknown[]>(query)
        }
      }
      if (property === "$transaction") {
        return async <Result>(callback: (transaction: Prisma.TransactionClient) => Promise<Result>) => target.$transaction(
          async (transaction) => callback(new Proxy(transaction, {
            get(transactionTarget, transactionProperty) {
              if (transactionProperty !== "whatsAppJob") {
                return Reflect.get(transactionTarget, transactionProperty, transactionTarget)
              }
              return new Proxy(transaction.whatsAppJob, {
                get(delegate, delegateProperty) {
                  if (delegateProperty !== "findFirst") return Reflect.get(delegate, delegateProperty, delegate)
                  return async (args: Parameters<typeof transaction.whatsAppJob.findFirst>[0]) => {
                    const row = await transaction.whatsAppJob.findFirst(args)
                    await reclaimOnce()
                    return row
                  }
                },
              })
            },
          }) as Prisma.TransactionClient),
        )
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

function withHiddenProviderLookup(client: PrismaClient): PrismaClient {
  let hidden = false
  return new Proxy(client, {
    get(target, property) {
      if (property === "message") {
        return new Proxy(target.message, {
          get(messageTarget, messageProperty) {
            if (messageProperty === "findFirst") {
              return async (args: Parameters<typeof target.message.findFirst>[0]) => {
                if (!hidden) {
                  hidden = true
                  return null
                }
                return target.message.findFirst(args)
              }
            }
            return Reflect.get(messageTarget, messageProperty, messageTarget)
          },
        })
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  }) as PrismaClient
}

function withLifecyclePrecommitProbe(client: PrismaClient, probe: () => Promise<void>): PrismaClient {
  return new Proxy(client, {
    get(target, property) {
      if (property !== "$transaction") {
        const value = Reflect.get(target, property, target) as unknown
        return typeof value === "function" ? value.bind(target) : value
      }
      return async <Result>(callback: (transaction: Prisma.TransactionClient) => Promise<Result>) =>
        target.$transaction(async (transaction) => callback(new Proxy(transaction, {
          get(transactionTarget, transactionProperty) {
            if (transactionProperty !== "whatsAppJob") {
              return Reflect.get(transactionTarget, transactionProperty, transactionTarget)
            }
            return new Proxy(transaction.whatsAppJob, {
              get(delegate, delegateProperty) {
                if (delegateProperty !== "create") return Reflect.get(delegate, delegateProperty, delegate)
                return async (args: Parameters<typeof transaction.whatsAppJob.create>[0]) => {
                  const row = await transaction.whatsAppJob.create(args)
                  await probe()
                  return row
                }
              },
            })
          },
        }) as Prisma.TransactionClient))
    },
  })
}
