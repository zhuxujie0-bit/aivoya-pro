import { readFileSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { DatabaseSync } from "node:sqlite"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createPrismaInboundEmailRepository } from "./inbound-email-prisma-repository"
import { createFileSystemWhatsAppAttachmentStore, type WhatsAppAttachmentStore } from "./attachment-storage"
import type { ConversationEvidenceDraftService } from "./whatsapp-message"
import {
  createWhatsAppEvidenceDraftAdapter,
  unsupportedWhatsAppMediaPlaceholder,
} from "./whatsapp-message"
import { createPrismaWhatsAppRepository } from "./whatsapp-prisma-repository"
import { handleWhatsAppApiRequest } from "./whatsapp-api"
import {
  createWhatsAppSessionManager,
  type WhatsAppSessionAccount,
  type WhatsAppSessionManager,
} from "./whatsapp-session-manager"
import type {
  WhatsAppEngine,
  WhatsAppEngineEventMap,
  WhatsAppEngineEventName,
  WhatsAppEngineListener,
} from "./whatsapp-engine"
import {
  createWhatsAppWorker,
  type WhatsAppWorkerClock,
  type WhatsAppWorkerPolicy,
} from "./whatsapp-worker"
import type { RequestActor } from "./request-actor"

const migrationRoot = fileURLToPath(new URL("../../prisma/migrations", import.meta.url))
const migrationFiles = [
  join(migrationRoot, "20260723063040_init_task4/migration.sql"),
  join(migrationRoot, "20260729090000_inbound_email_unibox/migration.sql"),
  join(migrationRoot, "20260730120000_native_whatsapp_worker/migration.sql"),
  join(migrationRoot, "20260730154000_unibox_crm_scoring_filtering/migration.sql"),
  join(migrationRoot, "20260731110000_whatsapp_worker_hardening/migration.sql"),
  join(migrationRoot, "20260731123000_whatsapp_send_journal/migration.sql"),
  join(migrationRoot, "20260804090000_whatsapp_authentication_safety/migration.sql"),
]

describe("durable WhatsApp worker", () => {
  const temporaryDirectories: string[] = []
  let client: PrismaClient
  let competitorClient: PrismaClient

  beforeEach(async () => {
    const directory = await mkdtemp(join(tmpdir(), "aivoya-whatsapp-worker-"))
    temporaryDirectories.push(directory)
    const databasePath = join(directory, "test.db")
    const database = new DatabaseSync(databasePath)
    for (const file of migrationFiles) database.exec(readFileSync(file, "utf8"))
    database.close()
    const url = `file:${databasePath}`
    client = new PrismaClient({ adapter: new PrismaLibSql({ url }) })
    competitorClient = new PrismaClient({ adapter: new PrismaLibSql({ url }) })
  })

  afterEach(async () => {
    await Promise.all([client.$disconnect(), competitorClient.$disconnect()])
    await Promise.all(temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })))
  })

  it("leases and completes start, stop, delete, and send-text jobs", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:00:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-lifecycle",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const startAccount = await createAccount(repository, "start")
    const stopAccount = await createAccount(repository, "stop")
    const deleteAccount = await createAccount(repository, "delete")
    const sendAccount = await createAccount(repository, "send")
    const startAttempt = await activateAuthenticationAttempt(client, startAccount.id, clock.now())
    await repository.enqueueJob({
      accountId: startAccount.id,
      type: "start-session",
      payload: { pairingPhoneNumber: "+15551234567" },
      idempotencyKey: "start",
      availableAt: clock.now(),
      maxAttempts: 2,
    })
    await repository.enqueueJob({
      accountId: stopAccount.id,
      type: "stop-session",
      payload: {},
      idempotencyKey: "stop",
      availableAt: clock.now(),
      maxAttempts: 2,
    })
    await repository.enqueueJob({
      accountId: deleteAccount.id,
      type: "delete-session",
      payload: {},
      idempotencyKey: "delete",
      availableAt: clock.now(),
      maxAttempts: 2,
    })
    await worker.acceptText({
      accountId: sendAccount.id,
      recipient: "+447700900123",
      text: "Hello from the durable worker",
      idempotencyKey: "send",
    })

    for (let index = 0; index < 4; index += 1) {
      await expect(worker.processNextJob()).resolves.toBe(true)
    }

    expect(sessions.starts).toEqual([{
      accountId: startAccount.id,
      sessionKey: startAccount.sessionKey,
      authAttemptStartedAt: startAttempt.startedAt,
      authAttemptExpiresAt: startAttempt.expiresAt,
      options: { pairingPhoneNumber: "+15551234567" },
    }])
    expect(sessions.stops).toEqual([stopAccount.sessionKey])
    expect(sessions.deletes).toEqual([{
      id: deleteAccount.id,
      sessionKey: deleteAccount.sessionKey,
      credentialStorageKey: deleteAccount.credentialStorageKey,
      authAttemptStartedAt: null,
      authAttemptExpiresAt: null,
    }])
    expect(sessions.sends).toEqual([{
      sessionKey: sendAccount.sessionKey,
      recipient: "+447700900123",
      text: "Hello from the durable worker",
    }])
    await expect(client.whatsAppJob.count({ where: { status: "completed" } })).resolves.toBe(4)
    await expect(client.whatsAppAccount.findUnique({ where: { id: deleteAccount.id } })).resolves.toBeNull()
  })

  it("sends queued media with the staged attachment content and optional caption", async () => {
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
    const repository = createPrismaWhatsAppRepository(client, { attachmentStore })
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:05:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-media",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "media")
    await repository.acceptPendingSend({
      accountId: account.id,
      externalChatId: "+447700900123",
      recipientHandle: "+447700900123",
      text: "Catalog attached",
      attachments: [{
        fileName: "catalog.pdf",
        mimeType: "application/pdf",
        content: Buffer.from("catalog-bytes"),
      }],
      idempotencyKey: "media-send",
      createdAt: clock.now(),
      availableAt: clock.now(),
      maxAttempts: 2,
    })

    await expect(worker.processNextJob()).resolves.toBe(true)

    expect(sessions.sends).toEqual([])
    expect(sessions.mediaSends).toEqual([{
      sessionKey: account.sessionKey,
      recipient: "+447700900123",
      media: {
        fileName: "catalog.pdf",
        mimeType: "application/pdf",
        data: Buffer.from("catalog-bytes").toString("base64"),
      },
      caption: "Catalog attached",
    }])
    await expect(client.whatsAppJob.count({ where: { status: "completed" } })).resolves.toBe(1)
  })

  it("fails a rejected authentication start after one attempt without scheduling a retry", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const controlled = cancellableTimerClock("2026-07-30T07:01:00.000Z")
    let engineStarts = 0
    const sessions = createWhatsAppSessionManager({
      repository,
      credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
      engineFactory: () => ({
        on() { return () => undefined },
        async start() {
          engineStarts += 1
          throw new Error("secret provider start failure")
        },
        async stop() {},
        async logout() {},
        async sendText() { return { providerMessageId: "unused" } },
        async sendMedia() { return { providerMessageId: "unused" } },
        async getState() { return null },
      }),
      clock: controlled.clock,
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-terminal-authentication",
      repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy({ maxJobAttempts: 5 }),
    })
    const account = await createAccount(repository, "terminal-authentication")
    const acceptedAt = controlled.clock.now()
    const accepted = await repository.acceptLifecycle({
      actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: { pairingPhoneNumber: "+15551234567" },
      idempotencyKey: "start-terminal-authentication",
      availableAt: acceptedAt,
      authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
      maxAttempts: 5,
    })

    await expect(worker.processNextJob()).resolves.toBe(true)

    expect(engineStarts).toBe(1)
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
      .resolves.toMatchObject({
        status: "failed",
        attempts: 1,
        availableAt: acceptedAt,
        failedAt: acceptedAt,
        lockedAt: null,
        leaseExpiresAt: null,
        lockedBy: null,
        lastError: "WhatsApp job processing failed",
      })
    await expect(client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        status: "action-required",
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        consecutiveAuthFailures: 1,
        lastError: "WhatsApp engine start failed",
      })
    await expect(worker.processNextJob()).resolves.toBe(false)
    expect(engineStarts).toBe(1)
  })

  it("replaces a connected engine once for an explicitly admitted reconnect job", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const controlled = cancellableTimerClock("2026-07-30T07:01:30.000Z")
    const tracker = trackedEngineFactory()
    const sessions = createWhatsAppSessionManager({
      repository,
      credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
      engineFactory: tracker.factory,
      clock: controlled.clock,
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-connected-reconnect",
      repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "connected-reconnect")
    await sessions.start({
      id: account.id,
      sessionKey: account.sessionKey,
      credentialStorageKey: account.credentialStorageKey,
      authAttemptStartedAt: null,
      authAttemptExpiresAt: null,
    })
    await client.whatsAppAccount.update({
      where: { id: account.id },
      data: { status: "connected" },
    })
    const acceptedAt = controlled.clock.now()
    const accepted = await repository.acceptLifecycle({
      actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
      accountId: account.id,
      status: "reconnecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "connected-reconnect",
      availableAt: acceptedAt,
      authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
      maxAttempts: 5,
    })

    await expect(worker.processNextJob()).resolves.toBe(true)

    expect(tracker.timeline()).toEqual([
      "engine-1:start",
      "engine-1:stop",
      "engine-2:start",
    ])
    expect(tracker.maxActive()).toBe(1)
    expect(tracker.created()).toBe(2)
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
      .resolves.toMatchObject({ status: "completed", attempts: 1 })
    await expect(client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        status: "connecting",
        authAttemptStartedAt: acceptedAt,
        consecutiveAuthFailures: 0,
      })

    await sessions.stop(account.sessionKey)
    expect(controlled.counts().active).toBe(0)
  })

  it.each(["disconnected", "auth-failure", "ready"] as const)(
    "keeps an explicit reconnect current when the previous engine emits late %s",
    async (lateEvent) => {
      const repository = createPrismaWhatsAppRepository(client)
      const controlled = cancellableTimerClock("2026-07-30T07:01:45.000Z")
      const tracker = trackedEngineFactory()
      const sessions = createWhatsAppSessionManager({
        repository,
        credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
        engineFactory: tracker.factory,
        clock: controlled.clock,
      })
      const worker = createWhatsAppWorker({
        workerId: `worker-late-connected-${lateEvent}`,
        repository,
        sessions,
        drafts: noDrafts(),
        clock: controlled.clock,
        random: () => 0,
        policy: testPolicy(),
      })
      const account = await createAccount(repository, `late-connected-${lateEvent}`)
      await sessions.start({
        id: account.id,
        sessionKey: account.sessionKey,
        credentialStorageKey: account.credentialStorageKey,
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
      })
      await client.whatsAppAccount.update({ where: { id: account.id }, data: { status: "connected" } })
      const acceptedAt = controlled.clock.now()
      const accepted = await repository.acceptLifecycle({
        actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
        accountId: account.id,
        status: "reconnecting",
        type: "start-session",
        payload: {},
        idempotencyKey: `late-connected-${lateEvent}`,
        availableAt: acceptedAt,
        authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
        maxAttempts: 5,
      })
      if (lateEvent === "disconnected") {
        await tracker.emit(0, lateEvent, { sessionKey: account.sessionKey, reason: "late navigation" })
      } else if (lateEvent === "auth-failure") {
        await tracker.emit(0, lateEvent, { sessionKey: account.sessionKey, error: "late provider failure" })
      } else {
        await tracker.emit(0, lateEvent, {
          sessionKey: account.sessionKey,
          phoneNumber: "+15551234567",
          displayName: "Late ready",
        })
      }

      await expect(client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
        .resolves.toMatchObject({ authAttemptStartedAt: acceptedAt })
      await expect(worker.processNextJob()).resolves.toBe(true)

      expect(tracker.created()).toBe(2)
      expect(tracker.maxActive()).toBe(1)
      await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
        .resolves.toMatchObject({ status: "completed", attempts: 1 })
      await expect(client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
        .resolves.toMatchObject({
          status: "connecting",
          authAttemptStartedAt: acceptedAt,
          consecutiveAuthFailures: 0,
        })

      await sessions.stop(account.sessionKey)
      expect(controlled.counts().active).toBe(0)
    },
  )

  it("terminalizes connected reconnect failures and applies cooldown without creating a second engine", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const controlled = cancellableTimerClock("2026-07-30T07:02:00.000Z")
    const tracker = trackedEngineFactory({ firstStopError: new Error("provider stop secret") })
    const sessions = createWhatsAppSessionManager({
      repository,
      credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
      engineFactory: tracker.factory,
      clock: controlled.clock,
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-connected-reconnect-failure",
      repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "connected-reconnect-failure")
    await sessions.start({
      id: account.id,
      sessionKey: account.sessionKey,
      credentialStorageKey: account.credentialStorageKey,
      authAttemptStartedAt: null,
      authAttemptExpiresAt: null,
    })
    await client.whatsAppAccount.update({ where: { id: account.id }, data: { status: "connected" } })

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const acceptedAt = controlled.clock.now()
      const accepted = await repository.acceptLifecycle({
        actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
        accountId: account.id,
        status: "reconnecting",
        type: "start-session",
        payload: {},
        idempotencyKey: `connected-reconnect-failure-${attempt}`,
        availableAt: acceptedAt,
        authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
        maxAttempts: 5,
      })

      await expect(worker.processNextJob()).resolves.toBe(true)
      await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
        .resolves.toMatchObject({ status: "failed", attempts: 1 })
      const durable = await client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } })
      expect(durable).toMatchObject({
        status: "action-required",
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        consecutiveAuthFailures: attempt,
      })
      expect(durable.reconnectAllowedAt).toEqual(attempt === 1
        ? null
        : new Date(acceptedAt.getTime() + 21_600_000))
      controlled.set(new Date(acceptedAt.getTime() + 1_000))
    }

    expect(tracker.timeline()).toEqual(["engine-1:start", "engine-1:stop"])
    expect(tracker.created()).toBe(1)
    expect(tracker.maxActive()).toBe(1)
  })

  it.each(["credential path", "engine factory"] as const)(
    "finalizes an authentication attempt when %s fails before session ownership",
    async (failurePoint) => {
      const repository = createPrismaWhatsAppRepository(client)
      const controlled = cancellableTimerClock("2026-07-30T07:02:30.000Z")
      let factoryCalls = 0
      const sessions = createWhatsAppSessionManager({
        repository,
        credentialStore: {
          resolvePath: (key) => {
            if (failurePoint === "credential path") throw new Error("credential path secret")
            return `/safe/${key}`
          },
          async cleanup() {},
        },
        engineFactory: () => {
          factoryCalls += 1
          throw new Error("engine factory secret")
        },
        clock: controlled.clock,
      })
      const worker = createWhatsAppWorker({
        workerId: `worker-pre-session-${failurePoint}`,
        repository,
        sessions,
        drafts: noDrafts(),
        clock: controlled.clock,
        random: () => 0,
        policy: testPolicy(),
      })
      const account = await createAccount(repository, `pre-session-${failurePoint}`)
      const acceptedAt = controlled.clock.now()
      const accepted = await repository.acceptLifecycle({
        actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
        accountId: account.id,
        status: "connecting",
        type: "start-session",
        payload: {},
        idempotencyKey: `pre-session-${failurePoint}`,
        availableAt: acceptedAt,
        authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
        maxAttempts: 5,
      })

      await expect(worker.processNextJob()).resolves.toBe(true)

      expect(factoryCalls).toBe(failurePoint === "credential path" ? 0 : 1)
      await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
        .resolves.toMatchObject({ status: "failed", attempts: 1 })
      await expect(client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
        .resolves.toMatchObject({
          status: "action-required",
          authAttemptStartedAt: null,
          authAttemptExpiresAt: null,
          reconnectAllowedAt: null,
          consecutiveAuthFailures: 1,
          lastError: "WhatsApp job processing failed",
        })
    },
  )

  it("stops a started engine before terminalizing a start-job completion failure", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const failingCompletion = withCompleteJobFailure(repository)
    const controlled = cancellableTimerClock("2026-07-30T07:02:45.000Z")
    const tracker = trackedEngineFactory()
    const sessions = createWhatsAppSessionManager({
      repository,
      credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
      engineFactory: tracker.factory,
      clock: controlled.clock,
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-start-completion-failure",
      repository: failingCompletion,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "start-completion-failure")
    const acceptedAt = controlled.clock.now()
    const accepted = await repository.acceptLifecycle({
      actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "start-completion-failure",
      availableAt: acceptedAt,
      authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
      maxAttempts: 5,
    })

    await expect(worker.processNextJob()).resolves.toBe(true)

    expect(failingCompletion.completeCalls()).toBe(1)
    expect(tracker.timeline()).toEqual(["engine-1:start", "engine-1:stop"])
    await expect(sessions.getState(account.sessionKey)).rejects.toThrow("WhatsApp session is not active")
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
      .resolves.toMatchObject({ status: "failed", attempts: 1 })
    await expect(client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        status: "action-required",
        authAttemptStartedAt: null,
        authAttemptExpiresAt: null,
        consecutiveAuthFailures: 1,
      })
    expect(controlled.counts().active).toBe(0)
  })

  it("stops a started engine when completion loses durable job ownership", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const completionLeaseLoss = withCompleteJobOwnershipTransfer(repository, client)
    const controlled = cancellableTimerClock("2026-07-30T07:02:47.000Z")
    const tracker = trackedEngineFactory()
    const sessions = createWhatsAppSessionManager({
      repository,
      credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
      engineFactory: tracker.factory,
      clock: controlled.clock,
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-start-completion-lease-loss",
      repository: completionLeaseLoss,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "start-completion-lease-loss")
    const acceptedAt = controlled.clock.now()
    const accepted = await repository.acceptLifecycle({
      actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "start-completion-lease-loss",
      availableAt: acceptedAt,
      authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
      maxAttempts: 5,
    })

    const retainedOwnership = await worker.processNextJob()

    expect(tracker.timeline()).toEqual(["engine-1:start", "engine-1:stop"])
    await expect(sessions.getState(account.sessionKey)).rejects.toThrow("WhatsApp session is not active")
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
      .resolves.toMatchObject({ status: "processing", lockedBy: "replacement-worker" })
    await expect(client.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } }))
      .resolves.toMatchObject({
        authAttemptStartedAt: acceptedAt,
        authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
        consecutiveAuthFailures: 0,
        workerHeartbeatAt: null,
      })
    expect(controlled.counts().active).toBe(0)
    expect(retainedOwnership).toBe(false)
  })

  it("stops a newly started engine when the start-job lease is lost before completion", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const controlled = cancellableTimerClock("2026-07-30T07:02:50.000Z")
    const startGate = deferred<void>()
    const tracker = trackedEngineFactory({ firstStartGate: startGate.promise })
    const sessions = createWhatsAppSessionManager({
      repository,
      credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
      engineFactory: tracker.factory,
      clock: controlled.clock,
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-start-lease-loss",
      repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "start-lease-loss")
    const acceptedAt = controlled.clock.now()
    const accepted = await repository.acceptLifecycle({
      actor: { tenantId: account.tenantId, userId: account.ownerUserId, role: "sales" },
      accountId: account.id,
      status: "connecting",
      type: "start-session",
      payload: {},
      idempotencyKey: "start-lease-loss",
      availableAt: acceptedAt,
      authAttemptExpiresAt: new Date(acceptedAt.getTime() + 300_000),
      maxAttempts: 5,
    })

    const processing = worker.processNextJob()
    await vi.waitFor(() => expect(tracker.timeline()).toEqual(["engine-1:start"]))
    await client.whatsAppJob.update({
      where: { id: accepted!.job.id },
      data: {
        lockedBy: "replacement-worker",
        lockedAt: acceptedAt,
        leaseExpiresAt: new Date(acceptedAt.getTime() + 60_000),
      },
    })
    startGate.resolve()

    await expect(processing).resolves.toBe(false)
    expect(tracker.timeline()).toEqual(["engine-1:start", "engine-1:stop"])
    await expect(sessions.getState(account.sessionKey)).rejects.toThrow("WhatsApp session is not active")
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: accepted!.job.id } }))
      .resolves.toMatchObject({ status: "processing", lockedBy: "replacement-worker" })
    expect(controlled.counts().active).toBe(0)
  })

  it("persists a terminal start job after more than three transient write failures", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const transient = withTransientFailJobFailures(repository, 4)
    const sessions = new FakeSessionManager()
    sessions.startResults.push(new Error("secret provider start failure"))
    const controlled = controlledTerminalWriteClock("2026-07-30T07:02:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-retry-terminal-authentication-write",
      repository: transient.repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 100, retryMaxDelayMs: 100 }),
    })
    const account = await createAccount(repository, "retry-terminal-authentication-write")
    await activateAuthenticationAttempt(client, account.id, controlled.clock.now())
    const job = await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      payload: {},
      idempotencyKey: "retry-terminal-authentication-write",
      availableAt: controlled.clock.now(),
      maxAttempts: 5,
    })

    const outcome = worker.processNextJob().then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    )
    for (let failedWrites = 1; failedWrites <= 4; failedWrites += 1) {
      await vi.waitFor(() => expect(transient.calls()).toBe(failedWrites))
      await vi.waitFor(() => expect(
        controlled.scheduledMilliseconds().filter((milliseconds) => milliseconds === 100),
      ).toHaveLength(failedWrites))
      expect(sessions.starts).toHaveLength(1)
      controlled.release(100)
    }
    await expect(outcome).resolves.toEqual({ value: true })

    expect(transient.calls()).toBe(5)
    expect(sessions.starts).toHaveLength(1)
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: job.id } }))
      .resolves.toMatchObject({
        status: "failed",
        attempts: 1,
        failedAt: controlled.clock.now(),
        lastError: "WhatsApp job processing failed",
      })
  })

  it("retries an unknown terminal-write lease renewal until ownership is confirmed", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const renewal = withRenewJobLeaseFailure(repository, 3)
    const sessions = new FakeSessionManager()
    sessions.startResults.push(new Error("secret provider start failure"))
    const controlled = controlledTerminalWriteClock("2026-07-30T07:03:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-retry-unknown-authentication-lease",
      repository: renewal.repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 100, retryMaxDelayMs: 100 }),
    })
    const account = await createAccount(repository, "retry-unknown-authentication-lease")
    await activateAuthenticationAttempt(client, account.id, controlled.clock.now())
    const job = await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      payload: {},
      idempotencyKey: "retry-unknown-authentication-lease",
      availableAt: controlled.clock.now(),
      maxAttempts: 5,
    })

    const outcome = worker.processNextJob().then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    )
    await vi.waitFor(() => expect(renewal.calls()).toBe(3))

    expect(sessions.starts).toHaveLength(1)
    expect(controlled.scheduledMilliseconds()).toContain(100)
    controlled.release(100)
    await expect(outcome).resolves.toEqual({ value: true })

    expect(renewal.calls()).toBe(4)
    expect(sessions.starts).toHaveLength(1)
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: job.id } }))
      .resolves.toMatchObject({ status: "failed", attempts: 1 })
  })

  it("cancels terminal start persistence backoff during shutdown", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const transient = withTransientFailJobFailures(repository, Number.MAX_SAFE_INTEGER)
    const sessions = new FakeSessionManager()
    sessions.startResults.push(new Error("secret provider start failure"))
    const controlled = controlledTerminalWriteClock("2026-07-30T07:04:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-cancel-terminal-authentication-write",
      repository: transient.repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 100, retryMaxDelayMs: 100 }),
    })
    const account = await createAccount(repository, "cancel-terminal-authentication-write")
    await activateAuthenticationAttempt(client, account.id, controlled.clock.now())
    await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      payload: {},
      idempotencyKey: "cancel-terminal-authentication-write",
      availableAt: controlled.clock.now(),
      maxAttempts: 5,
    })

    const processing = worker.processNextJob()
    await vi.waitFor(() => expect(transient.calls()).toBe(1))
    await vi.waitFor(() => expect(controlled.scheduledMilliseconds()).toContain(100))

    await expect(Promise.all([processing, worker.stop()])).resolves.toEqual([true, undefined])
    expect(sessions.starts).toHaveLength(1)
    expect(controlled.activeWaits()).toBe(0)
  })

  it.each([
    ["connected", "connected", new Date("2026-07-30T06:00:00.000Z")],
    ["action-required", "action-required", new Date("2026-07-30T06:00:00.000Z")],
    ["stopped", "stopped", new Date("2026-07-30T06:00:00.000Z")],
    ["error", "error", new Date("2026-07-30T06:00:00.000Z")],
    ["connecting for another attempt", "connecting", new Date("2026-07-30T06:00:00.000Z")],
    ["connecting without an attempt", "connecting", null],
  ] as const)("terminalizes a stale %s start job without invoking the provider", async (
    suffix,
    status,
    authAttemptStartedAt,
  ) => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:05:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: `worker-stale-authentication-${suffix}`,
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, `stale-authentication-${suffix}`)
    await client.whatsAppAccount.update({
      where: { id: account.id },
      data: {
        status,
        authAttemptStartedAt,
        authAttemptExpiresAt: authAttemptStartedAt
          ? new Date("2026-07-30T08:00:00.000Z")
          : null,
      },
    })
    const job = await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      payload: {},
      idempotencyKey: `stale-authentication-${suffix}`,
      availableAt: clock.now(),
      maxAttempts: 5,
    })

    await expect(worker.processNextJob()).resolves.toBe(true)

    expect(sessions.starts).toHaveLength(0)
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: job.id } }))
      .resolves.toMatchObject({ status: "failed", attempts: 1 })
  })

  it.each([
    ["null expiry", null, 0, "failed"],
    ["past expiry", new Date("2026-07-30T07:05:59.999Z"), 0, "failed"],
    ["expiry equal to now", new Date("2026-07-30T07:06:00.000Z"), 0, "failed"],
    ["future expiry", new Date("2026-07-30T07:06:00.001Z"), 1, "completed"],
  ] as const)("requires %s for a matching authentication attempt", async (
    suffix,
    authAttemptExpiresAt,
    expectedStarts,
    expectedJobStatus,
  ) => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:06:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: `worker-authentication-expiry-${suffix}`,
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, `authentication-expiry-${suffix}`)
    const authAttemptStartedAt = clock.now()
    await client.whatsAppAccount.update({
      where: { id: account.id },
      data: {
        status: "connecting",
        authAttemptStartedAt,
        authAttemptExpiresAt,
      },
    })
    const job = await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      payload: {},
      idempotencyKey: `authentication-expiry-${suffix}`,
      availableAt: authAttemptStartedAt,
      maxAttempts: 5,
    })

    await expect(worker.processNextJob()).resolves.toBe(true)

    expect(sessions.starts).toHaveLength(expectedStarts)
    await expect(client.whatsAppJob.findUniqueOrThrow({ where: { id: job.id } }))
      .resolves.toMatchObject({ status: expectedJobStatus, attempts: 1 })
  })

  it.each(["active", "offline"] as const)(
    "removes an %s account after credential deletion while preserving its conversation",
    async (mode) => {
      const repository = createPrismaWhatsAppRepository(client)
      const clock = cancellableTimerClock("2026-07-31T08:00:00.000Z").clock
      const engine = new DeletionEngine()
      const cleanup = vi.fn(async () => undefined)
      const sessions = createWhatsAppSessionManager({
        repository,
        engineFactory: () => engine,
        credentialStore: {
          resolvePath: (key) => `/safe/${key}`,
          cleanup,
        },
        clock,
      })
      const worker = createWhatsAppWorker({
        workerId: `worker-delete-${mode}`,
        repository,
        sessions,
        drafts: noDrafts(),
        clock,
        random: () => 0,
        policy: testPolicy(),
      })
      const account = await createAccount(repository, `delete-${mode}`)
      if (mode === "active") {
        await sessions.start({
          id: account.id,
          sessionKey: account.sessionKey,
          credentialStorageKey: account.credentialStorageKey,
          authAttemptStartedAt: account.authAttemptStartedAt,
          authAttemptExpiresAt: account.authAttemptExpiresAt,
        })
      }
      const pending = await repository.acceptPendingSend({
        accountId: account.id,
        externalChatId: "+15551234567",
        recipientHandle: "+15551234567",
        text: "Preserved history",
        idempotencyKey: `manual:delete-${mode}`,
        createdAt: clock.now(),
        availableAt: new Date(clock.now().getTime() + 60_000),
        maxAttempts: 5,
      })
      await repository.enqueueJob({
        accountId: account.id,
        type: "delete-session",
        payload: {},
        idempotencyKey: `lifecycle:delete:${mode}`,
        availableAt: clock.now(),
        maxAttempts: 2,
      })

      await expect(worker.processNextJob()).resolves.toBe(true)

      expect(engine.logoutCalls).toBe(mode === "active" ? 1 : 0)
      expect(cleanup).toHaveBeenCalledWith(account.credentialStorageKey)
      await expect(client.whatsAppAccount.findUnique({ where: { id: account.id } })).resolves.toBeNull()
      await expect(client.conversation.findUnique({ where: { id: pending.conversationId } }))
        .resolves.toMatchObject({ id: pending.conversationId })
      await expect(client.message.findUnique({ where: { id: pending.messageId } }))
        .resolves.toMatchObject({ status: "failed", originalText: "Preserved history" })
      const listResponse = await handleWhatsAppApiRequest(
        new Request("https://aivoya.test/api/v1/whatsapp/accounts"),
        {
          actor: {
            tenantId: account.tenantId,
            userId: account.ownerUserId,
            role: "sales",
          },
          repository,
          now: clock.now,
          randomUUID: () => "unused",
          connectionCodeTtlMs: 120_000,
          findLatestConnectionEvent: async () => null,
        },
      )
      expect(await listResponse.json()).toEqual({ ok: true, accounts: [] })
    },
  )

  it("reports lost ownership when deletion finalization rejects the lease", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const rejected = withRejectedDeletionFinalization(repository)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-31T08:05:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-delete-lost-lease",
      repository: rejected.repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "delete-lost-lease")
    const deletion = await repository.enqueueJob({
      accountId: account.id,
      type: "delete-session",
      payload: {},
      idempotencyKey: "lifecycle:delete:lost-lease",
      availableAt: clock.now(),
      maxAttempts: 2,
    })

    await expect(worker.processNextJob()).resolves.toBe(false)

    expect(rejected.calls()).toEqual({
      finalize: 1,
      complete: 0,
      retry: 0,
      heartbeat: 0,
    })
    await expect(client.whatsAppJob.findUnique({ where: { id: deletion.id } }))
      .resolves.toMatchObject({ status: "processing", lockedBy: "worker-delete-lost-lease" })
    await expect(client.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ id: account.id })
  })

  it("serializes start during stop without overlapping or clearing the new loop", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const controlled = controlledLoopClock("2026-07-30T07:05:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-loop-lifecycle",
      repository,
      sessions: new FakeSessionManager(),
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })

    worker.start()
    await vi.waitFor(() => expect(controlled.sleepCount()).toBe(1))
    const firstStop = worker.stop()
    worker.start()
    controlled.release(0)
    await vi.waitFor(() => expect(controlled.sleepCount()).toBeGreaterThanOrEqual(2))
    await Promise.resolve()
    await Promise.resolve()

    expect(controlled.maxActiveSleeps()).toBe(1)
    expect(controlled.sleepCount()).toBe(2)

    const secondStop = worker.stop()
    controlled.release(1)
    await Promise.all([firstStop, secondStop])
    expect(controlled.activeSleeps()).toBe(0)
  })

  it("recovers both pollers after transient claim errors and cancels backoff on shutdown", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const controlled = controlledScheduledClock("2026-07-30T07:05:30.000Z")
    let jobClaims = 0
    let eventClaims = 0
    const transientRepository = new Proxy(repository, {
      get(target, property) {
        if (property === "claimJob") {
          return async (...args: Parameters<typeof target.claimJob>) => {
            jobClaims += 1
            if (jobClaims === 1) throw new Error("transient job claim failure")
            return target.claimJob(...args)
          }
        }
        if (property === "claimEvent") {
          return async (...args: Parameters<typeof target.claimEvent>) => {
            eventClaims += 1
            if (eventClaims === 1) throw new Error("transient event claim failure")
            return target.claimEvent(...args)
          }
        }
        const value = Reflect.get(target, property, target) as unknown
        return typeof value === "function" ? value.bind(target) : value
      },
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-supervised-loop",
      repository: transientRepository,
      sessions: new FakeSessionManager(),
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })

    worker.start()
    await vi.waitFor(() => expect(controlled.counts().scheduled).toBe(1))
    expect(worker.health()).toMatchObject({ state: "degraded" })

    controlled.release(0)
    await vi.waitFor(() => {
      expect(jobClaims).toBeGreaterThanOrEqual(2)
      expect(eventClaims).toBeGreaterThanOrEqual(2)
      expect(worker.health()).toMatchObject({ state: "healthy" })
      expect(controlled.counts().scheduled).toBeGreaterThanOrEqual(2)
    })

    const callsAtStop = { jobClaims, eventClaims }
    await worker.stop()
    expect(controlled.counts()).toMatchObject({ active: 0 })
    await Promise.resolve()
    expect({ jobClaims, eventClaims }).toEqual(callsAtStop)
    expect(worker.health()).toMatchObject({ state: "stopped" })
  })

  it("cancels the pending lease timer as soon as a fast job finishes", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const controlled = cancellableTimerClock("2026-07-30T07:06:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-cancellable-lease-timer",
      repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy({ leaseDurationMs: 900 }),
    })
    const account = await createAccount(repository, "cancellable-lease-timer")
    await activateAuthenticationAttempt(client, account.id, controlled.clock.now())
    await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      idempotencyKey: "cancellable-lease-timer",
      payload: {},
      availableAt: controlled.clock.now(),
    })

    await worker.processNextJob()

    expect(sessions.starts).toHaveLength(1)
    expect(controlled.counts()).toEqual({
      scheduled: 1,
      cancelled: 1,
      active: 0,
    })
  })

  it("drains provider acceptance before controlled stop returns", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const transient = withPostAcceptanceFailures(repository, {
      acceptanceFailures: 1,
      finalizationFailures: 0,
    })
    const sessions = new FakeSessionManager()
    const controlled = controlledScheduledClock("2026-07-30T07:07:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-cancellable-acceptance-retry",
      repository: transient.repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy({
        leaseDurationMs: 900,
        retryBaseDelayMs: 50,
      }),
    })
    const account = await createAccount(repository, "cancellable-acceptance-retry")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Stop can interrupt local persistence retries",
      idempotencyKey: "cancellable-acceptance-retry",
    })

    const processing = worker.processNextJob()
    await vi.waitFor(() => {
      expect(transient.calls()).toEqual({ acceptance: 1, finalization: 0 })
      expect(controlled.counts().scheduled).toBe(2)
    })

    let stopSettled = false
    const stopping = worker.stop().then(() => {
      stopSettled = true
    })
    await Promise.resolve()
    await Promise.resolve()
    const stoppedBeforeDurableAcceptance = stopSettled
    controlled.release(1)
    await Promise.all([stopping, processing])

    expect(sessions.sends).toHaveLength(1)
    expect(stoppedBeforeDurableAcceptance).toBe(false)
    expect(transient.calls().acceptance).toBe(2)
    expect(controlled.counts().active).toBe(0)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "processing" })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "provider-accepted",
        providerMessageId: "provider-sent-1",
        sentAt: new Date("2026-07-30T07:07:00.000Z"),
      })
  })

  it("marks a token-fenced sending attempt before invoking the provider", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const sendGate = deferred<void>()
    sessions.sendGates.push(sendGate.promise)
    const clock = mutableClock("2026-07-30T07:08:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-sending-boundary",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "sending-boundary")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Journal before calling the provider",
      idempotencyKey: "sending-boundary",
    })

    const processing = worker.processNextJob()
    await vi.waitFor(() => expect(sessions.sends).toHaveLength(1))
    try {
      const message = await client.message.findUniqueOrThrow({ where: { id: accepted.messageId } })
      expect(message.status).toBe("sending")
      const rows = await client.$queryRawUnsafe<Array<{
        sendAttemptToken: string | null
        sendStartedAt: Date | null
      }>>(
        "SELECT \"sendAttemptToken\", \"sendStartedAt\" FROM \"Message\" WHERE \"id\" = ?",
        accepted.messageId,
      )
      expect(rows[0]?.sendAttemptToken).toMatch(/^[0-9a-f-]{36}$/)
      expect(rows[0]?.sendStartedAt).toEqual(clock.now())
    } finally {
      sendGate.resolve()
      await processing
    }
  })

  it("turns an unresolved sending restart into manual review without a provider call", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:09:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-ambiguous-restart",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "ambiguous-restart")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Do not replay an ambiguous send",
      idempotencyKey: "ambiguous-restart",
    })
    await client.message.update({
      where: { id: accepted.messageId },
      data: {
        status: "sending",
        sendAttemptToken: "00000000-0000-4000-8000-000000000201",
        sendStartedAt: new Date("2026-07-30T07:08:58.000Z"),
      },
    })
    await client.whatsAppJob.update({
      where: { id: accepted.jobId },
      data: {
        status: "processing",
        attempts: 3,
        maxAttempts: 3,
        lockedBy: "crashed-worker",
        lockedAt: new Date("2026-07-30T07:08:58.000Z"),
        leaseExpiresAt: new Date("2026-07-30T07:08:59.000Z"),
      },
    })

    await worker.processNextJob()

    expect(sessions.sends).toHaveLength(0)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({
        status: "failed",
        lastError: "WhatsApp send requires manual review",
      })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "manual-review",
        providerMessageId: "",
      })
  })

  it("persists provider acceptance by send token after the job lease is lost", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const leaseLoss = withLeaseLossBeforeAcceptance(repository, client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:09:30.000Z")
    const account = await createAccount(repository, "acceptance-after-lease-loss")
    const firstWorker = createWhatsAppWorker({
      workerId: "worker-loses-lease-after-provider",
      repository: leaseLoss.repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const accepted = await firstWorker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Persist acceptance despite lease loss",
      idempotencyKey: "acceptance-after-lease-loss",
    })

    await firstWorker.processNextJob()

    expect(sessions.sends).toHaveLength(1)
    expect(leaseLoss.calls()).toBe(1)
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "provider-accepted",
        providerMessageId: "provider-sent-1",
      })

    clock.set(new Date("2026-07-30T07:09:30.001Z"))
    const restartedWorker = createWhatsAppWorker({
      workerId: "worker-reconciles-after-lease-loss",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    await restartedWorker.processNextJob()

    expect(sessions.sends).toHaveLength(1)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed" })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "sent",
        providerMessageId: "provider-sent-1",
      })
  })

  it("terminally routes a permanent acceptance conflict to manual review", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const permanent = withPermanentPostProviderFailure(repository, "acceptance")
    const sessions = new FakeSessionManager()
    const controlled = controlledScheduledClock("2026-07-30T07:09:45.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-permanent-acceptance-error",
      repository: permanent.repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "permanent-acceptance-error")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Do not retry a deterministic conflict",
      idempotencyKey: "permanent-acceptance-error",
    })

    const processing = worker.processNextJob()
    await vi.waitFor(() => expect(permanent.calls()).toBe(1))
    await worker.stop()
    await processing

    expect(sessions.sends).toHaveLength(1)
    expect(permanent.calls()).toBe(1)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({
        status: "failed",
        lastError: "WhatsApp send requires manual review",
        lockedBy: null,
        leaseExpiresAt: null,
      })
    const message = await client.message.findUniqueOrThrow({ where: { id: accepted.messageId } })
    expect(message).toMatchObject({
      status: "manual-review",
      providerMessageId: "",
      originalText: "Do not retry a deterministic conflict",
    })
    expect(JSON.stringify({ job: await client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }), message }))
      .not.toContain("secret deterministic conflict")
  })

  it("terminally routes a permanent finalization conflict without losing acceptance", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const permanent = withPermanentPostProviderFailure(repository, "finalization")
    const sessions = new FakeSessionManager()
    const controlled = controlledScheduledClock("2026-07-30T07:09:50.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-permanent-finalization-error",
      repository: permanent.repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "permanent-finalization-error")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Keep acceptance and request review",
      idempotencyKey: "permanent-finalization-error",
    })

    const processing = worker.processNextJob()
    await vi.waitFor(() => expect(permanent.calls()).toBe(1))
    await worker.stop()
    await processing

    expect(sessions.sends).toHaveLength(1)
    expect(permanent.calls()).toBe(1)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({
        status: "failed",
        lastError: "WhatsApp send requires manual review",
        lockedBy: null,
        leaseExpiresAt: null,
      })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "provider-accepted",
        providerMessageId: "provider-sent-1",
      })
    const rows = await client.$queryRawUnsafe<Array<{ sendReviewRequiredAt: Date | null }>>(
      "SELECT \"sendReviewRequiredAt\" FROM \"Message\" WHERE \"id\" = ?",
      accepted.messageId,
    )
    expect(rows[0]?.sendReviewRequiredAt).toEqual(new Date("2026-07-30T07:09:50.000Z"))
  })

  it("persists pending before send and does not resend an accepted idempotency key after restart", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:10:00.000Z")
    const options = {
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0.5,
      policy: testPolicy({ minSendDelayMs: 20, maxSendDelayMs: 40 }),
    }
    const account = await createAccount(repository, "restart")
    const firstWorker = createWhatsAppWorker({ ...options, workerId: "worker-before-restart" })

    const accepted = await firstWorker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "  Persist me first.  ",
      idempotencyKey: "manual:restart-safe",
    })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({ status: "pending", originalText: "Persist me first." })

    await expect(firstWorker.processNextJob()).resolves.toBe(true)
    const restartedWorker = createWhatsAppWorker({ ...options, workerId: "worker-after-restart" })
    const duplicate = await restartedWorker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "A duplicate body must not replace the accepted body.",
      idempotencyKey: "manual:restart-safe",
    })

    expect(duplicate).toMatchObject({
      jobId: accepted.jobId,
      conversationId: accepted.conversationId,
      messageId: accepted.messageId,
      jobStatus: "completed",
      messageStatus: "sent",
    })
    await expect(restartedWorker.processNextJob()).resolves.toBe(false)
    expect(sessions.sends).toHaveLength(1)
    expect(clock.sleeps).toEqual([30])
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "sent",
        originalText: "Persist me first.",
        providerMessageId: "provider-sent-1",
        sentAt: clock.now(),
      })
  })

  it("recovers after more than three acceptance and finalization failures with one provider call", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:12:00.000Z")
    const transient = withPostAcceptanceFailures(repository, {
      acceptanceFailures: 4,
      finalizationFailures: 4,
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-local-finalize-failure",
      repository: transient.repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 50 }),
    })
    const account = await createAccount(repository, "local-finalize-failure")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Send exactly once",
      idempotencyKey: "local-finalize-failure",
    })

    await worker.processNextJob()

    expect(sessions.sends).toHaveLength(1)
    expect(transient.calls()).toEqual({ acceptance: 5, finalization: 5 })
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed" })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "sent",
        providerMessageId: "provider-sent-1",
      })
    await expect(client.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ sentToday: 1 })
  })

  it("leaves lost-lease provider acceptance recoverable without retry or message failure", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const lostLease = withLostLeaseFinalizeResult(repository)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:12:30.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-lost-finalize-lease",
      repository: lostLease.repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({ maxJobAttempts: 1 }),
    })
    const account = await createAccount(repository, "lost-finalize-lease")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Accepted but ownership changed",
      idempotencyKey: "lost-finalize-lease",
    })

    await worker.processNextJob()

    expect(sessions.sends).toHaveLength(1)
    expect(lostLease.calls()).toEqual({
      finalize: 1,
      heartbeat: 0,
      retry: 0,
      markFailed: 0,
    })
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "processing" })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "provider-accepted",
        providerMessageId: "provider-sent-1",
        sentAt: new Date("2026-07-30T07:12:30.000Z"),
      })

    clock.set(new Date("2026-07-30T07:13:00.001Z"))
    const restartedWorker = createWhatsAppWorker({
      workerId: "worker-recover-lost-finalize-lease",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    await restartedWorker.processNextJob()

    expect(sessions.sends).toHaveLength(1)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed" })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({ status: "sent", providerMessageId: "provider-sent-1" })
    await expect(client.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ sentToday: 1 })
  })

  it("never enters generic retry after the provider-accepted boundary", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const writes = withJobFailureWriteCounters(repository)
    const sessions = new FakeSessionManager()
    const now = new Date("2026-07-30T07:12:45.000Z")
    let failAfterAcceptance = true
    const clock: WhatsAppWorkerClock = {
      now() {
        if (sessions.sends.length > 0 && failAfterAcceptance) {
          failAfterAcceptance = false
          throw new Error("simulated local clock failure after provider acceptance")
        }
        return new Date(now)
      },
      async sleep() {},
    }
    const worker = createWhatsAppWorker({
      workerId: "worker-provider-accepted-boundary",
      repository: writes.repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({ maxJobAttempts: 1 }),
    })
    const account = await createAccount(repository, "provider-accepted-boundary")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Do not schedule a resend",
      idempotencyKey: "provider-accepted-boundary",
    })

    await worker.processNextJob()

    expect(sessions.sends).toHaveLength(1)
    expect(writes.calls()).toEqual({ retry: 0, markFailed: 0 })
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({
        status: "failed",
        lastError: "WhatsApp send requires manual review",
      })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "manual-review",
        sendReviewRequiredAt: now,
      })
  })

  it("reconciles an already-finalized message replay without calling the provider", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:13:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-reconcile-replay",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "reconcile-replay")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Already sent before replay",
      idempotencyKey: "reconcile-replay",
    })
    await client.message.update({
      where: { id: accepted.messageId },
      data: {
        status: "sent",
        providerMessageId: "provider-before-replay",
        sentAt: clock.now(),
      },
    })

    await worker.processNextJob()

    expect(sessions.sends).toHaveLength(0)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed" })
  })

  it("finalizes a persisted provider-accepted restart without calling the provider", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:13:30.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-provider-accepted-restart",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "provider-accepted-restart")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Finalize this durable acceptance",
      idempotencyKey: "provider-accepted-restart",
    })
    await client.message.update({
      where: { id: accepted.messageId },
      data: {
        status: "provider-accepted",
        providerMessageId: "provider-before-restart",
        sentAt: new Date("2026-07-30T07:13:29.000Z"),
      },
    })

    await worker.processNextJob()

    expect(sessions.sends).toHaveLength(0)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed" })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "sent",
        providerMessageId: "provider-before-restart",
        sentAt: new Date("2026-07-30T07:13:29.000Z"),
      })
    await expect(client.whatsAppAccount.findUnique({ where: { id: account.id } }))
      .resolves.toMatchObject({ sentToday: 1, sentTodayDate: "2026-07-30" })
  })

  it("keeps the short-window limit durable across a worker restart", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T07:15:00.000Z")
    const options = {
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({
        shortWindowLimit: 2,
        shortWindowMs: 1_000,
      }),
    }
    const account = await createAccount(repository, "durable-rate")
    const firstWorker = createWhatsAppWorker({ ...options, workerId: "worker-rate-before-restart" })
    let thirdJobId = ""
    for (const sequence of [1, 2, 3]) {
      const accepted = await firstWorker.acceptText({
        accountId: account.id,
        recipient: `+1555123456${sequence}`,
        text: `message ${sequence}`,
        idempotencyKey: `durable-rate:${sequence}`,
      })
      if (sequence === 3) thirdJobId = accepted.jobId
    }
    await firstWorker.processNextJob()
    await firstWorker.processNextJob()

    const restartedWorker = createWhatsAppWorker({ ...options, workerId: "worker-rate-after-restart" })
    await restartedWorker.processNextJob()

    expect(sessions.sends).toHaveLength(2)
    expect(clock.sleeps).toEqual([])
    await expect(client.whatsAppJob.findUnique({ where: { id: thirdJobId } }))
      .resolves.toMatchObject({
        status: "retryable",
        attempts: 0,
        availableAt: new Date("2026-07-30T07:15:01.000Z"),
      })

    clock.set(new Date("2026-07-30T07:15:01.000Z"))
    await restartedWorker.processNextJob()
    expect(sessions.sends).toHaveLength(3)
    expect(clock.sleeps).toEqual([])
  })

  it("does not send from a worker whose lease expires during the randomized delay", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const competitorRepository = createPrismaWhatsAppRepository(competitorClient)
    const sessions = new FakeSessionManager()
    const delayGate = deferred<void>()
    const clock = gatedClock("2026-07-30T07:16:00.000Z", delayGate.promise)
    const staleWorker = createWhatsAppWorker({
      workerId: "worker-delay-stale",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({
        leaseDurationMs: 1_000,
        minSendDelayMs: 500,
        maxSendDelayMs: 500,
      }),
    })
    const currentWorker = createWhatsAppWorker({
      workerId: "worker-delay-current",
      repository: competitorRepository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({
        leaseDurationMs: 30_000,
        minSendDelayMs: 0,
        maxSendDelayMs: 0,
      }),
    })
    const account = await createAccount(repository, "delay-stale")
    await staleWorker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Only the current lease owner sends",
      idempotencyKey: "delay-stale",
    })

    const staleProcessing = staleWorker.processNextJob()
    await vi.waitFor(() => expect(clock.sleeps).toEqual([500]))
    clock.set(new Date("2026-07-30T07:16:01.001Z"))
    await currentWorker.processNextJob()
    expect(sessions.sends).toHaveLength(1)

    delayGate.resolve()
    await staleProcessing
    expect(sessions.sends).toHaveLength(1)
    await expect(client.whatsAppJob.findFirst({ where: { accountId: account.id } }))
      .resolves.toMatchObject({ status: "completed" })
  })

  it("keeps a lifecycle job leased while the session operation exceeds the original lease", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const competitorRepository = createPrismaWhatsAppRepository(competitorClient)
    const sessions = new FakeSessionManager()
    const startGate = deferred<void>()
    sessions.startGates.push(startGate.promise)
    const controlled = controlledLeaseClock("2026-07-30T07:18:00.000Z")
    const policy = testPolicy({ leaseDurationMs: 900 })
    const firstWorker = createWhatsAppWorker({
      workerId: "worker-long-lifecycle",
      repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy,
    })
    const secondWorker = createWhatsAppWorker({
      workerId: "worker-long-lifecycle-competitor",
      repository: competitorRepository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy,
    })
    const account = await createAccount(repository, "long-lifecycle")
    await activateAuthenticationAttempt(client, account.id, controlled.clock.now())
    await repository.enqueueJob({
      accountId: account.id,
      type: "start-session",
      idempotencyKey: "long-lifecycle-start",
      payload: {},
      availableAt: controlled.clock.now(),
    })
    await repository.enqueueJob({
      accountId: account.id,
      type: "delete-session",
      idempotencyKey: "long-lifecycle-delete",
      payload: {},
      availableAt: new Date(controlled.clock.now().getTime() + 1),
    })

    const processing = firstWorker.processNextJob()
    await vi.waitFor(() => expect(sessions.starts).toHaveLength(1))
    await advanceLeaseHeartbeat(controlled, [
      "2026-07-30T07:18:00.300Z",
      "2026-07-30T07:18:00.600Z",
      "2026-07-30T07:18:00.900Z",
      "2026-07-30T07:18:01.201Z",
    ])

    await expect(secondWorker.processNextJob()).resolves.toBe(false)
    expect(sessions.deletes).toHaveLength(0)

    startGate.resolve()
    await processing
    await expect(secondWorker.processNextJob()).resolves.toBe(true)
    expect(sessions.starts).toHaveLength(1)
    expect(sessions.deletes.map((deleted) => deleted.sessionKey)).toEqual([account.sessionKey])
  })

  it("keeps a send leased through a long provider call and long atomic finalization", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const competitorRepository = createPrismaWhatsAppRepository(competitorClient)
    const sessions = new FakeSessionManager()
    const sendGate = deferred<void>()
    const finalizeGate = deferred<void>()
    sessions.sendGates.push(sendGate.promise)
    const guardedRepository = withFinalizeSentJobGate(repository, finalizeGate.promise)
    const controlled = controlledLeaseClock("2026-07-30T07:19:00.000Z")
    const policy = testPolicy({ leaseDurationMs: 900 })
    const firstWorker = createWhatsAppWorker({
      workerId: "worker-long-send",
      repository: guardedRepository.repository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy,
    })
    const secondWorker = createWhatsAppWorker({
      workerId: "worker-long-send-competitor",
      repository: competitorRepository,
      sessions,
      drafts: noDrafts(),
      clock: controlled.clock,
      random: () => 0,
      policy,
    })
    const account = await createAccount(repository, "long-send")
    const accepted = await firstWorker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Keep one provider call",
      idempotencyKey: "long-send",
    })

    const processing = firstWorker.processNextJob()
    await vi.waitFor(() => expect(sessions.sends).toHaveLength(1))
    await advanceLeaseHeartbeat(controlled, [
      "2026-07-30T07:19:00.300Z",
      "2026-07-30T07:19:00.600Z",
      "2026-07-30T07:19:00.900Z",
      "2026-07-30T07:19:01.201Z",
    ])
    await expect(secondWorker.processNextJob()).resolves.toBe(false)
    expect(sessions.sends).toHaveLength(1)

    sendGate.resolve()
    await vi.waitFor(() => expect(guardedRepository.calls()).toBe(1))
    await advanceLeaseHeartbeat(controlled, [
      "2026-07-30T07:19:01.500Z",
      "2026-07-30T07:19:01.800Z",
      "2026-07-30T07:19:02.100Z",
      "2026-07-30T07:19:02.401Z",
    ])
    const finalizationLease = await client.whatsAppJob.findUnique({
      where: { id: accepted.jobId },
      select: { leaseExpiresAt: true },
    })
    expect(finalizationLease?.leaseExpiresAt?.getTime())
      .toBeGreaterThan(controlled.clock.now().getTime())
    expect(sessions.sends).toHaveLength(1)

    finalizeGate.resolve()
    await processing
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed" })
    expect(sessions.sends).toHaveLength(1)
  })

  it("retries with bounded backoff and terminally fails with sanitized state", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const sessions = new FakeSessionManager()
    sessions.sendResults.push(new Error("secret provider failure one"), new Error("secret provider failure two"))
    const clock = mutableClock("2026-07-30T07:20:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-retry",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({
        maxJobAttempts: 2,
        retryBaseDelayMs: 100,
        retryMaxDelayMs: 150,
      }),
    })
    const account = await createAccount(repository, "retry")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Retain this original text",
      idempotencyKey: "manual:retry",
    })

    await expect(worker.processNextJob()).resolves.toBe(true)
    const retryable = await client.whatsAppJob.findUnique({ where: { id: accepted.jobId } })
    expect(retryable).toMatchObject({
      status: "retryable",
      attempts: 1,
      lastError: "WhatsApp job processing failed",
      availableAt: new Date("2026-07-30T07:20:00.100Z"),
    })
    expect(JSON.stringify(retryable)).not.toContain("secret provider")

    clock.set(retryable!.availableAt)
    await expect(worker.processNextJob()).resolves.toBe(true)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({
        status: "failed",
        attempts: 2,
        lastError: "WhatsApp job processing failed",
      })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({ status: "failed", originalText: "Retain this original text" })
    expect(sessions.sends).toHaveLength(2)
  })

  it("keeps a second send for the same account unclaimed while one worker is in flight", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const competitorRepository = createPrismaWhatsAppRepository(competitorClient)
    const sessions = new FakeSessionManager()
    const sendGate = deferred<void>()
    sessions.sendGates.push(sendGate.promise)
    const clock = mutableClock("2026-07-30T07:30:00.000Z")
    const firstWorker = createWhatsAppWorker({
      workerId: "worker-a",
      repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const secondWorker = createWhatsAppWorker({
      workerId: "worker-b",
      repository: competitorRepository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "one-in-flight")
    await firstWorker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "first",
      idempotencyKey: "send:first",
    })
    await firstWorker.acceptText({
      accountId: account.id,
      recipient: "+15557654321",
      text: "second",
      idempotencyKey: "send:second",
    })

    const processing = firstWorker.processNextJob()
    await vi.waitFor(() => expect(sessions.sends).toHaveLength(1))
    await expect(secondWorker.processNextJob()).resolves.toBe(false)

    sendGate.resolve()
    await processing
    await expect(secondWorker.processNextJob()).resolves.toBe(true)
    expect(sessions.sends).toHaveLength(2)
  })

  it("filters unsafe inbound events, scopes valid messages from the stored account, and drafts once per provider message", async () => {
    const attachmentRoot = await mkdtemp(join(tmpdir(), "aivoya-whatsapp-attachments-"))
    temporaryDirectories.push(attachmentRoot)
    const repository = createPrismaWhatsAppRepository(client, {
      attachmentStore: createFileSystemWhatsAppAttachmentStore(attachmentRoot),
    })
    const sessions = new FakeSessionManager()
    const draftInputs: Array<{ actor: RequestActor; conversationId: string }> = []
    const drafts: ConversationEvidenceDraftService = {
      async createDraft(input) {
        draftInputs.push(input)
        return generatedDraft()
      },
    }
    const clock = mutableClock("2026-07-30T07:40:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-inbound",
      repository,
      sessions,
      drafts,
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await repository.createAccount(
      { tenantId: "tenant-inbound", userId: "owner-inbound", role: "sales" },
      {
        sessionKey: "session-inbound",
        credentialStorageKey: "credentials/inbound",
      },
    )
    const mediaData = Buffer.from("fake-jpeg-bytes").toString("base64")
    const common = {
      providerMessageId: "provider-inbound-1",
      senderHandle: "15551234567@c.us",
      body: "Please send the catalog.",
      occurredAt: "2026-07-30T07:40:00.000Z",
      fromMe: false,
      hasMedia: false,
      messageType: "chat",
    }
    const events = [
      { id: "group", payload: { ...common, chatId: "120363025@g.us" } },
      { id: "broadcast", payload: { ...common, chatId: "broadcast@broadcast" } },
      { id: "newsletter", payload: { ...common, chatId: "120363025@newsletter" } },
      { id: "status", payload: { ...common, chatId: "status@broadcast" } },
      { id: "self", payload: { ...common, chatId: "15551234567@c.us", fromMe: true } },
      { id: "valid", payload: { ...common, chatId: "15551234567@c.us" } },
      { id: "duplicate-provider", payload: { ...common, chatId: "15551234567@c.us" } },
      {
        id: "media-download-failed",
        payload: {
          ...common,
          providerMessageId: "provider-inbound-media",
          chatId: "447700900123@s.whatsapp.net",
          senderHandle: "447700900123@s.whatsapp.net",
          body: "",
          hasMedia: true,
          messageType: "image",
          mediaData: "must-not-survive",
        },
      },
      {
        id: "media-downloaded",
        payload: {
          ...common,
          providerMessageId: "provider-inbound-media-2",
          chatId: "447700900123@s.whatsapp.net",
          senderHandle: "447700900123@s.whatsapp.net",
          body: "Here is the drawing.",
          hasMedia: true,
          messageType: "image",
          media: { mimeType: "image/jpeg", data: mediaData, fileName: "drawing.jpg" },
        },
      },
    ]
    for (const event of events) {
      await repository.enqueueEvent({
        accountId: account.id,
        providerEventId: event.id,
        type: "message-received",
        payload: event.payload,
        availableAt: clock.now(),
      })
    }

    for (let index = 0; index < events.length; index += 1) await worker.processNextEvent()

    const conversations = await client.conversation.findMany({
      where: { channelAccountId: account.id },
      orderBy: { externalThreadId: "asc" },
    })
    const messages = await client.message.findMany({
      where: { channelAccountId: account.id },
      orderBy: { providerMessageId: "asc" },
    })
    expect(conversations).toHaveLength(2)
    expect(conversations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        tenantId: "tenant-inbound",
        ownerUserId: "owner-inbound",
        externalThreadId: "+15551234567",
        customerHandle: "+15551234567",
      }),
      expect.objectContaining({
        tenantId: "tenant-inbound",
        ownerUserId: "owner-inbound",
        externalThreadId: "+447700900123",
        customerHandle: "+447700900123",
      }),
    ]))
    expect(messages.map((message) => message.originalText)).toEqual([
      "Please send the catalog.",
      unsupportedWhatsAppMediaPlaceholder("image"),
      "Here is the drawing.",
    ])
    expect(JSON.stringify(messages)).not.toContain("must-not-survive")
    expect(JSON.stringify(messages)).not.toContain(mediaData)

    const mediaMessage = messages.find((message) => message.providerMessageId === "provider-inbound-media-2")
    const attachments = await client.attachment.findMany({ where: { messageId: mediaMessage!.id } })
    expect(attachments).toHaveLength(1)
    expect(attachments[0]).toMatchObject({
      tenantId: "tenant-inbound",
      fileName: "drawing.jpg",
      mimeType: "image/jpeg",
      size: Buffer.from("fake-jpeg-bytes").length,
    })
    expect(attachments[0]!.storagePath).not.toBe("")
    const storedBytes = await readFile(join(attachmentRoot, attachments[0]!.storagePath))
    expect(storedBytes.equals(Buffer.from("fake-jpeg-bytes"))).toBe(true)

    expect(draftInputs).toHaveLength(3)
    expect(draftInputs.map(({ actor }) => actor)).toEqual([
      { tenantId: "tenant-inbound", userId: "owner-inbound", role: "sales" },
      { tenantId: "tenant-inbound", userId: "owner-inbound", role: "sales" },
      { tenantId: "tenant-inbound", userId: "owner-inbound", role: "sales" },
    ])
  })

  it("retries an unavailable draft event and keeps its persisted provider message singular", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const clock = mutableClock("2026-07-30T07:50:00.000Z")
    let attempts = 0
    const worker = createWhatsAppWorker({
      workerId: "worker-event-retry",
      repository,
      sessions: new FakeSessionManager(),
      drafts: {
        async createDraft() {
          attempts += 1
          if (attempts === 1) return { status: "unavailable" }
          return generatedDraft()
        },
      },
      clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 50, maxEventAttempts: 2 }),
    })
    const account = await createAccount(repository, "event-retry")
    const event = await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "event-retry",
      type: "message-received",
      payload: {
        providerMessageId: "provider-event-retry",
        chatId: "15551234567@c.us",
        senderHandle: "15551234567@c.us",
        body: "Draft this",
        occurredAt: clock.now().toISOString(),
        fromMe: false,
        hasMedia: false,
        messageType: "chat",
      },
      availableAt: clock.now(),
      maxAttempts: 2,
    })

    await worker.processNextEvent()
    const retryable = await client.whatsAppEvent.findUnique({ where: { id: event.id } })
    expect(retryable).toMatchObject({
      status: "pending",
      attempts: 1,
      lastError: "WhatsApp event processing failed",
      availableAt: new Date("2026-07-30T07:50:00.050Z"),
    })
    clock.set(retryable!.availableAt)
    await worker.processNextEvent()

    await expect(client.whatsAppEvent.findUnique({ where: { id: event.id } }))
      .resolves.toMatchObject({ status: "completed", attempts: 2 })
    await expect(client.message.count({
      where: { channelAccountId: account.id, providerMessageId: "provider-event-retry" },
    })).resolves.toBe(1)
    expect(attempts).toBe(2)
  })

  it("drains a directly polled event before stop returns", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const clock = mutableClock("2026-07-30T07:52:00.000Z")
    const draftGate = deferred<void>()
    const draftStarted = vi.fn()
    const worker = createWhatsAppWorker({
      workerId: "worker-direct-event-drain",
      repository,
      sessions: new FakeSessionManager(),
      drafts: {
        async createDraft() {
          draftStarted()
          await draftGate.promise
          return generatedDraft()
        },
      },
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "direct-event-drain")
    const event = await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "direct-event-drain",
      type: "message-received",
      payload: {
        providerMessageId: "provider-direct-event-drain",
        chatId: "15551234567@c.us",
        senderHandle: "15551234567@c.us",
        body: "Wait for this draft before shutdown",
        occurredAt: clock.now().toISOString(),
        fromMe: false,
        hasMedia: false,
        messageType: "chat",
      },
      availableAt: clock.now(),
    })

    const processing = worker.processNextEvent()
    await vi.waitFor(() => expect(draftStarted).toHaveBeenCalledOnce())
    const stopping = worker.stop()
    await expect(Promise.race([
      stopping.then(() => "stopped" as const),
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 10)),
    ])).resolves.toBe("waiting")
    draftGate.resolve()
    await Promise.all([processing, stopping])
    await expect(client.whatsAppEvent.findUnique({ where: { id: event.id } }))
      .resolves.toMatchObject({ status: "completed" })
  })

  it.each(["job", "event"] as const)(
    "drains a directly polled %s claim before stop returns",
    async (lane) => {
      const repository = createPrismaWhatsAppRepository(client)
      const claimGate = deferred<void>()
      const claimStarted = vi.fn()
      const claimMethod = lane === "job" ? "claimJob" : "claimEvent"
      const guarded = new Proxy(repository, {
        get(target, property) {
          if (property === claimMethod) {
            return async (...args: never[]) => {
              claimStarted()
              await claimGate.promise
              return Reflect.apply(target[property].bind(target), target, args)
            }
          }
          const value = Reflect.get(target, property, target) as unknown
          return typeof value === "function" ? value.bind(target) : value
        },
      })
      const worker = createWhatsAppWorker({
        workerId: `worker-direct-${lane}-claim-drain`,
        repository: guarded,
        sessions: new FakeSessionManager(),
        drafts: noDrafts(),
        clock: mutableClock("2026-07-30T07:53:00.000Z"),
        random: () => 0,
        policy: testPolicy(),
      })

      const processing = lane === "job" ? worker.processNextJob() : worker.processNextEvent()
      await vi.waitFor(() => expect(claimStarted).toHaveBeenCalledOnce())
      const stopping = worker.stop()
      await expect(Promise.race([
        stopping.then(() => "stopped" as const),
        new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 10)),
      ])).resolves.toBe("waiting")
      claimGate.resolve()
      await Promise.all([processing, stopping])
    },
  )

  it("finishes shutdown when a tracked claim rejects", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const claimGate = deferred<void>()
    const claimStarted = vi.fn()
    const guarded = new Proxy(repository, {
      get(target, property) {
        if (property === "claimEvent") {
          return async () => {
            claimStarted()
            await claimGate.promise
            throw new Error("claim failure")
          }
        }
        const value = Reflect.get(target, property, target) as unknown
        return typeof value === "function" ? value.bind(target) : value
      },
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-rejected-claim-drain",
      repository: guarded,
      sessions: new FakeSessionManager(),
      drafts: noDrafts(),
      clock: mutableClock("2026-07-30T07:54:00.000Z"),
      random: () => 0,
      policy: testPolicy(),
    })

    const processing = worker.processNextEvent()
    const processingOutcome = processing.then(
      () => "resolved",
      (error: unknown) => error instanceof Error ? error.message : "unknown failure",
    )
    await vi.waitFor(() => expect(claimStarted).toHaveBeenCalledOnce())
    const stopping = worker.stop()
    claimGate.resolve()

    await expect(stopping).resolves.toBeUndefined()
    await expect(processingOutcome).resolves.toBe("claim failure")
    expect(worker.health()).toMatchObject({ state: "stopped" })
  })

  it("does not regenerate a persisted real-adapter draft after event completion fails", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const clock = mutableClock("2026-07-30T07:55:00.000Z")
    let aiCalls = 0
    const drafts = createWhatsAppEvidenceDraftAdapter({
      repository: createPrismaInboundEmailRepository(client),
      env: {},
      ai: async () => {
        aiCalls += 1
        return {
          intent: "要资料",
          confidence: 0.93,
          language: "English",
          aiNote: "Catalog request",
          paragraphs: ["I can share the catalog."],
        }
      },
    })
    const worker = createWhatsAppWorker({
      workerId: "worker-draft-completion-failure",
      repository: withCompleteEventFailure(repository),
      sessions: new FakeSessionManager(),
      drafts,
      clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 50, maxEventAttempts: 2 }),
    })
    const account = await repository.createAccount(
      { tenantId: "tenant-real-adapter", userId: "owner-real-adapter", role: "sales" },
      {
        sessionKey: "session-real-adapter",
        credentialStorageKey: "credentials/real-adapter",
      },
    )
    const event = await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "real-adapter-completion-failure",
      type: "message-received",
      payload: {
        providerMessageId: "provider-real-adapter",
        chatId: "15551234567@c.us",
        senderHandle: "15551234567@c.us",
        body: "Please send the catalog.",
        occurredAt: clock.now().toISOString(),
        fromMe: false,
        hasMedia: false,
        messageType: "chat",
      },
      availableAt: clock.now(),
      maxAttempts: 2,
    })

    await worker.processNextEvent()
    const retryable = await client.whatsAppEvent.findUnique({ where: { id: event.id } })
    expect(retryable).toMatchObject({ status: "pending", attempts: 1 })
    const persisted = await client.conversation.findFirst({
      where: { channelAccountId: account.id, channel: "whatsapp" },
    })
    expect(persisted).toMatchObject({
      intent: "要资料",
      aiNote: "Catalog request",
      aiDraft: {
        paragraphs: ["I can share the catalog."],
        evidence: [],
      },
    })

    clock.set(retryable!.availableAt)
    await worker.processNextEvent()

    expect(aiCalls).toBe(1)
    await expect(client.whatsAppEvent.findUnique({ where: { id: event.id } }))
      .resolves.toMatchObject({ status: "completed", attempts: 2 })
    await expect(client.conversation.findUnique({ where: { id: persisted!.id } }))
      .resolves.toMatchObject({
        intent: "要资料",
        aiNote: "Catalog request",
        aiDraft: {
          paragraphs: ["I can share the catalog."],
          evidence: [],
        },
      })
  })

  it("applies acknowledgment events monotonically", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const clock = mutableClock("2026-07-30T08:00:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-ack",
      repository,
      sessions: new FakeSessionManager(),
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "ack")
    const pending = await repository.persistPendingMessage({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Track acknowledgment",
      createdAt: clock.now(),
    })
    await repository.markMessageSent(pending.messageId, account.id, "provider-ack-1", clock.now())
    for (const [id, ack, occurredAt] of [
      ["read", 3, "2026-07-30T08:00:03.000Z"],
      ["late-delivered", 2, "2026-07-30T08:00:04.000Z"],
    ] as const) {
      await repository.enqueueEvent({
        accountId: account.id,
        providerEventId: id,
        type: "message-ack",
        payload: { providerMessageId: "provider-ack-1", ack, occurredAt },
        availableAt: clock.now(),
      })
      await worker.processNextEvent()
    }

    await expect(client.message.findUnique({ where: { id: pending.messageId } }))
      .resolves.toMatchObject({
        status: "read",
        readAt: new Date("2026-07-30T08:00:03.000Z"),
      })
  })

  it("preserves an early read acknowledgment while send finalization is delayed", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const finalizeGate = deferred<void>()
    const guarded = withFinalizeSentJobGate(repository, finalizeGate.promise)
    const sessions = new FakeSessionManager()
    const clock = mutableClock("2026-07-30T08:05:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-ack-before-finalization",
      repository: guarded.repository,
      sessions,
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy(),
    })
    const account = await createAccount(repository, "ack-before-finalization")
    const accepted = await worker.acceptText({
      accountId: account.id,
      recipient: "+15551234567",
      text: "Keep the provider acknowledgment",
      idempotencyKey: "ack-before-finalization",
    })

    const processing = worker.processNextJob()
    await vi.waitFor(() => expect(guarded.calls()).toBe(1))
    await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "ack-before-finalization",
      type: "message-ack",
      payload: {
        providerMessageId: "provider-sent-1",
        ack: 3,
        occurredAt: "2026-07-30T08:05:01.000Z",
      },
      availableAt: clock.now(),
    })
    await worker.processNextEvent()
    finalizeGate.resolve()
    await processing

    expect(sessions.sends).toHaveLength(1)
    await expect(client.whatsAppJob.findUnique({ where: { id: accepted.jobId } }))
      .resolves.toMatchObject({ status: "completed" })
    await expect(client.message.findUnique({ where: { id: accepted.messageId } }))
      .resolves.toMatchObject({
        status: "read",
        providerMessageId: "provider-sent-1",
        readAt: new Date("2026-07-30T08:05:01.000Z"),
      })
  })

  it("retries an acknowledgment that arrives before the provider ID commit", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const clock = mutableClock("2026-07-30T08:10:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-early-ack",
      repository,
      sessions: new FakeSessionManager(),
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 50, maxEventAttempts: 2 }),
    })
    const account = await createAccount(repository, "early-ack")
    const pending = await repository.persistPendingMessage({
      accountId: account.id,
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Provider ID commits after ack",
      createdAt: clock.now(),
    })
    const event = await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "early-ack",
      type: "message-ack",
      payload: {
        providerMessageId: "provider-early-ack",
        ack: 3,
        occurredAt: "2026-07-30T08:10:01.000Z",
      },
      availableAt: clock.now(),
      maxAttempts: 2,
    })

    await worker.processNextEvent()
    const retryable = await client.whatsAppEvent.findUnique({ where: { id: event.id } })
    expect(retryable).toMatchObject({
      status: "pending",
      attempts: 1,
      availableAt: new Date("2026-07-30T08:10:00.050Z"),
    })

    await repository.markMessageSent(
      pending.messageId,
      account.id,
      "provider-early-ack",
      clock.now(),
    )
    clock.set(retryable!.availableAt)
    await worker.processNextEvent()

    await expect(client.message.findUnique({ where: { id: pending.messageId } }))
      .resolves.toMatchObject({
        status: "read",
        readAt: new Date("2026-07-30T08:10:01.000Z"),
      })
    await expect(client.whatsAppEvent.findUnique({ where: { id: event.id } }))
      .resolves.toMatchObject({ status: "completed", attempts: 2 })
  })

  it("terminally fails an unmatched acknowledgment at the configured attempt cap", async () => {
    const repository = createPrismaWhatsAppRepository(client)
    const clock = mutableClock("2026-07-30T08:20:00.000Z")
    const worker = createWhatsAppWorker({
      workerId: "worker-unmatched-ack-cap",
      repository,
      sessions: new FakeSessionManager(),
      drafts: noDrafts(),
      clock,
      random: () => 0,
      policy: testPolicy({ retryBaseDelayMs: 50, maxEventAttempts: 2 }),
    })
    const account = await createAccount(repository, "unmatched-ack-cap")
    const event = await repository.enqueueEvent({
      accountId: account.id,
      providerEventId: "unmatched-ack-cap",
      type: "message-ack",
      payload: {
        providerMessageId: "provider-never-persisted",
        ack: 2,
        occurredAt: "2026-07-30T08:20:01.000Z",
      },
      availableAt: clock.now(),
      maxAttempts: 3,
    })

    await worker.processNextEvent()
    const retryable = await client.whatsAppEvent.findUniqueOrThrow({ where: { id: event.id } })
    expect(retryable).toMatchObject({
      status: "pending",
      attempts: 1,
      lastError: "WhatsApp acknowledgment is awaiting its message",
    })

    clock.set(retryable.availableAt)
    await worker.processNextEvent()

    await expect(client.whatsAppEvent.findUnique({ where: { id: event.id } }))
      .resolves.toMatchObject({
        status: "failed",
        attempts: 2,
        lastError: "WhatsApp acknowledgment is awaiting its message",
      })
    clock.set(new Date("2026-07-31T08:20:00.000Z"))
    await expect(worker.processNextEvent()).resolves.toBe(false)
    await expect(client.whatsAppEvent.findUnique({ where: { id: event.id } }))
      .resolves.toMatchObject({ status: "failed", attempts: 2 })
  })
})

class FakeSessionManager implements WhatsAppSessionManager {
  starts: Array<{
    accountId: string
    sessionKey: string
    authAttemptStartedAt: Date | null
    authAttemptExpiresAt: Date | null
    options?: { pairingPhoneNumber?: string }
  }> = []
  stops: string[] = []
  deletes: WhatsAppSessionAccount[] = []
  sends: Array<{ sessionKey: string; recipient: string; text: string }> = []
  mediaSends: Array<{
    sessionKey: string
    recipient: string
    media: { fileName: string; mimeType: string; data: string }
    caption?: string
  }> = []
  sendResults: Array<Error | undefined> = []
  startResults: Array<Error | undefined> = []
  startGates: Array<Promise<void>> = []
  sendGates: Array<Promise<void>> = []

  async start(account: WhatsAppSessionAccount, options?: { pairingPhoneNumber?: string }) {
    this.starts.push({
      accountId: account.id,
      sessionKey: account.sessionKey,
      authAttemptStartedAt: account.authAttemptStartedAt,
      authAttemptExpiresAt: account.authAttemptExpiresAt,
      ...(options ? { options } : {}),
    })
    const gate = this.startGates.shift()
    if (gate) await gate
    const result = this.startResults.shift()
    if (result) throw result
  }

  async stop(sessionKey: string) {
    this.stops.push(sessionKey)
  }

  async delete(account: WhatsAppSessionAccount) {
    this.deletes.push({ ...account })
  }

  async sendText(sessionKey: string, recipient: string, text: string) {
    this.sends.push({ sessionKey, recipient, text })
    const gate = this.sendGates.shift()
    if (gate) await gate
    const result = this.sendResults.shift()
    if (result) throw result
    return { providerMessageId: `provider-sent-${this.sends.length}` }
  }

  async sendMedia(
    sessionKey: string,
    recipient: string,
    media: { fileName: string; mimeType: string; data: string },
    caption?: string,
  ) {
    this.mediaSends.push({ sessionKey, recipient, media, caption })
    const gate = this.sendGates.shift()
    if (gate) await gate
    const result = this.sendResults.shift()
    if (result) throw result
    return { providerMessageId: `provider-media-${this.mediaSends.length}` }
  }

  async getState() {
    return "CONNECTED"
  }
}

class DeletionEngine implements WhatsAppEngine {
  logoutCalls = 0

  on(): () => void {
    return () => undefined
  }

  async start(): Promise<void> {}
  async stop(): Promise<void> {}
  async logout(): Promise<void> { this.logoutCalls += 1 }
  async sendText(): Promise<{ providerMessageId: string }> { return { providerMessageId: "unused" } }
  async sendMedia(): Promise<{ providerMessageId: string }> { return { providerMessageId: "unused" } }
  async getState(): Promise<string | null> { return null }
}

function mutableClock(iso: string): WhatsAppWorkerClock & { sleeps: number[]; set(value: Date): void } {
  let current = new Date(iso)
  const sleeps: number[] = []
  return {
    sleeps,
    now: () => new Date(current),
    async sleep(milliseconds) {
      sleeps.push(milliseconds)
    },
    set(value) {
      current = new Date(value)
    },
  }
}

function gatedClock(
  iso: string,
  firstSleep: Promise<void>,
): WhatsAppWorkerClock & { sleeps: number[]; set(value: Date): void } {
  let current = new Date(iso)
  let sleepsStarted = 0
  const sleeps: number[] = []
  return {
    sleeps,
    now: () => new Date(current),
    async sleep(milliseconds) {
      sleeps.push(milliseconds)
      sleepsStarted += 1
      if (sleepsStarted === 1) await firstSleep
    },
    set(value) {
      current = new Date(value)
    },
  }
}

function controlledLoopClock(iso: string) {
  const now = new Date(iso)
  const gates: Array<ReturnType<typeof deferred<void>>> = []
  let active = 0
  let maxActive = 0
  return {
    clock: {
      now: () => new Date(now),
      async sleep() {
        const gate = deferred<void>()
        gates.push(gate)
        active += 1
        maxActive = Math.max(maxActive, active)
        await gate.promise
        active -= 1
      },
    } satisfies WhatsAppWorkerClock,
    sleepCount: () => gates.length,
    activeSleeps: () => active,
    maxActiveSleeps: () => maxActive,
    release(index: number) {
      gates[index]?.resolve()
    },
  }
}

function controlledLeaseClock(iso: string) {
  let current = new Date(iso)
  const sleeps: Array<ReturnType<typeof deferred<void>>> = []
  let released = 0
  return {
    clock: {
      now: () => new Date(current),
      async sleep() {},
      schedule() {
        const gate = deferred<void>()
        sleeps.push(gate)
        return {
          promise: gate.promise,
          cancel: gate.resolve,
        }
      },
    } satisfies WhatsAppWorkerClock,
    set(value: Date) {
      current = new Date(value)
    },
    sleepCount: () => sleeps.length,
    releasedCount: () => released,
    releaseNext() {
      sleeps[released]?.resolve()
      released += 1
    },
  }
}

function controlledTerminalWriteClock(iso: string) {
  const now = new Date(iso)
  const waits: Array<{
    milliseconds: number
    pending: boolean
    resolve(): void
  }> = []
  return {
    clock: {
      now: () => new Date(now),
      async sleep() {},
      schedule(milliseconds: number) {
        const gate = deferred<void>()
        const wait = {
          milliseconds,
          pending: true,
          resolve() {
            if (!wait.pending) return
            wait.pending = false
            gate.resolve()
          },
        }
        waits.push(wait)
        return {
          promise: gate.promise,
          cancel: wait.resolve,
        }
      },
    } satisfies WhatsAppWorkerClock,
    scheduledMilliseconds: () => waits.map(({ milliseconds }) => milliseconds),
    activeWaits: () => waits.filter(({ pending }) => pending).length,
    release(milliseconds: number) {
      waits.find((wait) => wait.pending && wait.milliseconds === milliseconds)?.resolve()
    },
  }
}

function cancellableTimerClock(iso: string) {
  let now = new Date(iso)
  let scheduled = 0
  let cancelled = 0
  let active = 0
  return {
    clock: {
      now: () => new Date(now),
      async sleep() {},
      schedule() {
        scheduled += 1
        active += 1
        let pending = true
        return {
          promise: new Promise<void>(() => undefined),
          cancel() {
            if (!pending) return
            pending = false
            cancelled += 1
            active -= 1
          },
        }
      },
    } satisfies WhatsAppWorkerClock,
    counts: () => ({ scheduled, cancelled, active }),
    set(value: Date) {
      now = new Date(value)
    },
  }
}

function trackedEngineFactory(options: { firstStopError?: Error; firstStartGate?: Promise<void> } = {}) {
  const events: string[] = []
  const engineListeners: Array<Map<WhatsAppEngineEventName, Set<WhatsAppEngineListener<WhatsAppEngineEventName>>>> = []
  let active = 0
  let maxActive = 0
  let created = 0
  return {
    factory(): WhatsAppEngine {
      created += 1
      const sequence = created
      const name = `engine-${sequence}`
      let started = false
      const listeners = new Map<WhatsAppEngineEventName, Set<WhatsAppEngineListener<WhatsAppEngineEventName>>>()
      engineListeners.push(listeners)
      return {
        on<Name extends WhatsAppEngineEventName>(name: Name, listener: WhatsAppEngineListener<Name>) {
          const registered = listeners.get(name) ?? new Set()
          registered.add(listener as WhatsAppEngineListener<WhatsAppEngineEventName>)
          listeners.set(name, registered)
          return () => registered.delete(listener as WhatsAppEngineListener<WhatsAppEngineEventName>)
        },
        async start() {
          events.push(`${name}:start`)
          if (sequence === 1) await options.firstStartGate
          started = true
          active += 1
          maxActive = Math.max(maxActive, active)
        },
        async stop() {
          events.push(`${name}:stop`)
          if (sequence === 1 && options.firstStopError) throw options.firstStopError
          if (started) {
            started = false
            active -= 1
          }
        },
        async logout() {},
        async sendText() { return { providerMessageId: "unused" } },
        async sendMedia() { return { providerMessageId: "unused" } },
        async getState() { return started ? "CONNECTED" : null },
      }
    },
    timeline: () => [...events],
    created: () => created,
    maxActive: () => maxActive,
    async emit<Name extends WhatsAppEngineEventName>(
      index: number,
      name: Name,
      event: WhatsAppEngineEventMap[Name],
    ) {
      await Promise.all([...(engineListeners[index]?.get(name) ?? [])].map((listener) => listener(event)))
    },
  }
}

function controlledScheduledClock(iso: string) {
  const now = new Date(iso)
  const waits: Array<{
    pending: boolean
    resolve(): void
  }> = []
  let cancelled = 0
  let active = 0
  return {
    clock: {
      now: () => new Date(now),
      async sleep() {},
      schedule() {
        active += 1
        const gate = deferred<void>()
        const wait = {
          pending: true,
          resolve() {
            if (!wait.pending) return
            wait.pending = false
            active -= 1
            gate.resolve()
          },
        }
        waits.push(wait)
        return {
          promise: gate.promise,
          cancel() {
            if (!wait.pending) return
            cancelled += 1
            wait.resolve()
          },
        }
      },
    } satisfies WhatsAppWorkerClock,
    counts: () => ({ scheduled: waits.length, cancelled, active }),
    release(index: number) {
      waits[index]?.resolve()
    },
  }
}

async function advanceLeaseHeartbeat(
  controlled: ReturnType<typeof controlledLeaseClock>,
  times: string[],
) {
  for (const time of times) {
    await vi.waitFor(() =>
      expect(controlled.sleepCount()).toBeGreaterThan(controlled.releasedCount()))
    controlled.set(new Date(time))
    controlled.releaseNext()
  }
}

function testPolicy(overrides: Partial<WhatsAppWorkerPolicy> = {}): Partial<WhatsAppWorkerPolicy> {
  return {
    leaseDurationMs: 30_000,
    pollIntervalMs: 10,
    maxTextLength: 1_000,
    dailySendLimit: 30,
    shortWindowLimit: 3,
    shortWindowMs: 1_000,
    minSendDelayMs: 0,
    maxSendDelayMs: 0,
    maxJobAttempts: 3,
    maxEventAttempts: 3,
    retryBaseDelayMs: 100,
    retryMaxDelayMs: 1_000,
    ...overrides,
  }
}

function noDrafts(): ConversationEvidenceDraftService {
  return {
    async createDraft() {
      return { status: "unavailable" }
    },
  }
}

function generatedDraft() {
  return {
    status: "generated" as const,
    draft: {
      intent: "一般沟通" as const,
      confidence: 0.9,
      language: "English",
      aiNote: "",
      paragraphs: ["Draft"],
      evidence: [],
    },
  }
}

function withPostAcceptanceFailures(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  failures: {
    acceptanceFailures: number
    finalizationFailures: number
  },
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): { acceptance: number; finalization: number }
} {
  const calls = { acceptance: 0, finalization: 0 }
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "persistProviderAcceptance") {
        return async (...args: Parameters<typeof target.persistProviderAcceptance>) => {
          calls.acceptance += 1
          if (calls.acceptance <= failures.acceptanceFailures) {
            throw sqliteBusyError("simulated durable acceptance failure")
          }
          return target.persistProviderAcceptance(...args)
        }
      }
      if (property === "finalizeSentJob") {
        return async (...args: Parameters<typeof target.finalizeSentJob>) => {
          calls.finalization += 1
          if (calls.finalization <= failures.finalizationFailures) {
            throw sqliteBusyError("simulated atomic finalization failure")
          }
          return target.finalizeSentJob(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => ({ ...calls }) }
}

function withLeaseLossBeforeAcceptance(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  prisma: PrismaClient,
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): number
} {
  let calls = 0
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "persistProviderAcceptance") {
        return async (...args: Parameters<typeof target.persistProviderAcceptance>) => {
          calls += 1
          const [input] = args
          await prisma.whatsAppJob.update({
            where: { id: input.jobId },
            data: {
              lockedBy: "replacement-worker",
              lockedAt: input.acceptedAt,
              leaseExpiresAt: input.acceptedAt,
            },
          })
          return target.persistProviderAcceptance(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => calls }
}

function withPermanentPostProviderFailure(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  phase: "acceptance" | "finalization",
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): number
} {
  let calls = 0
  const proxied = new Proxy(repository, {
    get(target, property) {
      const expected = phase === "acceptance" ? "persistProviderAcceptance" : "finalizeSentJob"
      if (property === expected) {
        return async () => {
          calls += 1
          throw Object.assign(new Error("secret deterministic conflict"), { code: "P2002" })
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => calls }
}

function sqliteBusyError(message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: "SQLITE_BUSY" })
}

function withFinalizeSentJobGate(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  gate: Promise<void>,
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): number
} {
  let calls = 0
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "finalizeSentJob") {
        return async (...args: Parameters<typeof target.finalizeSentJob>) => {
          calls += 1
          await gate
          return target.finalizeSentJob(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => calls }
}

function withLostLeaseFinalizeResult(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): { finalize: number; heartbeat: number; retry: number; markFailed: number }
} {
  const calls = { finalize: 0, heartbeat: 0, retry: 0, markFailed: 0 }
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "finalizeSentJob") {
        return async () => {
          calls.finalize += 1
          return "lost-lease" as const
        }
      }
      if (property === "recordHeartbeat") {
        return async (...args: Parameters<typeof target.recordHeartbeat>) => {
          calls.heartbeat += 1
          return target.recordHeartbeat(...args)
        }
      }
      if (property === "retryJob") {
        return async (...args: Parameters<typeof target.retryJob>) => {
          calls.retry += 1
          return target.retryJob(...args)
        }
      }
      if (property === "markMessageFailed") {
        return async (...args: Parameters<typeof target.markMessageFailed>) => {
          calls.markFailed += 1
          return target.markMessageFailed(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => ({ ...calls }) }
}

function withRejectedDeletionFinalization(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): { finalize: number; complete: number; retry: number; heartbeat: number }
} {
  const calls = { finalize: 0, complete: 0, retry: 0, heartbeat: 0 }
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "finalizeAccountDeletion") {
        return async () => {
          calls.finalize += 1
          return false
        }
      }
      if (property === "completeJob") {
        return async (...args: Parameters<typeof target.completeJob>) => {
          calls.complete += 1
          return target.completeJob(...args)
        }
      }
      if (property === "retryJob") {
        return async (...args: Parameters<typeof target.retryJob>) => {
          calls.retry += 1
          return target.retryJob(...args)
        }
      }
      if (property === "recordHeartbeat") {
        return async (...args: Parameters<typeof target.recordHeartbeat>) => {
          calls.heartbeat += 1
          return target.recordHeartbeat(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => ({ ...calls }) }
}

function withJobFailureWriteCounters(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): { retry: number; markFailed: number }
} {
  const calls = { retry: 0, markFailed: 0 }
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "retryJob") {
        return async (...args: Parameters<typeof target.retryJob>) => {
          calls.retry += 1
          return target.retryJob(...args)
        }
      }
      if (property === "markMessageFailed") {
        return async (...args: Parameters<typeof target.markMessageFailed>) => {
          calls.markFailed += 1
          return target.markMessageFailed(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => ({ ...calls }) }
}

function withTransientFailJobFailures(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  failures: number,
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): number
} {
  let calls = 0
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "failJob") {
        return async (...args: Parameters<typeof target.failJob>) => {
          calls += 1
          if (calls <= failures) throw sqliteBusyError("simulated terminal job write failure")
          return target.failJob(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => calls }
}

function withCompleteJobFailure(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
): ReturnType<typeof createPrismaWhatsAppRepository> & { completeCalls(): number } {
  let completeCalls = 0
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "completeJob") {
        return async () => {
          completeCalls += 1
          throw sqliteBusyError("simulated start job completion failure")
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  }) as ReturnType<typeof createPrismaWhatsAppRepository> & { completeCalls(): number }
  proxied.completeCalls = () => completeCalls
  return proxied
}

function withCompleteJobOwnershipTransfer(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  client: PrismaClient,
): ReturnType<typeof createPrismaWhatsAppRepository> {
  return new Proxy(repository, {
    get(target, property) {
      if (property === "completeJob") {
        return async (...args: Parameters<typeof target.completeJob>) => {
          const [jobId, , completedAt] = args
          await client.whatsAppJob.update({
            where: { id: jobId },
            data: {
              lockedBy: "replacement-worker",
              lockedAt: completedAt,
              leaseExpiresAt: new Date(completedAt.getTime() + 60_000),
            },
          })
          return target.completeJob(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

function withRenewJobLeaseFailure(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  failingCall: number,
): {
  repository: ReturnType<typeof createPrismaWhatsAppRepository>
  calls(): number
} {
  let calls = 0
  const proxied = new Proxy(repository, {
    get(target, property) {
      if (property === "renewJobLease") {
        return async (...args: Parameters<typeof target.renewJobLease>) => {
          calls += 1
          if (calls === failingCall) throw sqliteBusyError("simulated lease renewal uncertainty")
          return target.renewJobLease(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { repository: proxied, calls: () => calls }
}

function withCompleteEventFailure(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
): ReturnType<typeof createPrismaWhatsAppRepository> {
  let failed = false
  return new Proxy(repository, {
    get(target, property) {
      if (property === "completeEvent") {
        return async (...args: Parameters<typeof target.completeEvent>) => {
          if (!failed) {
            failed = true
            throw new Error("simulated event completion failure")
          }
          return target.completeEvent(...args)
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

async function createAccount(
  repository: ReturnType<typeof createPrismaWhatsAppRepository>,
  suffix: string,
) {
  return repository.createAccount(
    { tenantId: `tenant-${suffix}`, userId: `owner-${suffix}`, role: "sales" },
    {
      sessionKey: `session-${suffix}`,
      credentialStorageKey: `credentials/${suffix}`,
    },
  )
}

async function activateAuthenticationAttempt(
  prisma: PrismaClient,
  accountId: string,
  startedAt: Date,
): Promise<{ startedAt: Date; expiresAt: Date }> {
  const expiresAt = new Date(startedAt.getTime() + 300_000)
  await prisma.whatsAppAccount.update({
    where: { id: accountId },
    data: {
      status: "connecting",
      authAttemptStartedAt: startedAt,
      authAttemptExpiresAt: expiresAt,
    },
  })
  return { startedAt, expiresAt }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((settle) => { resolve = settle })
  return { promise, resolve }
}
